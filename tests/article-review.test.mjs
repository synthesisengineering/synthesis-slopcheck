import test from "node:test";
import assert from "node:assert/strict";
import { editorialRecord, setSourceMatch } from "../writer-review.mjs";
import { onRequest } from "../functions/api/review.js";
import { readArticle, articleRequest, axes } from "../article-review.mjs";
import { inputDigest, reviewInput, serializeReview } from "../review-contract.mjs";
import { modelCatalog, callModel } from "../model-api.mjs";
import { sponsoredReview, reserveDailyReview } from "../hosting/sponsored-review.mjs";
import { privateUsagePolicy, quotaStatement } from "../hosting/usage.mjs";
import { runInNewContext } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { libraryStory } from "../library-reading.mjs";

const draft = "On Monday the ferry logged 24 crossings.\n\nThe second boat carried the mail.";
const source = { name: "Monday ledger", text: "Monday: 21 crossings." };
const ids = ["reader-value", "contribution", "specificity", "clarity", "engagement"];

test("one allocation and its stated use keep the board notice alongside the full library story", async () => {
  const {input, reply} = libraryStory;
  const allocation = "The board has set aside money for the six Thursdays. That covers the second person";
  const approval = "Money for a second staff member on those six evenings is approved.";
  const attendance = "Longer Thursday hours brought twice as many people to the library.";
  const decision = "At the end of the trial the board will decide whether to pay for a second evening every week.";
  const facts = [
    {paragraph:2, quote:attendance, kind:"unconfirmed", reason:"The gate counted entries during different hours and can count a reader twice."},
    {paragraph:6, quote:allocation, kind:"supported", reason:"The trial notice approves funding for the second staff member on all six evenings.", evidence:{paragraph:2,quote:approval}},
    {paragraph:2, quote:decision, kind:"unconfirmed", reason:"The notice promises consideration at the end of the trial. It gives no deadline for a decision."},
  ];
  const result = await readArticle(input, async () => JSON.stringify({...reply, facts}));
  assert.equal(result.paragraphCount,9);
  assert.equal(result.profile.length,5);
  const staffing = result.facts.filter(note => note.start >= input.draft.indexOf(allocation) && note.start < input.draft.indexOf(allocation) + allocation.length);
  assert.deepEqual(staffing.map(note => [note.quote, note.kind, note.evidence?.quote]), [[allocation, "source-match", approval]]);
  assert.equal(staffing[0].sourceMatch,"pending");
  assert.equal(staffing[0].evidence.context,input.source.text.split("\n\n")[1]);
  setSourceMatch(staffing[0],"confirmed");
  assert.equal(staffing[0].kind,"supported");
  for (const quote of [attendance,decision]) assert.equal(result.facts.find(note => note.quote === quote).kind,"unconfirmed");
});

function reply() {
  return { genre: "Report", profile: ids.map((id, i) => ({id, rating: ["Strong","Mixed","Strong","Strong","Limited"][i], paragraph: 2, quote: "carried the mail", reason: "The mail explains why there was a second boat."})), findings: [], facts: [{kind:"contradicted", paragraph:1, quote:"24 crossings", reason:"The ledger gives 21 crossings.", evidence:{paragraph:1, quote:"21 crossings"}}] };
}

const guide = JSON.parse(readFileSync(new URL("./footbridge-guide.json", import.meta.url), "utf8"));
const guideFacts = JSON.parse(readFileSync(new URL("./footbridge-facts.json", import.meta.url), "utf8"));

