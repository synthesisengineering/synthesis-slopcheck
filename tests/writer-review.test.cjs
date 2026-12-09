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

test("a writer can open the FAQ from a draft and find the review, methodology and other tools", () => {
  const home = readFileSync(resolve(__dirname, "../index.html"), "utf8");
  const faq = readFileSync(resolve(__dirname, "../faq.html"), "utf8");
  // Opening a reference page must preserve the open draft in its original tab.
  assert.match(home, /<a\b(?=[^>]*href="faq\.html")(?=[^>]*target="_blank")(?=[^>]*rel="noopener")[^>]*>/);
  assert.match(faq, /href="index\.html"/);
  const example = faq.match(/href="index\.html#content=([^"]+)"/);
  assert.equal(decodeURIComponent(example[1]), mixedDraft);
  assert.match(faq, /href="https:\/\/github\.com\/synthesisengineering\/synthesis-story-review"/);
  for (const host of ["originality.ai", "gptzero.me", "prowritingaid.com", "hemingwayapp.com"]) {
    assert.ok(faq.includes('href="https://' + host + '/'), host);
  }
  assert.doesNotMatch(faq, /<script\b/i);
});

const sourceDraft = "The door closes at nine. There were 42 entries. Count each return twice. There are 20 chairs.";
const sourceRecord = { name: "Desk log", text: "The door closes at nine.\nMay 14: 24 entries." };
const sourceRun = (items) => async () => JSON.stringify({ takeaway: "When to arrive and what the gate counts.", findings: items });
const countFinding = { paragraph: 1, quote: "42 entries", kind: "contradicted", reason: "The log gives a different count.", evidence: { paragraph: 2, quote: "May 14: 24 entries." } };

test("instrument counts in either word order keep their source; a real closing time still needs hours", async () => {
  const cases = [
    ["Readings arrived from all four instruments.", "All four instruments sent readings."],
    ["All four instruments sent readings again.", "All four instruments sent readings."],
    ["The lab receives readings from four to six instruments.", "Four to six instruments send readings."],
    ["The exhibit opens with four instruments.", "The first display holds four instruments."]
  ];
  for (const [text, evidence] of cases) {
    const record = {name:"Exhibit and instrument log", text:evidence};
    const item = {paragraph:1, quote:text, kind:"supported", reason:"Compare the count.", evidence:{paragraph:1, quote:record.text}};
    const reading = await review.recordFindings(text, record, {findings:[item]});
    assert.equal(reading.findings[0].kind, "source-match", text);
  }
  const record = {name:"Instrument log", text:"All four instruments sent readings."};
  for (const text of ["The library closes at six.", "The counter is open from four to six.",
    "The fair runs from seven until nine.", "The doors open at 6:15 p.m."]) {
    const item = {paragraph:1, quote:text, kind:"supported", reason:"Compare the schedule.", evidence:{paragraph:1, quote:record.text}};
    const reading = await review.recordFindings(text, record, {findings:[item]});
    assert.equal(reading.findings[0].kind, "unconfirmed", text);
    assert.match(reading.findings[0].reason, /hours/);
  }
});


const closing = "The library closes at six";
test("a change in station counts and a room's staffing hours require different evidence", async () => {
  const compare = async (text, cited) => {
    const record = {name:"Desk record", text:cited};
    const finding = {kind:"supported", paragraph:1, quote:text, reason:"Compare the desk record.", evidence:{paragraph:1, quote:cited}};
    return (await review.recordFindings(text, record, {findings:[finding]})).findings[0];
  };
  const count = "The number of reporting stations rose from four to six.";
  assert.equal((await compare(count, "Four stations reported last week; six reported this week.")).kind, "source-match");
  const staffed = "The reading room is staffed until six.";
  assert.equal((await compare(staffed, "The gate recorded four entries.")).kind, "unconfirmed");
  assert.equal((await compare(staffed, "Staff at the reading room go off duty at 6 p.m.")).kind, "source-match");
});
const opinion = "the steward thinks it should stay open later.";
const mixedDraft = closing + ", but " + opinion;
const noticeLine = "The library closes at six on Thursdays.";
const interviewLine = "The steward would like the library to stay open later.";
const notice = { name: "Thursday notice", text: noticeLine };
const packet = { name: "Thursday notice and steward interview", text: noticeLine + "\n\n" + interviewLine };
const hoursNote = { paragraph: 1, quote: closing, kind: "supported", reason: "The notice lists six as the closing time.", evidence: { paragraph: 1, quote: noticeLine } };
const viewNote = { paragraph: 1, quote: opinion, speaker: "the steward", kind: "viewpoint", reason: "A preference.", evidence: { paragraph: 2, quote: interviewLine } };

