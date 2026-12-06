import assert from "node:assert/strict";
import test from "node:test";
import { editorialPlan, applySuggestion, pointValue, storyAverage } from "../article-edits.mjs";
import { paragraphs } from "../writer-review.mjs";
import {revisionPassages, changedReviewConditions, DraftDecisions} from "../article-edits.mjs";
import {libraryTrial} from "../library-reading.mjs";

test("a reporter can undo the first of two library edits while keeping an independent scene", () => {
  const original = libraryTrial.input.draft;
  const lines = paragraphs(original);
  const [lead, dinner, move] = editorialPlan(libraryTrial.reply.plan, lines);
  const row = libraryTrial.reply.profile.find(item => item.id === "engagement");
  const start = original.indexOf(row.quote, lines[row.paragraph - 1].start);
  const ending = {...row, start, end:start + row.quote.length};
  const draft = new DraftDecisions(original);
  draft.keep(ending);
  assert.ok(draft.apply(original, lead));
  const adapted = "Someone who returned after dinner made two entries.";
  assert.ok(draft.apply(draft.text, dinner, adapted));
  assert.equal(draft.text, original.replace(lead.quote, lead.replacement).replace(dinner.quote, adapted));
  assert.equal(draft.changes.length, 2);
  assert.ok(draft.undo(draft.text, lead));
  assert.equal(draft.text, original.replace(dinner.quote, adapted));
  assert.ok(draft.isKept(ending));
  assert.equal(draft.changes[0].after.text, adapted);
  assert.equal(draft.text.slice(draft.range(ending).start, draft.range(ending).end), ending.quote);
  assert.ok(draft.apply(draft.text, move));
  assert.ok(paragraphs(draft.text)[2].text.includes(adapted));
  assert.equal(draft.changes[0].after.paragraph, 3);
  assert.ok(draft.undo(draft.text, dinner));
  assert.equal(draft.text, applySuggestion(original, original, move));
  assert.ok(draft.undo(draft.text, move));
  assert.equal(draft.text, original);
  assert.ok(draft.isKept(ending));
});

test("passage decisions keep duplicate wording anchored, refuse overlap and protect newer typing", () => {
  const original = "  Same wording. 📝\r\n\r\n  Same wording. 📝  \n\nFin.";
  const rows = paragraphs(original);
  const [first, second, shared] = editorialPlan([
    {paragraph:1,quote:"Same wording.",replacement:"One."},
    {paragraph:2,quote:"Same wording.",replacement:"Two."},
    {paragraph:2,quote:"wording.",replacement:"phrase."},
  ].map(row => ({...row,kind:"replace",direction:"Try this wording."})), rows);
  const draft = new DraftDecisions(original);
  draft.keep(second);
  assert.ok(draft.apply(original, second, "Line.\n\nNew line."));
  assert.equal(draft.isKept(second), false);
  assert.equal(draft.range(shared).changed, true);
  assert.equal(draft.apply(draft.text, shared), false);
  assert.ok(draft.apply(draft.text, first));
  assert.equal(draft.changes[0].after.endParagraph, 3);
  const typed = draft.text + " Another sentence.";
  assert.equal(draft.undo(typed, first), false);
  assert.ok(draft.undo(draft.text, second));
  assert.equal(draft.isKept(second), true);
  assert.equal(draft.text, original.replace(first.quote, "One."));
  assert.equal(draft.range(shared).changed, false);
});

test("a revision remembers the exact wording or paragraph that was moved, even when other text repeats",()=>{
  const draft="First word.\n\nKeep the word.\n\nMove this paragraph.\n\nA final line.";
  const [replace,move,forward]=editorialPlan([
    {kind:"replace",paragraph:2,quote:"the word",replacement:"the phrase",direction:"Specify the wording."},
    {kind:"move",paragraph:3,quote:"Move this paragraph.",beforeParagraph:1,direction:"Move earlier."},
    {kind:"move",paragraph:2,quote:"Keep the word.",beforeParagraph:4,direction:"Move later."}],paragraphs(draft));
  const own="the exact words",revised=applySuggestion(draft,draft,replace,own);
  const change=revisionPassages(draft,revised,replace,own);
  assert.equal(change.before.text,"the word");assert.equal(change.after.text,own);assert.equal(change.after.paragraph,2);
  assert.equal(revised.slice(change.after.start,change.after.end),own);
  assert.equal(revisionPassages(draft,revised+" Another sentence.",replace,own),null);
  const multiline="the phrase.\n\nA second thought.";
  const wrapped=revisionPassages(draft,applySuggestion(draft,draft,replace,multiline),replace,multiline);
  assert.equal(wrapped.after.paragraph,2);assert.equal(wrapped.after.endParagraph,3);
  for(const [edit,target,preceding,following] of [
    [move,1,undefined,"First word."],
    [forward,3,"Move this paragraph.","A final line."],
  ]) {
    const changed=applySuggestion(draft,draft,edit), span=revisionPassages(draft,changed,edit);
    assert.equal(span.before.paragraph,edit.paragraph);assert.equal(span.after.paragraph,target);
    assert.equal(changed.slice(span.after.start,span.after.end),span.before.text);
    assert.equal(span.after.precedingText,preceding);
    assert.equal(span.after.followingText,following);
  }
});