test("the hosted service sends the ending at the combined limit and rejects oversize input before admission", async () => {
  const source = {name:"Gate notebook",text:"The first scan takes place inside the gate."};
  const assignment = "For ferry passengers.";
  const ending = "The last passenger boarded at six.";
  const opening = "A cyclist 🚲 joined the queue. ";
  const overhead = source.name.length + source.text.length + assignment.length;
  const seen = [];
  let reservations = 0;
  for (const size of [47999,48000,48001]) {
    const draft = opening + "a".repeat(size - overhead - opening.length - ending.length - 2) + "\n\n" + ending;
    const body = {draft,source,assignment,genre:"Report"};
    const request = new Request("https://example.org/api/review",{method:"POST",
      headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const response = await sponsoredReview(request,{
      reserve:async()=>{reservations++;return true;},generate:async job=>{
        const item=JSON.parse(job.userPrompt);
        assert.equal(item.draft.map(row=>row.text).join("\n\n"),draft);
        assert.equal(item.source.name,source.name);
        assert.equal(item.source.paragraphs[0].text,source.text);
        seen.push(item.draft.at(-1).text);
        return "{}";
      }
    });
    assert.equal(response.status,size>48000?413:200);
  }
  assert.deepEqual(seen,[ending,ending]);
  assert.equal(reservations,2);
});

test("excerpt scope reaches the reviewer and binds the saved reading to that scope", async () => {
  const whole = {draftId:"ferry",draft,source,genre:"Report"};
  const part = {...whole,excerpt:true};
  const input = reviewInput(part);
  const reading = await readArticle(input, async job=>{
    assert.match(JSON.parse(job.userPrompt).scope,/excerpt/);
    return JSON.stringify(reply());
  });
  assert.equal(reading.excerpt,true);
  assert.equal(JSON.parse(articleRequest(whole).userPrompt).scope,undefined);
  assert.notEqual(await inputDigest(whole),await inputDigest(input));
  assert.equal(await inputDigest(whole),await inputDigest({...whole,excerpt:false}));
  assert.throws(()=>reviewInput({...whole,excerpt:"yes"}));
  await assert.rejects(serializeReview(whole,reading,{provider:"recorded",model:"ferry"}));
});

const priorityClaim = "Ours is the first published account of the loose board.";
const bridgeObservation = "At Monday's inspection of the Mill Street footbridge, a worker lifted a loose board with two fingers.";
const bridgeHours = "The bridge will close on Tuesday from 7 a.m. until noon.";
const bridgeDraft = bridgeObservation + " " + priorityClaim + "\n\n" + bridgeHours;
function bridgeReview(text, facts, options = {}) {
  const input = {draft:text, genre:"Report", source:guide.input.source, ...options};
  const quote = text.split("\n")[0];
  return readArticle(input, async () => JSON.stringify({
    genre:input.genre, profile:ids.map(id => ({id, rating:"Mixed", paragraph:1, quote, reason:"These words introduce the story."})),
    findings:[], facts
  }));
}

const ticketHabit = "routinely turn their tickets face down";
const ticketCaption = "Lead photo caption: On opening day, visitors " + ticketHabit + ". Photo by the gate clerk.";
const gateLog = {name:"Opening-day log", text:"One visitor turned a ticket face down at noon."};

test("a labeled caption gets its own frequency question after six other facts or a failed fact check", async () => {
  const others = Array.from({length:6}, (_, i) => "Gate " + (i+1) + " opened at noon.");
  const draft = [...others, ticketCaption].join("\n\n");
  const facts = others.map((quote,i) => ({kind:"unconfirmed",paragraph:i+1,quote,reason:"Check the opening log."}));
  for (const [source, suggestions] of [[gateLog, facts], [null, facts], [gateLog, null]]) {
    const review = await bridgeReview(draft, suggestions, {source});
    const matches = review.facts.filter(f => f.quote.includes(ticketHabit));
    assert.equal(matches.length, 1);
    const [claim] = matches;
    assert.equal(draft.slice(claim.start,claim.end),ticketHabit);
    assert.equal(claim.kind,"unconfirmed");
    assert.match(claim.reason,/what (reporting|evidence) supports .routinely turn/i);
    assert.match(claim.reason,/observations|interviews/);
    assert.equal(claim.evidence,undefined);
    assert.equal(review.profile.length, 5);
    assert.equal(review.facts.length, suggestions ? 7 : 1);
    if (!suggestions) assert.equal(review.factCheckIncomplete,true);
  }
});

test("a citation for a caption habit stays open for the editor to judge and keeps its exact evidence", async () => {
  const repeated = "On six visits the clerk saw visitors turn their tickets face down.";
  for (const text of [repeated, gateLog.text]) {
    const fact = {kind:"supported",paragraph:1,quote:ticketHabit,reason:"Compare the clerk's observation.",evidence:{paragraph:1,quote:text}};
    const review = await bridgeReview(ticketCaption,[fact],{source:{...gateLog,text}});
    assert.equal(review.facts.length,1);
    const [claim] = review.facts;
    assert.match(claim.reason,/what (reporting|evidence) supports/i);
    assert.equal(claim.evidence.quote,text);
    assert.equal(claim.sourceMatch,"pending");
    assert.equal(claim.proposal,undefined);
    setSourceMatch(claim,text === repeated ? "confirmed" : "uncertain");
    assert.equal(claim.kind,text === repeated ? "supported" : "unconfirmed");
  }
});

test("caption checks respect label boundaries, credit lines, and hypothetical or fictional actions", async () => {
  const text = "Image caption:\nVisitors " + ticketHabit + ".\nPhoto credit: Staff.";
  assert.equal((await bridgeReview(text,[])).facts[0]?.quote,ticketHabit);
  for (const text of ["Caption: A visitor turns a ticket face down.",
    "Caption: A visitor enters. Photo by someone who routinely covers the waterfront.",
    "Photo caption: If visitors routinely turn their tickets face down, the clerk may miss the mark.",
    "Photo caption: Do visitors routinely turn their tickets face down?",
    "Caption contest entries routinely turn up late.", "Photo credit: Someone who routinely works at the gate."]) {
    assert.deepEqual((await bridgeReview(text,[])).facts,[],text);
  }
  assert.deepEqual((await bridgeReview(ticketCaption,[],{genre:"Fiction or satire"})).facts,[]);
});

test("publication priority remains an exact reporting question when the model overlooks it", async () => {
  const observation = {kind:"unconfirmed", paragraph:1, quote:bridgeObservation, reason:"Ask the inspector what the reporter saw."};
  const hours = {kind:"supported", paragraph:2, quote:bridgeHours, reason:"The notice gives the hours.",
    evidence:{paragraph:1, quote:guide.input.source.text.split("\n")[0]}};
  for (const source of [guide.input.source, null]) {
    const reading = await bridgeReview(bridgeDraft, [observation,hours], {source});
    const priority = reading.facts.find(f => f.quote === priorityClaim);
    assert.ok(priority);
    assert.equal(bridgeDraft.slice(priority.start, priority.end), priorityClaim);
    assert.match(priority.reason, /earlier coverage/i);
    assert.match(priority.reason, /time|date/i);
    assert.equal(priority.evidence, undefined);
    assert.ok(reading.facts.some(f => f.quote === bridgeObservation));
    assert.ok(reading.facts.some(f => f.quote === bridgeHours));
  }
});

test("only evidence about publication order can be offered for a priority claim", async () => {
  const fact = {kind:"supported", paragraph:1, quote:priorityClaim, reason:"The cited entry concerns reporting order.",
    evidence:{paragraph:1, quote:guide.input.source.text.split("\n")[0]}};
  const unrelated = await bridgeReview(bridgeDraft, [fact]);
  const unresolved = unrelated.facts.filter(f => f.quote === priorityClaim);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].kind, "unconfirmed");
  assert.equal(unresolved[0].evidence, undefined);
  const text = "The archive compared both outlets: the Gazette published its account on Monday, a day before the Ledger.";
  const cited = {...fact, evidence:{paragraph:1, quote:text}};
  const withArchive = await bridgeReview(bridgeDraft, [cited], {source:{name:"Archive comparison", text}});
  assert.equal(withArchive.facts[0].kind, "source-match");
  assert.equal(withArchive.facts[0].evidence.quote, text);
  assert.equal(withArchive.facts[0].sourceMatch, "pending");
});

