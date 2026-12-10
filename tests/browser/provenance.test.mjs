import test from "node:test";
import assert from "node:assert/strict";
import {libraryTrial} from "../../library-reading.mjs";
import {localFixture,origin} from "./provenance-fixture.mjs";

test("a reporter chooses separate evidence; empty, human and model declarations leave the actual editorial request and five ratings identical",async t=>{
  const {visit,modelInputs,issuerInputs}=await localFixture(t,{STORY_REVIEW_INVOLVEMENT_PROFILE:"/example/missing-private-reference.json"});
  const {page,requests}=await visit();
  const article=libraryTrial.input.draft;
  const ratings=[];
  for(const label of [null,"human-drafted","model-drafted"]) {
    await page.goto(origin+"/");
    assert.equal(await page.getByRole("link",{name:"Check how a draft was made"}).isVisible(),true);
    if(label) {
      const firstCount=requests.length;
      await page.getByRole("link",{name:"Check how a draft was made"}).click();
      await page.locator("#p-mistral-policy").getByText(/no Mistral/).waitFor({state:"attached"});
      await page.getByRole("button",{name:"Record declaration in this tab"}).click();
      assert.match(await page.locator("#p-status").innerText(),/Enter the exact words/);
      await page.getByLabel("Exact words to check").fill(article);
      await page.getByLabel("Writer’s account",{exact:true}).selectOption(label);
      await page.getByRole("button",{name:"Record declaration in this tab"}).click();
      assert.match(await page.locator("#p-results").innerText(),/Reported by Writer/);
      await page.getByText("Compare the writing with a reference group",{exact:true}).click();
      await page.getByRole("button",{name:"Run local comparison"}).click();
      assert.equal(await page.locator("#p-results article").count(),2);
      assert.match(await page.locator("#p-results").innerText(),/Unavailable/);
      assert.doesNotMatch(await page.locator("#p-results").innerText(),/\d+\/100/);
      assert.ok(!requests.slice(firstCount).some(r=>r.body));
      await page.getByRole("link",{name:"Return to the writing review"}).click();
    }
    const normalStart=requests.length;
    await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(article);
    await page.getByLabel("Name of the record").fill(libraryTrial.input.source.name);
    await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    await page.locator(".review-check h4").waitFor();
    const scores=await page.locator(".component-scores button[data-axis]").allTextContents();
    assert.equal(scores.length,5);ratings.push(scores);
    const posts=requests.slice(normalStart).filter(r=>r.method==="POST");
    assert.deepEqual(posts.map(r=>r.path),["/api/review"]);
    assert.ok(!requests.slice(normalStart).some(r=>r.path.includes("provenance")||r.path.includes("involvement")));
    assert.deepEqual(JSON.parse(posts[0].body.toString()).draft,article);
    assert.equal(issuerInputs.length,0);
  }
  assert.deepEqual(ratings,[ratings[0],ratings[0],ratings[0]]);
  assert.equal(modelInputs.length,3);assert.deepEqual(modelInputs,[modelInputs[0],modelInputs[0],modelInputs[0]]);
  await page.goto(origin+"/provenance.html");
  assert.equal(await page.getByLabel("Exact words to check").inputValue(),"");
  assert.equal(await page.locator("#p-results article").count(),0);
});
