import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv/dist/2020.js";
import { articleRequest, articleSize, readArticle } from "../../article-review.mjs";
import { changedReviewConditions } from "../../article-edits.mjs";
import { portableDraft } from "../../comparison-core.mjs";
import { libraryStory } from "../../library-reading.mjs";
import { inputDigest, reviewInput, serializeReview } from "../../review-contract.mjs";
import { retainReporting } from "../source-retention.mjs";

const [log, notice] = libraryStory.input.source.text.split(/\n\s*\n/u);
const question = "Does the gate log support saying twice as many people came?";
const input = {draftId:"library", draft:libraryStory.input.draft, genre:libraryStory.input.genre, question,
  sources:[{name:"Gate log",text:log},{name:"Board notice",text:notice}]};
const judge = {provider:"fixture",model:"library"};
const answer = {kind:"needs-reporting",text:"The log counts entries. A returning visitor can count twice.",
  passage:{paragraph:2,quote:"brought twice as many people"},
  evidence:{name:"Gate log",paragraph:1,quote:"24 entries from 5 p.m. to the 8 p.m. close."}};
const read = (article, writerAnswer) => readArticle(article, () => JSON.stringify({...libraryStory.reply,writerAnswer}));

test("a reporter gets a direct answer with the exact draft passage and the named record", async () => {
  const full = await read(input,answer);
  assert.equal(full.writerAnswer?.question,question);
  assert.equal(full.writerAnswer.text,answer.text);
  const {passage,evidence} = full.writerAnswer;
  assert.equal(input.draft.slice(passage.start,passage.end),answer.passage.quote);
  assert.equal(evidence.name,"Gate log");
  assert.equal(log.slice(evidence.start,evidence.end),answer.evidence.quote);
  const result = await serializeReview(input,full,judge);
  const schema = JSON.parse(await readFile(new URL("../schema/review-result.json",import.meta.url)));
  const validate = new Ajv().compile(schema);
  assert.ok(validate(result),JSON.stringify(validate.errors));
  assert.deepEqual(result.writerAnswer,full.writerAnswer);
  assert.equal(portableDraft(input,result).input.question,question);
  for (const invalid of [
    {...full.writerAnswer,question:"A different question?"},
    {...full.writerAnswer,passage:{...passage,quote:"An invented claim."}},
    {...full.writerAnswer,evidence:{...evidence,name:"Board notice"}},
  ]) assert.throws(()=>portableDraft(input,{...result,writerAnswer:invalid}));
  const privateCopy = retainReporting(input,result,{mode:"none"});
  assert.equal(privateCopy.review.writerAnswer.evidence,undefined);
  assert.ok(!JSON.stringify(privateCopy.review.writerAnswer).includes(answer.evidence.quote));
  assert.ok(!JSON.stringify(privateCopy.review.writerAnswer).includes(answer.text));
  const selected = retainReporting(input,result,{mode:"excerpts",excerpts:[answer.evidence]});
  assert.deepEqual(selected.review.writerAnswer,full.writerAnswer);
  assert.ok(!selected.input.sources);
  assert.equal((await read(input,{...answer,kind:"source"})).writerAnswer.kind,"source");
});

test("missing answers and untraceable quotations leave the ratings and separate fact check available",async()=>{
  const {question:unused,...plain}=input;
  const ordinary=await read(plain,answer);
  assert.equal(ordinary.writerAnswer,undefined);
  for(const bad of [null,{...answer,passage:{paragraph:2,quote:"made up"}},
    {...answer,kind:"source",evidence:undefined},{...answer,evidence:{...answer.evidence,name:"Board notice"}}]) {
    const reading=await read(input,bad);
    assert.equal(reading.writerAnswer.kind,"unavailable");
    assert.ok(!reading.writerAnswer.text.includes(answer.text));
    assert.deepEqual(reading.profile,ordinary.profile);
    assert.deepEqual(reading.facts,ordinary.facts);
  }
  const unsourced={...plain,sources:undefined,question};
  assert.equal((await read(unsourced,{...answer,kind:"source"})).writerAnswer.kind,"unavailable");
  assert.equal((await read(unsourced,{...answer,kind:"editorial",evidence:undefined})).writerAnswer.kind,"editorial");
  assert.equal((await read(unsourced,{...answer,evidence:undefined})).writerAnswer.kind,"needs-reporting");
});

test("the writer's question travels with the review and distinguishes two readings",async()=>{
  const {question:unused,...plain}=input;
  assert.equal(reviewInput(input).question,question);
  assert.equal(JSON.parse(articleRequest(input).userPrompt).question,question);
  assert.equal(JSON.parse(articleRequest(plain).userPrompt).question,undefined);
  assert.equal(articleSize(input)-articleSize(plain),question.length);
  assert.notEqual(await inputDigest(input),await inputDigest(plain));
  assert.deepEqual(changedReviewConditions({reviewer:judge,input},{reviewer:judge,input:plain}),["editorial question"]);
  for(const bad of [" ",42,"a".repeat(601)]) assert.throws(()=>reviewInput({...input,question:bad}));
});