test("finds publication claims beyond the lead without treating ordinary firsts or fictional premises as scoops", async () => {
  const news = "We were the first to report the rent increase.";
  const draft = ["One tenant spoke.","Two leases expired.","The first tenant declined to comment.",news].join("\n\n");
  const reading = await bridgeReview(draft, []);
  assert.deepEqual(reading.facts.map(f=>f.quote), [news]);
  for (const text of ["She first published a poem in 1998.", "This is the first edition of our newsletter.", "We hope to be the first to report it.", "Were we the first to publish?", "The first train arrived at six."]) {
    assert.equal((await bridgeReview(text, [])).facts.length, 0, text);
  }
  const joke = "The footbridge was the first to publish its memoirs under a bridge.";
  assert.equal((await bridgeReview(joke, [], {genre:"Fiction or satire"})).facts.length, 0);
});

test("authorship labels in the assignment cannot change the judge's input or remove meaningful prose", () => {
  const body = "The reporter asked whether the statement was AI-written.";
  const brief = "For readers of a neighborhood paper.";
  const request = assignment => articleRequest({draft:body, genre:"Report", source:null, assignment});
  for (const label of ["Human-written", "AI-written", "Staff-written", "AI-assisted"]) {
    assert.deepEqual(request(brief + "\n" + label), request(brief));
    assert.deepEqual(request("Authorship: " + label + "."), request(undefined));
  }
  assert.ok(request(brief).userPrompt.includes(body));
  assert.ok(request("Explain how AI-written notices affect readers.").userPrompt.includes("AI-written notices"));
});

test("a reader-context finding and source evidence can address the same words independently", async () => {
  const cases = JSON.parse(readFileSync(new URL("./reader-context-cases.json", import.meta.url), "utf8"));
  const {input} = cases.find(item => item.id === "forwarded-email");
  const quote = "the second window";
  const reason = "A forwarded reader needs the hours meant by this phrase.";
  const citation = {paragraph:1, quote};
  const reading = await readArticle(input, async () => JSON.stringify({
    genre:"Other",
    profile:ids.map(id => ({id, rating:"Mixed", ...citation, reason, nextStep:"Give the filing hours."})),
    structure:null,
    findings:[{...citation, reason, action:"introduce-reference"}],
    facts:[{...citation, kind:"supported", reason:"The notebook lists two filing windows.",
      evidence:{paragraph:1, quote:"10–11 a.m. and 2–3 p.m."}}]
  }));
  const note = reading.findings.find(item => item.kind === "editorial");
  assert.ok(note, "a source match must not absorb an editorial context finding");
  assert.equal(note.category, "reader-context");
  assert.equal(input.draft.slice(note.start, note.end), quote);
  assert.equal(reading.facts.length, 1);
  assert.equal(reading.facts[0].sourceMatch, "pending");
  const exported = await serializeReview({...input, draftId:"desk"}, reading, {provider:"test",model:"fixture"});
  assert.equal(exported.findings[0].category, "reader-context");
  assert.equal(exported.findings[0].reason, reason);
  assert.equal(exported.factCheck.claims[0].quote, quote);
});

test("a labeled single FAQ retains its question and local evidence, while a feature keeps its reading order", () => {
  const cases = JSON.parse(readFileSync(new URL("./reader-context-cases.json", import.meta.url)));
  const submitted = id => JSON.parse(articleRequest(cases.find(row => row.id === id).input).userPrompt);
  const faq = submitted("definition-by-examples").draft;
  assert.equal(faq.answers.length, 1);
  assert.equal(faq.answers[0].question.text, "What do you mean by quality?");
  assert.equal(faq.answers[0].visibleToThisReader[0].paragraph, 2);
  assert.ok(faq.answers[0].visibleToThisReader[0].text.startsWith("A good service story"));
  const feature = submitted("continuous-profile");
  assert.ok(Array.isArray(feature.draft));
  assert.equal(feature.draft.length, 2);
  const standalone = submitted("specific-answer").draft;
  assert.equal(standalone.answers[0].visibleToThisReader[0].text, "The last Friday ferry leaves East Pier at 9:40 p.m.");
});

test("service-guide questions keep the earlier steps in view while a linked FAQ isolates each answer", () => {
  const cases = JSON.parse(readFileSync(new URL("./reader-context-cases.json", import.meta.url)));
  for (const {input} of cases.filter(row => row.id.startsWith("ordered-guide-"))) {
    const ordered = JSON.parse(articleRequest(input).userPrompt).draft;
    assert.deepEqual(ordered.map(row => row.text), input.draft.split(/\n+/u));
    assert.ok(ordered[1].text.includes("That stamped slip is your bench ticket."));
    assert.ok(ordered[3].text.includes("your bench ticket"));
    const unspecified = JSON.parse(articleRequest({...input,assignment:undefined}).userPrompt).draft;
    assert.match(unspecified.form, /did not specify an entry point/);
    const passages = unspecified.answers.flatMap(answer => [answer.question, ...answer.visibleToThisReader]);
    assert.deepEqual(passages, ordered);
    const faq = JSON.parse(articleRequest({...input,assignment:"Public FAQ with an independently linked answer for each question."}).userPrompt).draft;
    assert.equal(faq.answers.length, 2);
    assert.deepEqual(faq.answers[1].visibleToThisReader.map(row => row.paragraph), [4]);
  }
});

