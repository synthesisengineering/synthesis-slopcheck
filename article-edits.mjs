import { locate, paragraphs } from "./writer-review.mjs";
import { reportingRecords } from "./reporting-sources.mjs";
import editorialRubric from "./editorial-rubric.json" with { type: "json" };

export { editorialRubric };
// The dashboard names the craft being judged. The rubric ID stays the same
// across the model response, passage links and saved comparisons.
export const axes = editorialRubric.axes.map(axis =>
  axis.id === "engagement" ? {...axis, label:"Engaging writing"} : axis
);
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
  const revisedLines = paragraphs(revised);
  const before=paragraphs(original)[edit.paragraph-1], after=revisedLines[destination-1];
  if (!before || !after || before.text!==after.text) return null;
  return {
    kind: "move",
    before: span(before.text, edit.paragraph, before.start),
    after: {
      ...span(after.text, destination, after.start),
      precedingText: revisedLines[destination - 2]?.text,
      followingText: revisedLines[destination]?.text,
    },
  };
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
  if (!same(reportingRecords(earlier),reportingRecords(revised))) differences.push("reporting record");
  if (earlier.genre!==revised.genre) differences.push("genre");
  if (earlier.assignment!==revised.assignment) differences.push("assignment");
  if (earlier.question!==revised.question) differences.push("editorial question");
  if (earlier.excerpt!==revised.excerpt || !same(earlier.coverage,revised.coverage)) differences.push("review scope");
  return differences;
}

// Decisions stay anchored to the reviewed paragraphs. Rebuilding from that snapshot
// lets Undo remove just one decision, even after another paragraph moved or grew.
export class DraftDecisions {
  constructor(original) {
    this.original = original;
    this.lines = paragraphs(original);
    this.edits = new Map();
    this.keeps = new Map();
    this.rebuild();
  }
  key(item) {
    return item.kind === "move" ? "move-" + item.paragraph : item.start + ":" + item.end;
  }
  isKept(item) { return this.keeps.has(this.key(item)); }
  keep(item) {
    const key = this.key(item);
    if (this.keeps.has(key)) this.keeps.delete(key);
    else {
      const range = this.range(item);
      if (range && !range.changed) this.keeps.set(key, item);
    }
  }
  rebuild() {
    const order = this.lines.map((line, index) => ({...line, number:index + 1, replacements:[]}));
    this.byParagraph = new Map(order.map(line => [line.number, line]));
    for (const edit of this.edits.values()) {
      const line = this.byParagraph.get(edit.paragraph);
      if (edit.kind === "move") {
        order.splice(order.indexOf(line), 1);
        order.splice(order.indexOf(this.byParagraph.get(edit.beforeParagraph)), 0, line);
      } else line.replacements.push(edit);
    }
    let cursor = 0;
    let text = "";
    for (const [index, line] of order.entries()) {
      const slot = this.lines[index];
      text += this.original.slice(cursor, slot.start);
      cursor = slot.start + slot.text.length;
      line.currentStart = text.length;
      let start = line.start;
      line.replacements.sort((a,b) => a.start - b.start);
      for (const edit of line.replacements) {
        text += this.original.slice(start, edit.start) + edit.wording;
        start = edit.end;
      }
      text += this.original.slice(start, line.start + line.text.length);
      line.currentEnd = text.length;
    }
    this.text = text + this.original.slice(cursor);
    this.currentLines = paragraphs(this.text);
  }
  range(item) {
    const line = this.byParagraph.get(item.paragraph) ?? [...this.byParagraph.values()]
      .find(row => item.start >= row.start && item.end <= row.start + row.text.length);
    if (!line || item.start < line.start || item.end > line.start + line.text.length ||
        this.original.slice(item.start, item.end) !== item.quote) return null;
    const offset = (position, end) => {
      let result = line.currentStart + position - line.start;
      for (const edit of line.replacements) {
        if (position >= edit.end) result += edit.wording.length - (edit.end - edit.start);
        else if (position > edit.start) return result - (position - edit.start) + (end ? edit.wording.length : 0);
      }
      return result;
    };
    const start = offset(item.start, false), end = offset(item.end, true);
    const changed = line.replacements.some(edit => item.start < edit.end && edit.start < item.end);
    return {...this.span(start, end), changed};
  }
  span(start, end) {
    const lineAt = at => Math.max(1, this.currentLines.filter(row => row.start <= at).length);
    return {start, end, text:this.text.slice(start, end), paragraph:lineAt(start), endParagraph:lineAt(Math.max(start, end - 1))};
  }
  apply(current, item, wording = item.replacement, beforeParagraph = item.beforeParagraph) {
    const key = this.key(item);
    const range = this.range(item);
    if (current !== this.text || !range || this.edits.has(key)) return false;
    const paragraph = item.paragraph ?? this.lines.findIndex(line => item.start >= line.start && item.end <= line.start + line.text.length) + 1;
    if (item.kind === "move") {
      if (!this.byParagraph.has(beforeParagraph) || beforeParagraph === paragraph) return false;
    } else if (range.changed || typeof wording !== "string" || wording.length > 48000 || wording === item.quote) return false;
    this.edits.set(key, {...item, paragraph, kind:item.kind === "move" ? "move" : "replace", wording, beforeParagraph,
      previousKeep:this.keeps.get(key)});
    this.rebuild();
    if (this.text === current) {
      this.edits.delete(key);
      this.rebuild();
      return false;
    }
    this.keeps.delete(key);
    return true;
  }
  undo(current, item) {
    const key = this.key(item);
    const edit = this.edits.get(key);
    if (current !== this.text || !edit) return false;
    this.edits.delete(key);
    this.rebuild();
    if (edit.previousKeep) this.keeps.set(key, edit.previousKeep);
    return true;
  }
  get changes() {
    return Array.from(this.edits.values(), item => {
      if (item.kind === "move") {
        const line = this.byParagraph.get(item.paragraph);
        const after = this.span(line.currentStart, line.currentEnd);
        after.precedingText = this.currentLines[after.paragraph - 2]?.text;
        after.followingText = this.currentLines[after.endParagraph]?.text;
        return {kind:"move", before:{paragraph:item.paragraph, endParagraph:item.paragraph,
          start:line.start, end:line.start + line.text.length, text:line.text}, after};
      }
      return {kind:"replace", before:{start:item.start, end:item.end, paragraph:item.paragraph,
        endParagraph:item.paragraph, text:item.quote}, after:this.range(item)};
    });
  }
}