test("one sentence keeps the schedule and the attributed preference separately actionable", async () => {
  // A provider also tries to attach an exact schedule quotation to the speaker's wish.
  const bad = { ...hoursNote, quote: "stay open later", kind: "contradicted", reason: "The closing time disproves the wish." };
  const mixed = { ...bad, quote: mixedDraft };
  const result = await review.readWithRecord(mixedDraft, packet, sourceRun([mixed, bad, hoursNote, viewNote]));
  assert.equal(result.findings.length, 2);
  const [fact, view] = result.findings;
  assert.equal(fact.quote, closing);
  assert.equal(view.quote, opinion);
  assert.equal(view.evidence.quote, interviewLine);
  assert.equal(view.proposal, undefined);
  review.setSourceMatch(fact, "confirmed");
  review.setSourceMatch(view, "confirmed");
  view.decision = "kept";
  assert.deepEqual(review.editorialRecord(result).findings.map(n => n.kind), ["supported", "viewpoint"]);
  assert.equal(review.editorialRecord(result).findings[1].speaker, "the steward");
  assert.equal(review.editorialRecord(result).findings[1].sourceMatch, "confirmed");
  review.setSourceMatch(view, "uncertain");
  assert.equal(view.kind, "viewpoint");
  assert.match(view.reason, /attribution/i);
  assert.equal(mixedDraft.slice(view.start, view.end), opinion);
});

test("a schedule cannot establish who holds a view, including when the model repeats the original failure", async () => {
  const old = "The event steward wants the north door to stay open for the shorter walk from Mill Square.";
  for (const [text, quote] of [[old, old], [mixedDraft, "should stay open later"]]) {
    const wrong = { ...hoursNote, quote, kind: "contradicted", reason: "The door closes at six." };
    const result = await review.readWithRecord(text, notice, sourceRun([wrong]));
    const view = result.findings.find(n => n.kind === "viewpoint");
    assert.ok(view);
    assert.equal(view.evidence, undefined);
    assert.equal(view.proposal, undefined);
    assert.match(view.reason, /attribution|interview/i);
    assert.throws(() => review.setSourceMatch(view, "confirmed"));
  }
  const differentSpeaker = { name: "Desk notes", text: noticeLine + "\n\nThe caretaker would like the library to stay open later." };
  const mistaken = { ...viewNote, evidence: { paragraph: 2, quote: "The caretaker would like the library to stay open later." } };
  const result = await review.readWithRecord(mixedDraft, differentSpeaker, sourceRun([hoursNote, mistaken]));
  assert.equal(result.findings.find(n => n.kind === "viewpoint").evidence, undefined);
});

test("an incorrect hour and a reported factual statement both remain checkable", async () => {
  const late = closing.replace("six", "seven");
  const first = { ...hoursNote, quote: late, kind: "contradicted" };
  const result = await review.readWithRecord(late + " and " + opinion, packet, sourceRun([first, viewNote]));
  const [fact, view] = result.findings;
  review.setSourceMatch(fact, "confirmed");
  assert.equal(fact.kind, "contradicted");
  assert.equal(view.kind, "viewpoint");
  const attributedFact = "The steward says the library closes at seven.";
  const check = await review.readWithRecord(attributedFact, notice, sourceRun([{ ...first, quote: attributedFact }]));
  review.setSourceMatch(check.findings[0], "confirmed");
  assert.equal(check.findings[0].kind, "contradicted");
});

test("pasting a mixed passage without a record asks for evidence and keeps the view", async () => {
  const result = await review.readDraft(mixedDraft, sourceRun([
    { paragraph: 1, quote: closing, kind: "fact-to-check" },
    { paragraph: 1, quote: opinion, kind: "viewpoint", speaker: "the steward" }
  ]));
  assert.deepEqual(result.findings.map(n => n.kind), ["fact-to-check", "viewpoint"]);
  assert.ok(result.findings.every(n => !n.evidence && !n.proposal));
  assert.match(result.findings[0].reason, /record/i);
  const overlooked = await review.readDraft(mixedDraft, sourceRun([viewNote]));
  assert.deepEqual(overlooked.findings.map(n => n.kind), ["fact-to-check", "viewpoint"]);
});