test("a reporting request follows the precise guide passage that needs it", async () => {
  const cases = JSON.parse(readFileSync(new URL("./reader-context-cases.json", import.meta.url)));
  const {input} = cases.find(row => row.id === "ordered-guide-missing-choice");
  const passage = {paragraph:4, quote:"use the measurements below to choose the low or high bench"};
  const reason = "Visitors have to choose a bench before the fitting, but the guide gives them no measurements.";
  const direction = "Give the measurements visitors need to choose the low or high bench.";
  const base = {genre:input.genre, facts:[], profile:axes.map(({id}) => ({id,rating:"Mixed",...passage,reason})),
    findings:[{...passage,reason,action:"describe-action"}]};
  const inspect = async edit => {
    const reading = await readArticle(input, () => JSON.stringify({...base,plan:[edit]}));
    return reading.findings.find(note => note.kind === "editorial" && note.quote === passage.quote);
  };
  const matched = await inspect({...passage,kind:"report",direction});
  assert.equal(matched.revision,direction);
  assert.equal(input.draft.slice(matched.start,matched.end),passage.quote);
  const neighboring = await inspect({paragraph:2,quote:"Take a blue slip",kind:"report",direction:"Verify where visitors can pick up the slip."});
  assert.doesNotMatch(neighboring.revision,/pick up the slip/);
});

test("five editorial levels preserve distinct passage decisions", async () => {
  const sample = reply();
  const labels = ["Limited", "Developing", "Mixed", "Strong", "Standout"];
  sample.profile.forEach((row, i) => {
    row.rating = labels[i];
    row.nextStep = "Keep the detail about the mail on the second boat.";
  });
  const reading = await readArticle({draft, source}, request => {
    for (const label of labels) assert.ok(request.systemPrompt.includes(label));
    return JSON.stringify(sample);
  });
  assert.deepEqual(reading.profile.map(row => row.rating), labels);
  assert.deepEqual(reading.profile.map(row => row.nextStep), sample.profile.map(row => row.nextStep));
  reading.profile[0].kept = true;
  assert.deepEqual(editorialRecord(reading).keptWording, [{dimension:"Reader value",paragraph:2,reviewedQuote:"carried the mail"}]);
});

test("a written rating can repeat its matching position but cannot contradict it", async () => {
  const sample = reply();
  const read = () => readArticle({draft, source}, () => JSON.stringify(sample));
  sample.profile[0].rating = "5 of 5, Standout";
  sample.profile[1].rating = "Developing (2/5)";
  assert.deepEqual((await read()).profile.slice(0, 2).map(row => row.rating), ["Standout", "Developing"]);
  sample.profile[1].rating = "Strong (2/5)";
  await assert.rejects(read());
  sample.profile[1].rating = "Not applicable (1/5)";
  await assert.rejects(read());
});

test("the five keyed model ratings are read in rubric order and a conflicting or absent axis fails", async () => {
  const original = reply();
  const indexed = Object.fromEntries(original.profile.toReversed().map(row=>[row.id,row]));
  const read = profile => readArticle({draft,source},()=>JSON.stringify({...original,profile}));
  assert.deepEqual((await read(indexed)).profile.map(row=>row.id),ids);
  await assert.rejects(read({...indexed,clarity:{...indexed.clarity,id:"engagement"}}));
  const {clarity, ...incomplete} = indexed;
  await assert.rejects(read(incomplete));
  await assert.rejects(read({...indexed,bonus:clarity}));
});

test("an omitted lead comparison remains a question for the reporter, without a verdict or duplicated claim", async () => {
  const lead = "The second bus carried twice as many riders.";
  const draft = lead + "\n\nMonitors counted 40 boardings, including transfers.";
  const raw = reply();
  raw.profile = ids.map(id=>({id,rating:"Strong",paragraph:2,quote:"40 boardings",reason:"The unit is named."}));
  raw.facts = [{kind:"supported",paragraph:2,quote:"40 boardings",reason:"The record names boardings.",evidence:{paragraph:1,quote:"40 boardings"}}];
  const input = {draft,source:{name:"Bus log",text:"40 boardings"},genre:"Report"};
  const read = (genre, facts) => readArticle({...input,genre},()=>JSON.stringify({...raw,facts}));
  const checked = await read("Report",raw.facts);
  assert.equal(checked.facts[0].quote, lead);
  assert.equal(checked.facts[0].kind,"fact-to-check");
  assert.equal(checked.facts[0].evidence,undefined);
  assert.equal(checked.facts[1].kind,"source-match");
  const reported = {paragraph:1,quote:"twice as many riders",kind:"unconfirmed",reason:"Transfers may repeat."};
  assert.equal((await read("Report",[reported,...raw.facts])).facts.length,2);
  assert.equal((await read("Fiction or satire",[])).facts.length,0);
  assert.equal((await readArticle({...input,draft:"Could it carry twice as many riders?\n\n40 boardings"},()=>JSON.stringify({...raw,facts:[]}))).facts.length,0);
});

test("provider label casing leaves exact ratings and evidence intact, without accepting invented scores", async () => {
  const raw = reply();
  ["strong","MIXED","limited","not applicable"," insufficient evidence "].forEach((rating,i)=>{raw.profile[i].rating=rating;});
  const run = () => readArticle({draft,source}, () => JSON.stringify(raw));
  assert.deepEqual((await run()).profile.map(p=>p.rating),["Strong","Mixed","Limited","Not applicable","Insufficient evidence"]);
  raw.profile[0].rating = 83;
  await assert.rejects(run);
  raw.profile[0].rating = "almost strong";
  await assert.rejects(run);
  raw.profile[0].rating = "strong";
  raw.profile[0].quote = "words absent from the draft";
  await assert.rejects(run);
});

