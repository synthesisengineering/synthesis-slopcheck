const { before, test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

let review;
before(async () => { review = await import("../writer-review.mjs"); });

const precise = "On Tuesday, rain came through the library roof. We set a blue mixing bowl under the drip. By noon the bowl was full and the atlas on the bottom shelf was dry.";
const vague = "On Tuesday, rain came through the library roof. Our response made a significant impact on the community. By noon we had achieved meaningful results.";
const note = { paragraph: 1, quote: "meaningful results", reason: "Readers cannot see the result.", action: "show-outcome" };
const response = (...findings) => JSON.stringify({ findings });

test("the first screen offers a draft and hosted review before optional settings", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");
  assert.ok(html.indexOf('id="content"') < html.indexOf('id="provider"'));
  assert.match(html, /value="hosted" checked/);
  assert.match(html, /id="analyze-button"[^>]*>Review my draft</);
  assert.match(html, /<details[^>]*id="review-settings"[^>]*>/);
});

test("a first-time visitor can open the worked reading before sending their draft", () => {
  const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");
  const example = html.indexOf('id="example-button"');
  assert.ok(example > 0 && example < html.indexOf('id="review-settings"'));
  assert.match(html, /<dialog[^>]+id="worked-example"[^>]+aria-labelledby="example-heading"/);
  assert.match(html, /Prewritten editorial note/);
});

test("the worked reading anchors the unsupported claim and opens fresh each time", () => {
  const { draft, findings } = review.libraryExample();
  const [item] = findings;
  assert.equal(draft.slice(item.start, item.end), "brought twice as many people");
  assert.match(draft, /24 entries/);
  assert.match(item.reason, /counted twice/);
  const changed = review.editPassage(draft, findings, item, "coincided with more entries");
  assert.match(changed, /coincided with more entries/);
  const reopened = review.libraryExample();
  assert.equal(reopened.draft, draft);
  assert.equal(reopened.findings[0].quote, "brought twice as many people");
});

test("one contextual request reviews the numbered draft and returns an exact source range", async () => {
  const calls = [];
  const run = async request => { calls.push(request); return response(note); };
  const result = await review.readDraft(vague, run);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].userContent, vague);
  assert.deepEqual(JSON.parse(calls[0].userPrompt), [{ paragraph: 1, text: vague }]);
  const [finding] = result.findings;
  assert.equal(vague.slice(finding.start, finding.end), note.quote);
  assert.equal(finding.reason, note.reason);
  assert.match(finding.revision, /What changed/);
  assert.equal(result.omitted, 0);
});

test("a real empty review is valid, an invented or ambiguous quote is never attached", async () => {
  assert.deepEqual((await review.readDraft(precise, async () => response())).findings, []);
  const repeated = "First: here, here.\n\n  🙂 here again.";
  const result = await review.readDraft(repeated, async () => response(
    { ...note, quote: "here" },
    { ...note, quote: "never written" },
    { ...note, paragraph: 2, quote: "here again" }
  ));
  assert.equal(result.omitted, 2);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].start, repeated.lastIndexOf("here again"));
  await assert.rejects(() => review.readDraft(repeated, async () => response({ ...note, quote: "here" })));
  await assert.rejects(() => review.readDraft(precise, async () => "not a review"));
});

test("overlapping quotes and findings without a reason or revision cannot become controls", async () => {
  const result = await review.readDraft(vague, async () => response(
    { ...note, reason: "" }, { ...note, action: "unknown" }, note, { ...note, quote: "results" }
  ));
  assert.equal(result.findings.length, 1);
  assert.equal(result.omitted, 3);
});

test("revision advice never supplies a fact from outside the draft", async () => {
  const invented = "We moved the collection to the basement.";
  const reading = await review.readDraft(vague, async () => response({ ...note, revision: invented }));
  assert.doesNotMatch(reading.findings[0].revision, /basement/);
  assert.match(reading.findings[0].revision, /What changed/);
  const source = vague + "\n\nThe atlas stayed dry.";
  const reuse = { ...note, action: "use-detail", support: { paragraph: 2, quote: "The atlas stayed dry." } };
  const supported = await review.readDraft(source, async () => response(reuse));
  assert.match(supported.findings[0].revision, /“The atlas stayed dry\.”/);
  await assert.rejects(() => review.readDraft(source, async () => response({
    ...reuse, support: { paragraph: 2, quote: invented }
  })));
});

test("an on-device wording check distinguishes the paired drafts without a provider", () => {
  const findings = review.checkWording(vague);
  assert.ok(findings.some(f => f.quote.includes("significant impact")));
  assert.ok(findings.some(f => f.quote.includes("meaningful results")));
  for (const item of findings) {
    assert.equal(vague.slice(item.start, item.end), item.quote);
    assert.ok(item.reason && item.revision);
  }
  assert.deepEqual(review.checkWording(precise), []);
  assert.deepEqual(review.checkWording("We saw a significant impact: the roof stopped leaking."), []);
  assert.deepEqual(review.checkWording("The grant report called it “meaningful results.” I wanted to know which shelf had stayed dry."), []);
  assert.deepEqual(review.checkWording("It is important that the atlas stays dry."), []);
});

test("local findings are located independently when a phrase occurs twice", () => {
  const draft = "Meaningful results.\r\n\r\n🙂 Meaningful results.";
  const findings = review.checkWording(draft);
  assert.deepEqual(findings.map(f => [f.start, f.end]), [
    [0, "Meaningful results".length], [draft.lastIndexOf("Meaningful"), draft.length - 1],
  ]);
});

test("a writer's edit changes only that occurrence and keeps later decisions aligned", () => {
  const draft = "🙂 Meaningful results. Then meaningful results.";
  const notes = review.checkWording(draft);
  notes[1].decision = "kept";
  const next = review.editPassage(draft, notes, notes[0], "One dry atlas");
  assert.equal(next, "🙂 One dry atlas. Then meaningful results.");
  assert.equal(notes[0].decision, "edited");
  assert.equal(notes[1].decision, "kept");
  assert.equal(next.slice(notes[1].start, notes[1].end), "meaningful results");
  assert.throws(() => review.editPassage("a different draft", notes, notes[1], "wrong"));
});
