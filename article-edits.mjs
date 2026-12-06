import { locate, paragraphs } from "./writer-review.mjs";

export const axes = [
  {id:"reader-value", label:"Reader value", question:"What can your reader understand, feel or do after reading this?"},
  {id:"contribution", label:"Contribution", question:"What does the writer add through reporting, observation or bringing facts together?"},
  {id:"specificity", label:"Specificity", question:"Which details help a reader picture what happened or follow the directions?"},
  {id:"clarity", label:"Clarity", question:"Can a reader follow who did what and when a statement applies?"},
  {id:"engagement", label:"Engagement", question:"What holds the reader’s attention or helps them find an answer quickly?"},
];

export const pointRanges = {Limited:[0,39], Developing:[40,59], Mixed:[60,74], Strong:[75,89], Standout:[90,100]};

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

// A pair describes only the single edit the writer chose on this particular draft.
export function revisionPassages(original, revised, edit, wording = edit.replacement) {
  if (revised===original || applySuggestion(original,original,edit,wording)!==revised) return null;
  const span=(text,paragraph,start,endParagraph=paragraph)=>({text,paragraph,endParagraph,start,end:start+text.length});
  if (edit.kind==="replace") {
    const revisedLines=paragraphs(revised);
    const covered=revisedLines.map((line,i)=>({line,i})).filter(({line})=>line.start<edit.start+wording.length && line.start+line.text.length>edit.start);
    return {kind:"replace",before:span(edit.quote,edit.paragraph,edit.start),
      after:span(wording,covered[0].i+1,edit.start,covered.at(-1).i+1)};
  }
  const destination=edit.beforeParagraph-(edit.paragraph<edit.beforeParagraph?1:0);
  const before=paragraphs(original)[edit.paragraph-1], after=paragraphs(revised)[destination-1];
  if (!before || !after || before.text!==after.text) return null;
  return {kind:"move",before:span(before.text,edit.paragraph,before.start),after:span(after.text,destination,after.start)};
}

export function changedReviewConditions(previous,current) {
  const differences=[], left=previous.reviewer,right=current.reviewer;
  const identified=r=>typeof r?.provider==="string" && r.provider.trim() && typeof r.model==="string" && r.model.trim();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if (!identified(left) || !identified(right)) differences.push("reviewer identity unavailable");
  else {
    const settings=r=>Object.entries(r.settings??{}).sort(([a],[b])=>a<b?-1:a>b?1:0);
    if(left.provider!==right.provider || left.model!==right.model || !same(settings(left),settings(right)))
      differences.push("reviewer or settings");
  }
  const earlier=previous.input, revised=current.input;
  if (!same(earlier.source,revised.source)) differences.push("reporting record");
  if (earlier.genre!==revised.genre) differences.push("genre");
  if (earlier.assignment!==revised.assignment) differences.push("assignment");
  if (earlier.excerpt!==revised.excerpt || !same(earlier.coverage,revised.coverage)) differences.push("review scope");
  return differences;
}