test("whole-story evidence uses two distinct exact paragraphs and respects the selected genre", async () => {
  const story = "A bell rings.\n\nThe crowd waits.\n\nA second bell releases them.";
  const raw = reply();
  raw.profile.forEach(r => Object.assign(r, {paragraph:2,quote:"crowd waits"}));
  raw.facts = [];
  const passages = [{paragraph:1,quote:"A bell rings."},{paragraph:3,quote:"A second bell releases them."}];
  async function read(pair) {
    return readArticle({draft:story, genre:"Feature or review"}, request => {
      const payload = JSON.parse(request.userPrompt);
      assert.deepEqual(payload.draft.map(p=>p.text), story.split("\n\n"));
      assert.equal(payload.genre, "Feature or review");
      return JSON.stringify({...raw,structure:{passages:pair, reason:"The ending explains why the first bell drew a crowd."}});
    });
  }
  const result = await read(passages);
  assert.equal(result.genre, "Feature or review");
  assert.deepEqual(result.structure.passages.map(p=>story.slice(p.start,p.end)), passages.map(p=>p.quote));
  for (const invalid of [[passages[0],passages[0]], [passages[0],{paragraph:3,quote:"invented"}], null]) {
    const result = await read(invalid);
    assert.equal(result.structure, null);
    assert.equal(result.profile.length, 5);
  }
});

test("each recorded service-notice response keeps advice distinct and gives the hours and route their own evidence", async () => {
  for (const facts of guideFacts) {
    const reading = await readArticle(guide.input, async () => JSON.stringify({...guide.reply, facts}));
    const hours = reading.facts.find(note => note.quote.includes("7 a.m."));
    const route = reading.facts.find(note => note.quote.includes("Dock Street"));
    const advice = reading.facts.find(note => note.quote.startsWith("Leave"));
    assert.notEqual(hours, route, "the reporter can make a separate source decision for each");
    assert.equal(hours.evidence.quote, "The Mill Street footbridge will close on Tuesday from 7 a.m. until noon.");
    assert.equal(route.evidence.quote, "The signed route along Dock Street is step-free.");
    assert.equal(advice.kind, "advice");
    assert.equal(advice.evidence.quote, "Allow ten extra minutes on foot.");
    assert.equal(advice.proposal, undefined);
    assert.throws(() => setSourceMatch(advice, "confirmed"));
    setSourceMatch(hours, "confirmed");
    assert.equal(route.sourceMatch, "pending");
    setSourceMatch(route, "uncertain");
    assert.equal(hours.kind, "supported");
    assert.equal(route.kind, "unconfirmed");
    advice.decision = "kept";
    assert.equal(editorialRecord(reading).findings.find(n => n.original === advice.quote).kind, "advice");
    assert.deepEqual(reading.profile.map(r=>r.rating), guide.reply.profile.map(r=>r.rating));
    assert.ok(reading.facts.every(n => guide.input.draft.slice(n.start,n.end) === n.quote));
  }
});

test("a compound verdict cannot certify a missing or ambiguous route, or transfer its polarity to the hours", async () => {
  const input = { ...guide.input, draft: guide.input.draft.replaceAll("Dock Street", "Harbor Road") };
  const convert = value => JSON.parse(JSON.stringify(value).replaceAll("Dock Street","Harbor Road"));
  const combined = {...convert(guideFacts[0][0]), kind:"contradicted"};
  const closure = input.source.text.split("\n\n")[0];
  for (const other of ["Use another crossing.", "Use the signed route along Harbor Road.\n\nAvoid the signed route along Harbor Road."]) {
    const source = {name:"Amended notice",text:closure+"\n\n"+other};
    const reading = await readArticle({...input,source}, async () => JSON.stringify({...convert(guide.reply),facts:[combined]}));
    const [time, route] = reading.facts;
    assert.equal(time.evidence.quote,closure);
    assert.equal(time.proposal,undefined);
    setSourceMatch(time,"confirmed");
    assert.equal(time.kind,"supported");
    assert.equal(route.kind,"fact-to-check");
    assert.equal(route.evidence,undefined);
    assert.throws(()=>setSourceMatch(route,"confirmed"));
  }
});

test("a quantified travel duration and a scheduled time use different evidence", async () => {
  for (const [draftText,sourceText,kind] of [
    ["Leave 15 minutes earlier.", "Allow 15 extra minutes for the walk.", "advice"],
    ["Leave 15 minutes earlier.", "The doors open at 8 a.m.", "unconfirmed"],
    ["Buses leave ten minutes earlier on Fridays.", "The Friday departure moves ten minutes earlier.", "source-match"],
    ["The last bus leaves at ten.", "Allow ten extra minutes for the walk.", "unconfirmed"],
    ["The doors close at six.", "The doors close for ten minutes during cleaning.", "unconfirmed"],
  ]) {
    const input = {draft:draftText,source:{name:"Service bulletin",text:sourceText}};
    const item = {kind:"supported",paragraph:1,quote:draftText,reason:"Compare the notice.",evidence:{paragraph:1,quote:sourceText}};
    const profile = guide.reply.profile.map(row=>({...row,quote:draftText}));
    const result = await readArticle(input,async()=>JSON.stringify({...guide.reply,profile,findings:[],facts:[item]}));
    assert.equal(result.facts[0].kind,kind,draftText);
  }
});