test("a price citation cannot establish an opening hour in the opposing-views article", async () => {
  const copy = "Walkers can use the south door on Reed Street until 9 p.m.";
  const packet = { name: "Program notice", text: "Both doors have free admission." };
  const proposed = { paragraph: 1, quote: "the south door on Reed Street until 9 p.m.", kind: "contradicted",
    reason: "The route is wrong.", evidence: { paragraph: 1, quote: packet.text } };
  const reading = await review.readWithRecord(copy, packet, sourceRun([proposed]));
  assert.equal(reading.findings[0].kind, "unconfirmed");
  assert.equal(reading.findings[0].proposal, undefined);
  assert.match(reading.findings[0].reason, /time|hours/);
});

test("a single mixed verdict leaves the independent claim open and an attributed reason remains checkable", async () => {
  const broad = await review.readWithRecord(mixedDraft, notice, sourceRun([{ ...hoursNote, quote: mixedDraft, kind: "contradicted" }]));
  assert.deepEqual(broad.findings.map(n => [n.quote, n.kind]), [[closing, "fact-to-check"], [opinion, "viewpoint"]]);
  const premise = "the last bus leaves at seven.";
  const sentence = "The steward wants to stay open later because " + premise;
  const schedule = { name: "Timetable", text: "The last bus leaves at six." };
  const factual = { ...hoursNote, quote: premise, kind: "contradicted", evidence: { paragraph: 1, quote: schedule.text } };
  const result = await review.readWithRecord(sentence, schedule, sourceRun([factual]));
  const fact = result.findings.find(n => n.quote === premise);
  review.setSourceMatch(fact, "confirmed");
  assert.equal(fact.kind, "contradicted");
  assert.equal(result.findings.find(n => n.kind === "viewpoint").quote, "The steward wants to stay open later");
  const distribution = "The schedule favors morning commuters.";
  const neutral = await review.readWithRecord(distribution, schedule, sourceRun([{ ...factual, quote: distribution }]));
  assert.equal(neutral.findings[0].kind, "source-match");
});

test("a sourced reading ties an exact draft passage to a separate record and retains an open question", async () => {
  const result = await review.readWithRecord(sourceDraft, sourceRecord, sourceRun([
    countFinding, { paragraph: 1, quote: "20 chairs", kind: "unconfirmed", reason: "Who counted the seats?" },
    { paragraph: 1, quote: "Count each return twice.", kind: "strength", reason: "Readers understand why entries differ from people." }
  ]));
  assert.equal(result.findings[0].evidence.quote, "May 14: 24 entries.");
  assert.equal(result.findings[0].evidence.name, "Desk log");
  assert.equal(result.findings[1].kind, "unconfirmed");
  assert.equal(result.findings[2].kind, "strength");
  assert.ok(result.findings.every(n => sourceDraft.slice(n.start, n.end) === n.quote));
  assert.ok(result.takeaway);
});

test("an invented or ambiguous citation cannot support a verdict and a draft cannot corroborate itself", async () => {
  for (const text of ["The unrelated source says nothing about entries.", "A line\nMay 14: 24 entries. May 14: 24 entries."]) {
    const result = await review.readWithRecord(sourceDraft, { ...sourceRecord, text }, sourceRun([countFinding]));
    assert.equal(result.findings[0].kind, "unconfirmed");
    assert.equal(result.findings[0].evidence, undefined);
    assert.equal(result.unmatchedEvidence, 1);
    assert.doesNotMatch(result.findings[0].reason, /log gives a different count/i);
  }
  await assert.rejects(() => review.readWithRecord(sourceDraft, { name: "Copy", text: sourceDraft }, sourceRun([countFinding])), /independent/i);
});

