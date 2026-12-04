import assert from "node:assert/strict";
import test from "node:test";
import { editorialPlan, applySuggestion, pointValue, storyAverage } from "../article-edits.mjs";
import { paragraphs } from "../writer-review.mjs";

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