test("a grouped recommendation gets its own comparison when the location and citation change", async () => {
  const input = {draft:"Between 8 a.m. and noon, use the North Way entrance. Leave 15 minutes earlier.",
    source:{name:"Entrance notice",text:"The North Way entrance faces the park.\nAllow 15 extra minutes for the trip.\nGates open from 8 a.m. until noon."}};
  const item = {kind:"supported",paragraph:1,quote:input.draft,reason:"One combined proposal.",
    evidence:{paragraph:1,quote:"The North Way entrance faces the park."}};
  const profile = guide.reply.profile.map(row=>({...row,quote:input.draft}));
  const result = await readArticle(input,async()=>JSON.stringify({...guide.reply,profile,findings:[],facts:[item]}));
  assert.deepEqual(result.facts.map(n=>[n.kind,n.evidence.paragraph]),[["source-match",3],["source-match",1],["advice",2]]);
  setSourceMatch(result.facts[1],"contradicted");
  assert.equal(result.facts[0].sourceMatch,"pending");
  assert.equal(result.facts[1].kind,"contradicted");
  assert.equal(editorialRecord(result).findings[1].independentClaim,true);
});

test("the captured walking guide keeps each rating and lists both mislabeled claims for checking", async () => {
  let calls = 0;
  const reading = await readArticle(guide.input, async () => {
    calls++;
    return JSON.stringify(guide.reply);
  });
  assert.equal(calls, 1);
  assert.deepEqual(reading.profile.map(r => r.id), ids);
  for (const [i, row] of reading.profile.entries()) {
    assert.equal(row.rating, guide.reply.profile[i].rating);
    assert.equal(row.reason, guide.reply.profile[i].reason);
    assert.equal(guide.input.draft.slice(row.start, row.end), guide.reply.profile[i].quote);
  }
  assert.equal(reading.factCheckIncomplete, true);
  assert.deepEqual(reading.facts.map(f => f.quote), guide.reply.facts.map(f => f.quote));
  for (const note of reading.facts) {
    assert.equal(note.kind, "fact-to-check");
    assert.equal(note.decision, "open");
    assert.equal(note.proposal, undefined);
    assert.equal(note.evidence, undefined);
    assert.ok(!guide.reply.facts.some(f => f.reason === note.reason));
  }
  assert.equal(reading.profile[0].relatedFact, reading.facts[1]);
  assert.equal(editorialRecord(reading).factCheckIncomplete, true);
});

test("missing, unusable and empty fact lists stay distinguishable with or without a reporting record", async () => {
  for (const record of [guide.input.source, null]) {
    for (const facts of [undefined, null, "unavailable", [null], [{ paragraph: 1, quote: "invented" }], []]) {
      const result = { ...guide.reply, facts };
      const reading = await readArticle({ ...guide.input, source: record }, async () => JSON.stringify(result));
      assert.equal(reading.profile.length, 5);
      assert.deepEqual(reading.facts, []);
      assert.equal(reading.factCheckIncomplete, !(Array.isArray(facts) && facts.length === 0));
    }
  }
});

test("valid source matches survive alongside an open claim and an unlocatable suggestion", async () => {
  const result = reply();
  const open = { paragraph: 2, quote: "carried the mail", kind: "supported", reason: "", evidence: { paragraph: 1, quote: "21 crossings" } };
  result.facts.push(open, { ...open, quote: "never in this article" });
  result.findings = [{ paragraph: 1, quote: "imaginary", action: "trim", reason: "unusable" }];
  const reading = await readArticle({ draft, source }, async () => JSON.stringify(result));
  assert.equal(reading.factCheckIncomplete, true);
  assert.deepEqual(reading.facts.map(f => f.kind), ["source-match", "fact-to-check"]);
  assert.equal(reading.facts[0].proposal.kind, "contradicted");
  assert.equal(reading.facts[1].proposal, undefined);
  assert.equal(reading.profile.length, 5);
});

test("a fact returned outside the list can identify a passage but cannot supply a verdict", async () => {
  const result = reply();
  result.facts = result.facts[0];
  delete result.findings;
  const reading = await readArticle({ draft, source }, async () => JSON.stringify(result));
  assert.equal(reading.factCheckIncomplete, true);
  assert.deepEqual(reading.facts.map(f => [f.kind, f.quote]), [["fact-to-check", "24 crossings"]]);
  assert.equal(reading.facts[0].proposal, undefined);
});

test("a single contextual call generates five exact word ratings and independent sourced findings", async () => {
  let calls = 0;
  const article = await readArticle({draft, source}, async request => {
    calls++;
    assert.ok(request.userPrompt.includes(source.text));
    return JSON.stringify(reply());
  });
  assert.equal(calls, 1);
  assert.deepEqual(article.profile.map(r=>r.id), ids);
  for (const row of article.profile) assert.equal(draft.slice(row.start,row.end),row.quote);
  assert.deepEqual(axes.map(a=>a.id), ids);
  assert.equal(article.facts[0].kind,"source-match");
  assert.equal(article.facts[0].evidence.quote,"21 crossings");
  assert.equal(article.facts[0].proposal.kind,"contradicted");
  assert.ok(!("score" in article));
});

test("a rating with invented, missing, duplicated or ambiguous evidence never becomes a displayed grade", async () => {
  for (const change of [r=>r.profile.pop(),r=>{r.profile[0].id="clarity";},r=>{r.profile[1].quote="invented";},r=>{r.profile[1].rating=99;},r=>{r.profile[1].quote="boat";}]) {
    const result=reply(); change(result);
    await assert.rejects(readArticle({draft:draft+" Another boat waited.",source}, async ()=>JSON.stringify(result)));
  }
});

test("a single exact citation in a list is usable while competing citations stay open", async () => {
  for (const total of [1,2]) {
    const result = reply();
    result.facts[0].evidence = Array.from({length:total},()=>({paragraph:1,quote:"21 crossings"}));
    const article = await readArticle({draft,source},async()=>JSON.stringify(result));
    assert.equal(article.facts[0].kind,total === 1 ? "source-match" : "unconfirmed");
  }
});