test("a funding decision retains its stated use and the limits of the source", async () => {
  const allocation = "The museum budgeted money for four weekends. Those funds pay for a relief guide.";
  const qualified = "Funding for a relief guide is approved for the first weekend only.";
  const proposed = "Funding for a relief guide on all four weekends is proposed.";
  const approved = "The grant pays the relief guide on all four weekends.";
  const reviewWith = async (draft, text, kind, quote = text) => review.readWithRecord(draft,
    {name:"Exhibition minutes",text}, sourceRun([{paragraph:1,quote:draft,kind,
      reason:"Compare the spending period and authorization in the minutes.",evidence:{paragraph:1,quote}}]));

  for (const text of [qualified, proposed]) {
    const result = await reviewWith(allocation,text,"contradicted");
    assert.equal(result.findings.length,1);
    const [note] = result.findings;
    assert.equal(note.sourceMatch,"pending");
    assert.equal(note.proposal.kind,"contradicted");
    assert.equal(note.evidence.quote,text);
    review.setSourceMatch(note,"confirmed");
    assert.equal(note.kind,"contradicted");
  }
  const silent = await reviewWith(allocation,"The studio opens in April.","supported",approved);
  assert.equal(silent.findings[0].kind,"unconfirmed");
  assert.equal(silent.findings[0].evidence,undefined);

  const extra = "A second exhibition will open in May.";
  for (const draft of [allocation+" "+extra, "The museum budgeted money for four weekends. "+extra]) {
    const result = await reviewWith(draft,approved,"supported");
    const promise = result.findings.find(note => note.quote === extra);
    assert.equal(promise.kind,"fact-to-check");
    assert.equal(promise.evidence,undefined);
  }
});

test("a promise to consider a proposal cannot substantiate a promised decision", async () => {
  const draft = "In June the council will decide whether to renew the lease.";
  const consider = "In June the council will consider whether to renew the lease.";
  const read = async (claim, text, quote, kind = "supported") =>
    (await review.readWithRecord(claim, {name:"Meeting notice",text}, sourceRun([{
      paragraph:1,quote:claim,kind,reason:"The meeting is scheduled for June.",evidence:{paragraph:1,quote},
    }]))).findings[0];
  for (const kind of ["supported","contradicted","unconfirmed"]) {
    const note = await read(draft, consider+" The council will decide the plumbing contract.", consider, kind);
    assert.equal(note.kind,"unconfirmed");
    assert.equal(note.evidence.quote,consider);
    assert.equal(note.proposal,undefined);
    assert.match(note.reason,/decision/iu);
    assert.throws(() => review.setSourceMatch(note,"confirmed"));
  }
  const fullPromise = "In June the council will consider the lease and then decide whether to renew it.";
  assert.equal((await read(draft,fullPromise,"the council will consider the lease")).proposal.kind,"supported");
  assert.equal((await read(draft,"Meeting notice: "+draft,draft)).proposal.kind,"supported");
  const refusal = "The council will consider the lease in June but will not decide it at that meeting.";
  assert.equal((await read(draft,refusal,refusal,"contradicted")).proposal.kind,"contradicted");
  assert.equal((await read(consider, "Meeting notice: "+consider, consider)).proposal.kind,"supported");
});

test("a sourced review records proposed findings, human decisions and revisions independently", async () => {
  const result = await review.readWithRecord(sourceDraft, sourceRecord, sourceRun([countFinding]));
  const note = result.findings[0];
  review.setSourceMatch(note, "confirmed");
  note.decision = "kept";
  note.editorReason = "Waiting for a signed correction.";
  const kept = review.editorialRecord(result);
  assert.equal(kept.findings[0].original, "42 entries");
  assert.equal(kept.findings[0].decision, "kept");
  assert.equal(kept.findings[0].kind, "contradicted");
  assert.equal(kept.findings[0].editorReason, note.editorReason);
  review.editPassage(sourceDraft, result.findings, note, "24 entries");
  const edited = review.editorialRecord(result);
  assert.equal(edited.findings[0].current, "24 entries");
  assert.equal(edited.findings[0].original, "42 entries");
  assert.equal(edited.findings[0].decision, "edited");
  assert.equal(edited.findings[0].needsRecheck, true);
  assert.equal(edited.findings[0].kind, "needs-recheck");
  assert.equal(edited.findings[0].previousFinding.kind, "contradicted");
  assert.equal(edited.findings[0].previousFinding.reason, countFinding.reason);
  assert.equal(review.currentFinding(note).title, "Edited passage needs a fresh review");
  assert.doesNotMatch(edited.findings[0].reason, /different count/);
});

