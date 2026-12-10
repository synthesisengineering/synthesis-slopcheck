import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import {libraryTrial} from "../../library-reading.mjs";
import {articleInput, articleRequest, articleSize, readArticle} from "../../article-review.mjs";
import {reviewInput, inputDigest, serializeReview} from "../../review-contract.mjs";
import {portableDraft} from "../../comparison-core.mjs";
import {retainReporting} from "../source-retention.mjs";
import {sponsoredReview} from "../sponsored-review.mjs";

const {source, ...base} = libraryTrial.input;
const records = source.text.split("\n\n").map((text,index) => ({name:["Gate log","Board notice"][index],text}));
const article = {...base,draftId:"branch",sources:records};
const reply = structuredClone(libraryTrial.reply);
for (const fact of reply.facts) {
  if (fact.evidence) fact.evidence = {...fact.evidence,name:records[fact.evidence.paragraph-1].name,paragraph:1};
}
const reviewer = {provider:"fixture",model:"library"};

test("a linked reporting record binds its address to the reading and sends its actual words to the reviewer",async () => {
  const linked = {...source,url:"https://records.example.org/trial"};
  const raw = {...base,draftId:"linked",source:linked};
  const input = reviewInput(raw);
  assert.deepEqual(input.source,linked);
  const validate = new Ajv2020().compile(JSON.parse(await readFile(new URL("../schema/review-input.json",import.meta.url))));
  assert.ok(validate(raw),JSON.stringify(validate.errors));
  assert.equal(articleSize(input)-articleSize({...input,source}),linked.url.length);
  const request = articleRequest(input);
  assert.ok(request.userPrompt.includes("Money for a second staff member"));
  assert.ok(!request.userPrompt.includes(linked.url));
  assert.notEqual(await inputDigest(input),await inputDigest({...input,source:{...linked,url:linked.url+"-new"}}));
  const reading = await readArticle(input,()=>JSON.stringify(libraryTrial.reply));
  assert.equal(reading.sourceRecords[0].url,linked.url);
  assert.throws(()=>articleInput({...input,source:{...linked,text:""}}));
  assert.throws(()=>articleInput({...input,source:{...linked,text:linked.url}}),/words from the source/);
  assert.throws(()=>articleInput({...input,source:{...linked,url:"mailto:editor@example.org"}}));
});

test("different records can each supply their own paragraph one to the same full-article review",async () => {
  const input = reviewInput(article);
  const modelInput = JSON.parse(articleRequest(input).userPrompt);
  assert.deepEqual(modelInput.sources,records.map(({name,text})=>({name,paragraphs:[{paragraph:1,text}]})));
  assert.equal(articleSize(input),input.draft.length+records.reduce((n,r)=>n+r.name.length+r.text.length,0));
  const reading = await readArticle(input,() => JSON.stringify(reply));
  assert.equal(reading.paragraphCount,9);
  assert.equal(reading.profile.length,5);
  assert.deepEqual(reading.sourceRecords,records);
  const result = await serializeReview(input,reading,reviewer);
  const cited = result.factCheck.claims.flatMap(c=>c.evidence?[c.evidence]:[]);
  assert.deepEqual(cited.map(c=>c.name),["Gate log","Board notice","Board notice"]);
  const promise = result.factCheck.claims.find(c=>c.quote.includes("the board will decide"));
  assert.equal(promise.kind,"unconfirmed");
  assert.match(promise.evidence.quote,/the board will consider/);
  for (const c of cited) {
    const named = records.find(r=>r.name===c.name);
    assert.equal(c.paragraph,1);
    assert.equal(named.text.slice(c.start,c.end),c.quote);
  }
  assert.ok(result.factCheck.claims.some(c=>c.kind==="unconfirmed" && c.quote.includes("twice")));
  assert.deepEqual(portableDraft(input,result).input.sources,records);
  const transposed = structuredClone(result);
  transposed.factCheck.claims.find(c=>c.evidence).evidence.name = "Board notice";
  assert.throws(()=>portableDraft(input,transposed),/quotation/);
  const altered = {...input,sources:[records[0],{...records[1],text:"A new board notice."}]};
  assert.notEqual(await inputDigest(input),await inputDigest(altered));
  await assert.rejects(serializeReview(altered,reading,reviewer));
});

test("a missing or incorrect record identity cannot borrow a quote from another pasted source",async () => {
  for (const name of [undefined,"Wrong notebook","Board notice"]) {
    const invalidReply = structuredClone(reply);
    invalidReply.facts[1].evidence.name = name;
    const reading = await readArticle(article,()=>JSON.stringify(invalidReply));
    assert.equal(reading.facts.find(note=>note.quote===reply.facts[1].quote).kind,"unconfirmed");
    assert.equal(reading.facts.find(note=>note.quote===reply.facts[1].quote).evidence,undefined);
    assert.equal(reading.factCheckIncomplete,true);
    assert.equal(reading.profile.length,5);
  }
});

test("source validation, character accounting and public admission cover every named record",async () => {
  const validate = new Ajv2020().compile(JSON.parse(await readFile(new URL("../schema/review-input.json",import.meta.url))));
  assert.ok(validate(article),JSON.stringify(validate.errors));
  assert.ok(!validate({...article,source:records[0]}));
  assert.throws(()=>articleInput({...article,sources:[records[0],{...records[1],name:" gate   Log "}]}),/distinct/);
  assert.throws(()=>articleInput({...article,sources:[records[0],{...records[1],text:article.draft}]}),/independent/);
  let generated;
  const request = data => new Request("https://example.test/api/review",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const settings = {provider:"ollama",model:"fictional",reserve:async()=>true,
    generate:async job=>{generated=JSON.parse(job.userPrompt);return JSON.stringify(reply);}};
  const input={...base,sources:records};
  assert.equal((await sponsoredReview(request(input),settings)).status,200);
  assert.deepEqual(generated.sources.map(r=>r.name),records.map(r=>r.name));
  assert.equal((await sponsoredReview(request({...input,sources:[records[0],{...records[1],text:"x".repeat(48000)}]}),settings)).status,413);
});

test("keeping one excerpt after a review saves only the named record that the reporter selected",() => {
  const records=[{name:"Public notice",text:"The room opens at six."},{name:"Unpublished notes",text:"The room opens at six. A private detail."}];
  const common={quote:"The room opens at six.",paragraph:1,start:0,end:22};
  const reviewed={factCheck:{sourceName:"Public notice · Unpublished notes",
    claims:records.map(r=>({evidence:{...common,name:r.name}}))}};
  const input={draft:"We arrived at six.",sources:records};
  const noReporting=retainReporting(input,reviewed);
  assert.equal(noReporting.input.sources,undefined);
  assert.ok(!JSON.stringify(noReporting).includes("Unpublished notes"));
  const selected={name:records[0].name,paragraph:1,quote:common.quote};
  const kept=retainReporting(input,reviewed,{mode:"excerpts",excerpts:[selected]});
  assert.equal(kept.review.factCheck.claims[1].evidence,null);
  assert.ok(!JSON.stringify(kept).includes("private detail"));
  assert.ok(!JSON.stringify(kept).includes("Unpublished notes"));
  const ambiguous={paragraph:1,quote:common.quote};
  assert.throws(()=>retainReporting(input,reviewed,{mode:"excerpts",excerpts:[ambiguous]}));
});
