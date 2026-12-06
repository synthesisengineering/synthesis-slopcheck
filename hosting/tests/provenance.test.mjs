import test from "node:test";
import assert from "node:assert/strict";
import {makeSubject, declare, statistical, validateEvidence} from "../../provenance.mjs";
import {articleRequest, readArticle} from "../../article-review.mjs";
import {libraryTrial} from "../../library-reading.mjs";

test("authorship declarations name the speaker and leave the quality and fact reading identical", async()=>{
  const draft=libraryTrial.input.draft, subject=makeSubject("whole_draft",draft.length);
  const labels=["human-drafted","model-drafted","review-only"];
  for (const label of labels) {
    const item=declare(subject,label);
    assert.equal(item.kind,"declaration");
    assert.equal(item.outcome,"declared");
    assert.equal(item.reportedBy,"Writer");
    assert.ok(validateEvidence(item,subject));
  }
  const run=()=>readArticle(libraryTrial.input,async()=>JSON.stringify(libraryTrial.reply));
  const reference=await run();
  const original=articleRequest(libraryTrial.input);
  for(const declaration of [...labels,null]) {
    if(declaration) declare(subject,declaration);
    assert.deepEqual(articleRequest(libraryTrial.input),original);
    assert.deepEqual(await run(),reference);
  }
  assert.equal(statistical(subject,draft,null,{}).outcome,"unavailable");
});