test("an exact line from the wrong venue cannot become a contradiction without the editor confirming the match", async () => {
  const copy = "Use the Reed Street library until 9 p.m.";
  const source = { name: "Quay Road hours", text: "The Quay Road library closes at 8 p.m." };
  const result = await review.readWithRecord(copy, source, sourceRun([{
    paragraph: 1, quote: "until 9 p.m.", kind: "contradicted", reason: "Change the time to 8.",
    evidence: { paragraph: 1, quote: "closes at 8 p.m." }
  }]));
  const note = result.findings[0];
  assert.equal(note.kind, "source-match");
  assert.doesNotMatch(result.takeaway, /When to arrive and what the gate counts/);
  assert.doesNotMatch(note.reason, /Change the time/);
  assert.equal(review.editorialRecord(result).findings[0].kind, "source-match");
  review.setSourceMatch(note, "uncertain");
  const [decision] = review.editorialRecord(result).findings;
  assert.equal(decision.kind, "unconfirmed");
  assert.equal(decision.sourceMatch, "uncertain");
  assert.equal(decision.proposal.kind, "contradicted");
  assert.equal(decision.current, "until 9 p.m.");
  review.setSourceMatch(note, "pending");
  assert.equal(note.kind, "source-match");
});

test("the desk reads each eligible original and keeps a writer's rationale tied to that version", async () => {
  const { reviewOriginals } = await import("../scripts/review-originals.mjs");
  const prior = await review.readWithRecord(sourceDraft, sourceRecord, sourceRun([countFinding]));
  prior.findings[0].decision = "kept";
  prior.findings[0].editorReason = "Second signed log requested.";
  prior.reportedMiss = "The chair count needs a source.";
  const receipt = review.editorialRecord(prior);
  const file = { record: sourceRecord, drafts: [
    { id: "a", eligible: true, text: sourceDraft },
    { id: "b", eligible: false, text: sourceDraft },
    { id: "c", eligible: true, text: sourceDraft + " Revised." },
    { id: "d", eligible: true, text: sourceDraft, record: null },
  ] };
  let calls = 0;
  const results = await reviewOriginals(file, async req => {
    calls++;
    if (req.userContent.includes("Revised.")) throw new Error("Provider unavailable.");
    return req.systemPrompt.includes("separate reporting record") ? sourceRun([countFinding])() : response();
  }, [receipt]);
  assert.equal(calls, 3);
  assert.deepEqual(results.map(r => r.status), ["reviewed", "ineligible", "failed", "reviewed"]);
  assert.equal(results[0].editorialDecision.findings[0].editorReason, "Second signed log requested.");
  assert.equal(results[0].editorialDecision.reportedMiss, prior.reportedMiss);
  assert.equal(results[2].editorialDecision, undefined);
  assert.equal(results[3].sourceCheck, "No record supplied");
  await assert.rejects(() => reviewOriginals({ drafts: [file.drafts[0], file.drafts[0]] }, sourceRun([])), /unique/);
});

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
  assert.match(html, /<a[^>]+href="article-example\.html"[^>]+target="_blank"[^>]*>[^<]*full article/i);
});

test("the full library story anchors the claim, its later qualification and fresh editorial decisions", async () => {
  const { libraryStory } = await import("../library-reading.mjs");
  const { readArticle } = await import("../article-review.mjs");
  const { draft } = libraryStory.input;
  assert.ok(draft.split(/\s+/u).length >= 500, "a complete feature-length exercise");
  const open = () => readArticle(libraryStory.input, () => JSON.stringify(libraryStory.reply));
  const reading = await open();
  const [early, late] = reading.structure.passages;
  assert.ok(late.paragraph > early.paragraph);
  for (const p of [early, late]) assert.equal(draft.slice(p.start, p.end), p.quote);
  const claim = reading.facts.find(note => note.quote.includes("twice as many people"));
  assert.ok(claim);
  const edited = review.editPassage(draft, reading.findings, claim, "gate entries doubled");
  assert.ok(edited.includes("gate entries doubled"));
  assert.equal((await open()).facts.find(note => note.original === claim.original).quote, claim.original);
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