test("score comparison names changed reporting, assignment, scope or reviewer and rejects an unidentified reviewer",()=>{
  const input={draft:"First version.",genre:"Report",source:{name:"Log",text:"Filed."}},
    reviewer={provider:"local",model:"example",settings:{temperature:0}};
  const prior={input,reviewer}, next={input:{...input,draft:"An edit."},reviewer};
  assert.deepEqual(changedReviewConditions(prior,next),[]);
  assert.deepEqual(changedReviewConditions(prior,{...next,input:{...next.input,source:null,assignment:"Evening update",excerpt:true}}),
    ["reporting record","assignment","review scope"]);
  assert.deepEqual(changedReviewConditions(prior,{...next,reviewer:{...reviewer,model:"other"}}),["reviewer or settings"]);
  assert.deepEqual(changedReviewConditions(prior,{...next,reviewer:null}),["reviewer identity unavailable"]);
});

test("the story average uses all five distinct component scores and no provenance input", () => {
  const ids = ["reader-value", "contribution", "specificity", "clarity", "engagement"];
  const rows = [95, 90, 88, 44, 93].map((points, n) => ({id:ids[n], points}));
  assert.equal(storyAverage(rows), 82);
  assert.equal(storyAverage([90,85,80,40,90].map((points, n) => ({id:ids[n], points}))), 77);
  assert.equal(storyAverage(rows.map(row => ({...row, aiProbability:99}))), 82);
  assert.equal(storyAverage(rows.slice(1)), null);
  assert.equal(storyAverage([rows[0], ...rows.slice(0, 4)]), null);
  assert.equal(storyAverage(rows.map(row => row.id === "clarity" ? {...row, points:null} : row)), null);
  assert.equal(pointValue("Strong", 81), 81);
  for (const bad of [null, undefined, "81", 81.5, 101, 12]) assert.equal(pointValue("Strong", bad), null);
  assert.equal(pointValue("Limited", 0), 0);
  assert.equal(pointValue("Insufficient evidence", 60), null);
});

test("a proposed cut stays anchored and a move keeps every other word and separator", () => {
  const original = "  Opening. 📝\r\n\r\n  A long background sentence.  \n\nFinal scene.";
  const lines = paragraphs(original);
  const [cut, move, report] = editorialPlan([
    {kind:"replace",paragraph:2,quote:"A long background sentence.",direction:"Shorten this sentence.",replacement:"Some background."},
    {kind:"move",paragraph:3,quote:"Final scene.",beforeParagraph:2,direction:"Put the scene before the explanation."},
    {kind:"report",paragraph:1,quote:"Opening.",direction:"Ask who was there."},
  ], lines);
  assert.equal(applySuggestion(original, original, cut), original.replace("A long background sentence.", "Some background."));
  assert.equal(applySuggestion(original, original, move), "  Opening. 📝\r\n\r\n  Final scene.  \n\nA long background sentence.");
  assert.equal(applySuggestion("changed", original, cut), null);
  assert.equal(applySuggestion(original, original, report), null);
  assert.equal(applySuggestion(original, original, cut, "My own wording."), original.replace(cut.quote,"My own wording."));
});

test("ambiguous matches and empty or ineffective moves cannot become actionable edits", () => {
  const lines = paragraphs("Again and again.\n\nAgain again.\n\nLast.");
  const bad = [
    {kind:"replace",paragraph:2,quote:"gain",replacement:"Changed."},
    {kind:"replace",paragraph:3,quote:"Last.",replacement:"Last."},
    {kind:"move",paragraph:1,quote:"Again",beforeParagraph:2},
    {kind:"move",paragraph:2,quote:"Again",beforeParagraph:2},
    {kind:"move",paragraph:2,quote:"Again",beforeParagraph:99},
    {kind:"replace",paragraph:3,quote:"Other",replacement:"Changed."}
  ].map(note => ({...note,direction:"Consider this change."}));
  assert.deepEqual(editorialPlan(bad, lines), []);
});
