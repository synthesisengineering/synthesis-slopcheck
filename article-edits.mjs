import { locate, paragraphs } from "./writer-review.mjs";
import editorialRubric from "./editorial-rubric.json" with { type: "json" };

export { editorialRubric };
export const axes = editorialRubric.axes;
export const pointRanges = Object.fromEntries(
  editorialRubric.levels.map(({label, min, max}) => [label, [min, max]])
);

export function pointValue(rating, points) {
  const bounds = pointRanges[rating];
  return Number.isInteger(points) && bounds && points >= bounds[0] && points <= bounds[1] ? points : null;
}

export function storyAverage(profile) {
  if (!Array.isArray(profile) || profile.length !== axes.length) return null;
  let total = 0;
  for (const axis of axes) {
    const points = profile.find(row => row?.id === axis.id)?.points;
    if (!Number.isInteger(points) || points < 0 || points > 100) return null;
    total += points;
  }
  return total / axes.length;
}

function shortText(value, maximum) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}

// Only suggestions with an unambiguous location can reach the editor.
export function editorialPlan(raw, lines) {
  if (!Array.isArray(raw)) return [];
  const result = [];
  for (const suggestion of raw) {
    if (!shortText(suggestion?.direction, 400)) continue;
    const {kind, paragraph, beforeParagraph} = suggestion;
    const anchor = locate(lines, suggestion);
    if (!anchor || !["replace", "move", "report", "keep"].includes(kind)) continue;
    if (result.some(item => item.start === anchor.start && item.end === anchor.end && item.kind === kind)) continue;
    const item = {kind, paragraph, ...anchor, direction:suggestion.direction.trim()};
    if (shortText(suggestion.reason, 360)) item.reason = suggestion.reason.trim();
    if (kind === "replace") {
      if (!shortText(suggestion.replacement, 2000) || suggestion.replacement.trim() === anchor.quote.trim()) continue;
      item.replacement = suggestion.replacement.trim();
    }
    if (kind === "move") {
      if (!Number.isInteger(beforeParagraph) || !lines[beforeParagraph - 1] ||
          beforeParagraph === paragraph || beforeParagraph === paragraph + 1) continue;
      item.beforeParagraph = beforeParagraph;
      item.sourceText = lines[paragraph - 1].text;
      item.destinationText = lines[beforeParagraph - 1].text;
    }
    result.push(item);
    if (result.length === 3) break;
  }
  return result;
}

// Keep the exact submitted revision, including all paragraph separators.
export function applySuggestion(current, submitted, item, wording = item.replacement) {
  if (current !== submitted || current.slice(item.start, item.end) !== item.quote) return null;
  if (item.kind === "replace") {
    if (!shortText(wording, 48000)) return null;
    return current.slice(0, item.start) + wording + current.slice(item.end);
  }
  if (item.kind !== "move") return null;
  const lines = paragraphs(current);
  const moved = lines[item.paragraph - 1];
  const target = lines[item.beforeParagraph - 1];
  if (!moved || !target || moved.text !== item.sourceText || target.text !== item.destinationText) return null;
  const order = lines.filter(line => line !== moved);
  order.splice(order.indexOf(target), 0, moved);
  let revised = "";
  let from = 0;
  for (const [i, line] of lines.entries()) {
    revised += current.slice(from, line.start) + order[i].text;
    from = line.start + line.text.length;
  }
  return revised + current.slice(from);
}