test("pasting an unsourced article leaves factual questions open and a genre exception unscored", async () => {
  const result=reply(); result.profile[4].rating="Not applicable";
  const article=await readArticle({draft,genre:"Service notice"},async ()=>JSON.stringify(result));
  assert.equal(article.profile[4].rating,"Not applicable");
  assert.equal(article.facts[0].kind,"fact-to-check");
  assert.equal(article.facts[0].evidence,undefined);
  assert.ok(!article.sourceName);
});

test("public admission reserves one shared daily slot before a paid call, even across simultaneous visits", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../hosting/quota.sql", import.meta.url),"utf8"));
  const binding={prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args);}};}};}};
  const results=await Promise.all(Array.from({length:9},()=>reserveDailyReview(binding,"2026-12-01",3)));
  assert.equal(results.filter(Boolean).length,3);
  assert.equal(await reserveDailyReview(binding,"2026-12-02",3),true);
  assert.equal(await reserveDailyReview(binding,"2026-12-01",1,"partners"),true);
  assert.equal(await reserveDailyReview(binding,"2026-12-01",1,"partners"),false);
  assert.equal(db.prepare("SELECT used FROM review_quota WHERE scope = 'public' AND day = '2026-12-01'").get().used,3);
  db.close();
});

test("a visitor sees the available public allowance without reserving a review", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../hosting/quota.sql", import.meta.url),"utf8"));
  try {
    const binding = { prepare: sql => ({ bind: (...args) => ({ first: async () => db.prepare(sql).get(...args) }) }) };
    const env = { STORY_REVIEW_REVIEW_KEY:"fixture", TURNSTILE_SECRET_KEY:"fixture", STORY_REVIEW_SITE_KEY:"fixture",
      STORY_REVIEW_DAILY_LIMIT:"3", STORY_REVIEW_USAGE_SCOPE:"public", STORY_REVIEW_REVIEW_DB:binding };
    const get = () => onRequest({request:new Request("https://example.org/api/review"), env});
    const day = new Date().toISOString().slice(0,10);
    const nextDay = new Date(Date.parse(day + "T00:00:00Z") + 86400000).toISOString();
    await reserveDailyReview(binding,day,3,"partners");
    await reserveDailyReview(binding,"2000-01-01",3);
    for (const remaining of [3,2,1,0]) {
      const response = await get();
      assert.equal(response.headers.get("Cache-Control"),"no-store");
      const config = await response.json();
      assert.equal(config.installation,"public");
      assert.deepEqual(config.allowance,{limit:3,remaining,resetsAt:nextDay});
      assert.deepEqual((await (await get()).json()).allowance,config.allowance);
      assert.equal(await reserveDailyReview(binding,day,3),remaining > 0);
    }
  } finally { db.close(); }
});

test("an editor can review a comparison assignment on the ordinary hosted route", async () => {
  const assignment = "Explain what the gate counted for a library reader.";
  const request = new Request("https://example.org/api/review", {method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({draft,assignment})});
  let submitted;
  const result = await sponsoredReview(request, {provider:"ollama",model:"local-test",
    reserve:async () => true, generate:async job => { submitted = JSON.parse(job.userPrompt); return "saved review"; }});
  assert.equal(result.status,200);
  assert.equal(submitted.assignment,assignment);
});

test("sponsored transport selects its own model and sends only a server key upstream", async () => {
  let calls=0;
  const options={provider:"openai",model:"gpt-6.2-sol",key:"fixture-server-only", reserve:async()=>true,
    fetcher:async (url,options)=>{calls++; const body=JSON.parse(options.body);
      assert.equal(body.model,"gpt-6.2-sol"); assert.equal(new Headers(options.headers).get("authorization"),"Bearer fixture-server-only");
      return Response.json({choices:[{message:{content:JSON.stringify(reply())}}]});}};
  const request=()=>new Request("https://example.org/api/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({draft})});
  const response=await sponsoredReview(request(),options);
  assert.equal(response.status,200); assert.equal(calls,1);
  assert.ok(!(await response.text()).includes("fixture-server-only"));
  const exhausted = await sponsoredReview(request(),{...options,reserve:async()=>false});
  assert.equal(exhausted.status,429);
  assert.equal((await exhausted.json()).code,"daily_allowance_exhausted");
  const busy = await sponsoredReview(request(),{...options,fetcher:async()=>new Response(null,{status:429})});
  assert.equal(busy.status,429);
  assert.equal((await busy.json()).code,"reviewer_busy");
  assert.equal((await sponsoredReview(request(),{...options,key:""})).status,503);
  assert.equal(calls,1);
});

test("the current Ragbot cloud catalog and visible-text extraction agree across all three providers", async () => {
  assert.deepEqual(Object.keys(modelCatalog),["openai","anthropic","google"]);
  assert.deepEqual(modelCatalog.openai.models.map(x=>x.id),["gpt-6.2-astra","gpt-6.2-sol","gpt-6.1-terra","gpt-6-luna"]);
  assert.deepEqual(modelCatalog.anthropic.models.map(x=>x.id),["claude-fable-5-2","claude-opus-5-5","claude-sonnet-5-5","claude-haiku-5-5"]);
  assert.deepEqual(modelCatalog.google.models.map(x=>x.id),["gemini-4-carbon","gemini-4-neon","gemini-4-hydrogen","gemini-3.5-flash-lite"]);
  for(const [provider, entry] of Object.entries(modelCatalog)) {
    const data={openai:{choices:[{message:{content:"visible"}}]},anthropic:{content:[{type:"thinking",thinking:"internal"},{type:"text",text:"visible"}]},google:{candidates:[{content:{parts:[{thought:true,text:"internal"},{text:"visible"}]}}]}}[provider];
    for(const model of entry.models){
      const text=await callModel({provider,model:model.id,apiKey:"test",systemPrompt:"Read",userPrompt:"Sample",maxTokens:6000,fetcher:async(url,init)=>{
        const body=JSON.parse(init.body); assert.ok(!("temperature" in (body.generationConfig||body)));
        assert.ok(!url.includes("test")); return Response.json(data);
      }});
      assert.equal(text,"visible");
    }
  }
});

test("a craft note retains the author's original words in a sourced editorial record", async () => {
  const modelReply = reply();
  modelReply.findings.push({paragraph:2, quote:"The second boat", reason:"Identify which boat carried the mail.", action:"identify-actor"});
  const reading = await readArticle({draft,source},async()=>JSON.stringify(modelReply));
  const note = editorialRecord(reading).findings.find(note=>note.original === "The second boat");
  assert.equal(note?.kind,"editorial");
  assert.equal(note.decision,"open");
});

test("the public endpoint exposes its provider, closes when its budget is missing, and checks the browser before reserving", async () => {
  const env = {
    STORY_REVIEW_REVIEW_KEY:"fixture-host-credential", STORY_REVIEW_DAILY_LIMIT:"3",
    STORY_REVIEW_SITE_KEY:"test-public", TURNSTILE_SECRET_KEY:"fixture-browser-verification",
    STORY_REVIEW_REVIEW_DB:{prepare(){throw new Error("A browser check must come before spending a slot.");}},
  };
  const url = "https://example.org/api/review";
  const get = () => new Request(url);
  const config = await onRequest({request:get(),env});
  assert.equal(config.status,200);
  const metadata = await config.json();
  assert.equal(metadata.provider,"OpenAI");
  assert.equal(metadata.siteKey,"test-public");
  assert.equal(metadata.maxCharacters,48000);
  assert.equal(metadata.allowance.limit,3);
  assert.equal(metadata.allowance.remaining,null);
  assert.equal((await onRequest({request:get(),env:{...env,STORY_REVIEW_DAILY_LIMIT:""}})).status,503);
  const request = new Request(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({draft})});
  assert.equal((await onRequest({request,env})).status,403);
});

