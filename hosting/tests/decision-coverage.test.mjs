import assert from "node:assert/strict";
import test from "node:test";
import {readArticle} from "../../article-review.mjs";
import {libraryStory} from "../../library-reading.mjs";
import {serializeReview} from "../../review-contract.mjs";

const [log,notice] = libraryStory.input.source.text.split(/\n\s*\n/u);
const claim = "At the end of the trial the board will decide whether to pay for a second evening every week.";
const discussion = "At the end of the trial the board will consider whether to fund a second evening each week.";
const sources = [{name:"Gate log",text:log},{name:"Board notice",text:notice}];

function review(records, genre = "Feature or review", storyClaim = claim) {
  const draft = libraryStory.input.draft.replace(claim,storyClaim);
  const input = {draftId:"library",draft,genre,sources:records};
  const result = readArticle(input, () => JSON.stringify({...libraryStory.reply,genre,facts:[]}));
  return {input,result};
}

test("a source scheduling discussion opens an omitted promise to decide the same matter", async () => {
  const {input,result} = review(sources);
  const reading = await result;
  const decision = reading.facts.find(f => f.quote === claim);
  assert.ok(decision);
  assert.equal(decision.kind,"unconfirmed");
  assert.equal(decision.evidence.name,"Board notice");
  assert.equal(decision.evidence.quote,discussion);
  const record = await serializeReview(input,reading,{provider:"fixture",model:"library"});
  const fact = record.factCheck.claims.find(f => f.quote === claim);
  assert.equal(fact.paragraph,2);
  assert.equal(notice.slice(fact.evidence.start,fact.evidence.end),discussion);
  assert.ok(reading.facts.some(f => f.quote.includes("twice as many people")));
});

test("another agenda item, a separate decision record and a hypothetical do not warrant this question", async () => {
  for (const text of [
    discussion.replace("a second evening each week","a new roof for the building"),
    discussion.replace("a second evening","a third evening"),
    discussion.replace("fund a second evening","cancel a second evening"),
    discussion.replace("the board","the advisory committee"),
    discussion.replace("At the end of the trial","Before the trial"),
    discussion.replace("will consider","will consider and then decide"),
    discussion + " " + claim,
  ]) {
    const {result} = review([{name:"Agenda",text}]);
    assert.ok(!(await result).facts.some(f => f.quote === claim),text);
  }
  const supported = review([...sources,{name:"Adopted calendar",text:claim}]);
  assert.ok(!(await supported.result).facts.some(f => f.quote === claim));
  const ambiguous = review([...sources,{name:"Second agenda",text:discussion}]);
  assert.ok(!(await ambiguous.result).facts.some(f => f.quote === claim));
  const hypothetical = claim.replace("At the end of the trial","If the trial succeeds,");
  assert.ok(!(await review(sources,"Feature or review",hypothetical).result).facts.some(f => f.quote === hypothetical));
  assert.ok(!(await review(sources,"Fiction or satire").result).facts.some(f => f.quote === claim));
});
