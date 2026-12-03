import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import { articleRequest, readArticle, ratingDecision } from "../../article-review.mjs";
import { serializeReview } from "../../review-contract.mjs";
import { libraryStory } from "../../library-reading.mjs";
import { reviewerIdentity, sponsoredReview } from "../sponsored-review.mjs";

const reviewer = {provider:"recorded",model:"library",settings:{mode:"example"}};

test("machine ranges preserve source whitespace, paragraph numbers and supplementary Unicode characters", async () => {
  const input = {...libraryStory.input, draftId:"precise", draft:"🌙 " + libraryStory.input.draft,
    source:{...libraryStory.input.source, text:" \r\n🌙 " + libraryStory.input.source.text + "  \r\n"}};
  const reply = structuredClone(libraryStory.reply);
  delete reply.profile[0].nextStep;
  const reading = await readArticle(input, () => JSON.stringify(reply));
  const result = await serializeReview(input, reading, reviewer);
  assert.equal(result.draftHash, createHash("sha256").update(input.draft,"utf8").digest("hex"));
  for (const row of result.profile) assert.equal(input.draft.slice(row.start,row.end),row.quote);
  for (const claim of result.factCheck.claims) {
    assert.equal(input.draft.slice(claim.start,claim.end),claim.quote);
    if (claim.evidence) assert.equal(input.source.text.slice(claim.evidence.start,claim.evidence.end),claim.evidence.quote);
  }
  assert.ok(result.factCheck.claims.some(c => c.evidence));
  assert.deepEqual(result.profile[0].recommendation,ratingDecision(reading.profile[0]));
  await assert.rejects(serializeReview({...input, draft:input.draft + "\nA new closing paragraph."},reading,reviewer), /different draft/);
  await assert.rejects(serializeReview({...input, assignment:"A different audience."},reading,reviewer), /different draft/);
  assert.equal(result.profile[0].nextStep,null);
  assert.equal(result.profile[0].recommendation.kind,"editor-question");
  const schema = JSON.parse(await readFile(new URL("../schema/review-result.json",import.meta.url)));
  const validate = new Ajv2020().compile(schema);
  assert.ok(validate(result),JSON.stringify(validate.errors));
  const wrong = structuredClone(result);
  wrong.profile[0].position = 1;
  assert.equal(validate(wrong),false);
});

test("a sponsored browser reading reports only the reviewer identity shared by the self-hosted API", async () => {
  const input = {draft:"Local visitors waited after six."};
  const settings = {provider:"ollama",model:"worked-example",revision:"immutable-example",
    label:"the local model",reserve:async()=>true, generate:async()=>"example response"};
  const request = new Request("http://localhost/api/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
  const response = await sponsoredReview(request,settings);
  assert.equal(response.status,200);
  const body = await response.json();
  assert.deepEqual(body,{text:"example response",reviewer:reviewerIdentity(settings)});
  assert.deepEqual(Object.keys(body.reviewer).sort(),["model","provider","settings"]);
});

test("independently readable FAQ entries retain original paragraph anchors, including with no assignment",async()=>{
  const cases=JSON.parse(await readFile(new URL("../../tests/reader-context-cases.json",import.meta.url),"utf8"));
  const faq=cases.find(c=>c.id==="separate-faq-answers").input;
  for (const input of [faq,{...faq,assignment:undefined}]) {
    const {draft}=JSON.parse(articleRequest(input).userPrompt);
    assert.equal(draft.answers.length,2);
    assert.equal(draft.answers[1].question.paragraph,3);
    assert.deepEqual(draft.answers[1].visibleToThisReader.map(p=>p.paragraph),[4]);
    assert.ok(!JSON.stringify(draft.answers[1]).includes("3 to 4"));
    assert.equal(JSON.parse(articleRequest(input).userPrompt).readingSequence,undefined);
  }
  const single=cases.find(c=>c.id==="explained-email").input;
  const continuous=JSON.parse(articleRequest(single).userPrompt);
  assert.ok(Array.isArray(continuous.draft));
  assert.match(continuous.readingSequence,/first use/);
  assert.equal(continuous.draft[0].paragraph,1);
});

test("a proposed replacement in a context note needs its quoted example in the draft or sources",async()=>{
  const quote="both periods";
  const proposed="Name the comparison periods (e.g., 'April and October').";
  const profile=libraryStory.reply.profile.map(row=>({...row,paragraph:1,quote,rating:"Mixed",reason:"Which two periods?",nextStep:proposed}));
  const reply=JSON.stringify({genre:"Report",profile,findings:[],facts:[],readerContext:{paragraph:1,quote,reason:"The second period needs a name.",repair:proposed}});
  for (const [source,expected] of [[null,"Name the comparison periods."],[{name:"Field notes",text:"April and October were compared."},proposed]]) {
    const reading=await readArticle({genre:"Report",draft:"We looked at both periods.",source},async()=>reply);
    assert.equal(reading.profile.find(row=>row.id==="clarity").nextStep,expected);
    assert.equal(reading.findings.find(row=>row.category==="reader-context").revision,expected);
  }
});

test("a lower Clarity rating on the same missing reference shows the anchored explanation and repair",async()=>{
  const quote="the second window";
  const input={draft:"File in the second window.",genre:"Other"};
  const reason="The receiving desk needs the filing hours.";
  const repair="Give the time in the same sentence.";
  const profile=libraryStory.reply.profile.map(row=>({...row,paragraph:1,quote,rating:"Mixed",reason:"A generic observation.",nextStep:"Look again."}));
  const reading=await readArticle(input,async()=>JSON.stringify({genre:"Other",profile,structure:null,findings:[],facts:[],
    readerContext:{paragraph:1,quote,reason,repair}}));
  const clarity=reading.profile.find(r=>r.id==="clarity");
  assert.equal(clarity.reason,reason);
  assert.equal(clarity.nextStep,repair);
  assert.equal(clarity.rating,"Mixed");
  assert.ok(reading.profile.filter(r=>r.id!=="clarity").every(r=>r.reason==="A generic observation."));
});