test("the Google Docs sidebar offers only the same models and defaults as the web app", () => {
  const script = readFileSync(new URL("../integrations/google-docs/Code.gs", import.meta.url),"utf8");
  const docs = JSON.parse(runInNewContext(script + "\nJSON.stringify(getProviderModels())"));
  for (const [provider, entry] of Object.entries(modelCatalog)) {
    assert.deepEqual(docs[provider], {defaultModel:entry.defaultModel, models:entry.models.map(m => m.id)});
  }
});

test("a private cap requires persistent accounting and an explicit scope; uncapped accounting is available", () => {
  assert.equal(privateUsagePolicy({}),null);
  for (const env of [{STORY_REVIEW_DAILY_LIMIT:"2"}, {STORY_REVIEW_USAGE_SCOPE:"staff"},
    {STORY_REVIEW_USAGE_DATABASE_URL:"db"}, {STORY_REVIEW_USAGE_DATABASE_URL:"db",STORY_REVIEW_USAGE_SCOPE:"staff",STORY_REVIEW_DAILY_LIMIT:"0"}]) {
    assert.throws(()=>privateUsagePolicy(env));
  }
  const env={STORY_REVIEW_USAGE_DATABASE_URL:"db",STORY_REVIEW_USAGE_SCOPE:"staff"};
  assert.deepEqual(privateUsagePolicy(env),{url:"db",scope:"staff",limit:null});
  assert.equal(privateUsagePolicy({...env,STORY_REVIEW_DAILY_LIMIT:"5"}).limit,5);
  const ledger = new DatabaseSync(":memory:");
  ledger.exec(readFileSync(new URL("../hosting/quota.sql",import.meta.url),"utf8"));
  const record = ledger.prepare(quotaStatement("sqlite"));
  for (let i=0; i<4; i++) assert.ok(record.get("staff","2026-12-01",null));
  assert.equal(ledger.prepare("SELECT used FROM review_quota").get().used,4);
  ledger.close();
});

test("the lead quotes the draft when the reader takeaway rests on a material factual question", async () => {
  const result = reply();
  Object.assign(result.profile[0], {paragraph:1, quote:"On Monday the ferry logged 24 crossings.", reason:"Readers learn the exact number."});
  const reading = await readArticle({draft,source},async()=>JSON.stringify(result));
  assert.ok(reading.takeaway.includes("On Monday the ferry logged 24 crossings."));
  assert.ok(!reading.takeaway.includes("exact number"));
  assert.equal(reading.profile[0].relatedFact,reading.facts[0]);
  assert.equal(reading.profile[1].relatedFact,undefined);
});

test("a weakly sourced lead still reaches the first edit when the model only praises a detail", async()=>{
  const {libraryStory}=await import("../library-reading.mjs");
  const reply=structuredClone(libraryStory.reply);
  reply.plan=[{kind:"keep",paragraph:9,quote:reply.profile[4].quote,direction:"Keep the closing scene."}];
  reply.facts=reply.facts.filter(f=>f.kind==="supported");
  const reading=await readArticle(libraryStory.input,async()=>JSON.stringify(reply));
  assert.equal(reading.plan[0].kind,"report");
  assert.match(reading.plan[0].quote,/twice as many people/);
  assert.equal(reading.plan[1].kind,"keep");
  assert.equal(reading.average,null);
});

test("a scope follows an interactive reference without attaching to an unrelated claim or an ordinary event", async () => {
  const {passageScope} = await import("../article-coverage.mjs");
  const words = "The poll below shows support for evening buses. The hearing starts at noon.";
  assert.match(passageScope(words,undefined,"evening buses"),/Poll/);
  assert.equal(passageScope(words,undefined,"at noon"),undefined);
  assert.equal(passageScope("The game shows why the two teams draw a crowd."),undefined);
  assert.equal(passageScope("The survey shows a rise in average rents."),undefined);
});
