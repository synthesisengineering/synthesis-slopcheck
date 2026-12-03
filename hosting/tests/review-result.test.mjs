import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import { readArticle, ratingDecision } from "../../article-review.mjs";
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
