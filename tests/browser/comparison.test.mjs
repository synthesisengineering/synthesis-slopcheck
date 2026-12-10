import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath,pathToFileURL} from "node:url";
import {after,before,test} from "node:test";
import {chromium} from "playwright-core";
import {demoCases,workedJudge,workedReviewer} from "../../evaluation/library-pair.mjs";
import {libraryStory} from "../../library-reading.mjs";
import {makeBlindStudy} from "../../evaluation/study.mjs";
import {main as batchMain,openRun,runBatch,writeRunFiles} from "../../evaluation/batch.mjs";
import {reviewMetadata} from "../../review-contract.mjs";
import {composeBallot,loadReportAssets,renderReport} from "../../evaluation/report.mjs";

let server,browser,url;
before(async()=>{
  server=spawn(process.execPath,[fileURLToPath(new URL("../../hosting/server.mjs",import.meta.url))],
    {env:{PORT:"0",STORY_REVIEW_LOCAL_MODEL:"fixture"},stdio:["ignore","pipe","inherit"]});
  const output=createInterface({input:server.stdout});
  const {value}=await output[Symbol.asyncIterator]().next();output.close();
  const port=/port (\d+)$/.exec(value)?.[1];assert.ok(port);
  url="http://127.0.0.1:"+port;
  browser=await chromium.launch();
});
after(async()=>{await browser?.close();server?.kill();});

test("the published worked comparison shows the changed lead, a retained ending, five backed readings and separate fact checks",async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  let submissions=0;page.on("request",r=>{if(r.method()==="POST")submissions++;});
  await page.goto(url+"/compare.html#library");
  await page.getByRole("heading",{name:"What changed"}).waitFor();
  assert.match(await page.locator("del").innerText(),/twice as many people/);
  assert.match(await page.locator("ins").innerText(),/24 entries/);
  assert.match(await page.getByRole("heading",{name:"The ending you kept"}).locator("..").innerText(),/brass key/);
  assert.equal(await page.locator(".review-axis").count(),5);
  assert.match(await page.locator(".review-axis[open]").innerText(),/Clarity.*48\/100.*82\/100/s);
  assert.match(await page.locator("#comparison").innerText(),/78\.8\/100 → 85\.6\/100/);
  await page.getByText("Fact check · compare the claims and their sources",{exact:true}).click();
  assert.ok(await page.getByText(/^Proposed source match · Paragraph/).count()>=2);
  assert.equal(submissions,0);
});

test("a reporter compares arbitrary pasted revisions locally, including an inserted paragraph",async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  let submissions=0;page.on("request",r=>{if(r.method()==="POST")submissions++;});
  await page.goto(url+"/compare.html");
  await page.getByRole("textbox",{name:"Earlier draft"}).fill("Rain fell.\n\nThe latch clicked.");
  await page.getByRole("textbox",{name:"Revised draft"}).fill("At noon, rain fell.\n\nShe folded the map.\n\nThe latch clicked.");
  await page.getByRole("button",{name:"Compare passages",exact:true}).click();
  assert.match(await page.locator("#comparison").innerText(),/2 changed passages/);
  assert.match(await page.locator("#comparison").innerText(),/The latch clicked/);
  assert.equal(await page.locator(".review-axis").count(),0);
  assert.equal(submissions,0);
});

test("the saved model comparison shows a genuine mixed result on a phone without a provider submission",async t=>{
  const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());
  let submissions=0;page.on("request",r=>{if(r.method()==="POST")submissions++;});
  await page.goto(url+"/compare.html#recorded");
  await page.getByRole("heading",{name:"What the two reviews found"}).waitFor();
  assert.equal(await page.locator(".review-axis").count(),5);
  const clarity=page.locator(".review-axis").filter({has:page.locator("summary").filter({hasText:"Clarity"})});
  if(!await clarity.getAttribute("open") && !await clarity.evaluate(element=>element.open))await clarity.locator("summary").click();
  assert.match(await clarity.innerText(),/Clarity.*4\/5.*3\/5/s);
  assert.match(await clarity.innerText(),/which side of the front door/i);
  await page.getByText("Fact check · compare the claims and their sources",{exact:true}).click();
  assert.ok(await page.getByText(/^Proposed source match · Paragraph/).count()>0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  assert.equal(submissions,0);
});

test("a comparison hands one draft to the normal editor and receives its new review in the originating tab",async t=>{
  const context=await browser.newContext();t.after(()=>context.close());
  const page=await context.newPage();
  let requests=0;
  await context.route("**/api/review",async route=>{
    if(route.request().method()!=="POST")return route.continue();
    requests++;const input=route.request().postDataJSON();
    assert.equal(input.draft,libraryStory.input.draft);
    assert.equal(input.source.text,libraryStory.input.source.text);
    assert.equal(input.assignment,"Local residents deciding whether to visit after six.");
    assert.equal(input.question,"Does my lead say what the gate counted?");
    const writerAnswer = {kind:"needs-reporting",text:"The lead counts people. The gate counted entries.",
      passage:{paragraph:2,quote:"brought twice as many people"}};
    return route.fulfill({json:{text:JSON.stringify({...libraryStory.reply,writerAnswer})}});
  });
  await page.goto(url+"/compare.html#library");
  await page.getByRole("heading",{name:"What the two reviews found"}).waitFor();
  await page.locator("#inputs > summary").click();
  await page.getByText("Review options for earlier draft",{exact:true}).click();
  const popupPromise=page.waitForEvent("popup");
  await page.getByRole("button",{name:"Review earlier draft in editor"}).click();
  const popup=await popupPromise;
  await popup.waitForFunction(()=>document.getElementById("content")?.value.includes("brass key"));
  assert.equal(await popup.getByRole("textbox",{name:"Your draft"}).inputValue(),libraryStory.input.draft);
  await popup.locator("#review-settings > summary").click();
  const audience=popup.getByLabel("Audience and publication (optional)");
  assert.ok((await audience.inputValue()).length > 0);
  await audience.fill("Local residents deciding whether to visit after six.");
  await popup.getByLabel("Your question for the reviewer (optional)").fill("Does my lead say what the gate counted?");
  assert.ok(!popup.url().includes("key")&&!popup.url().includes("entries"));
  assert.equal(requests,0);
  await popup.getByRole("button",{name:"Review my draft",exact:true}).click();
  await popup.getByRole("button",{name:"Compare a revision",exact:true}).click();
  await page.getByText(/Differences to take into account include .*assignment, editorial question/).waitFor();
  await page.getByRole("heading",{name:"Your question across drafts"}).waitFor();
  assert.ok(await page.getByText("The lead counts people. The gate counted entries.",{exact:true}).isVisible());
  assert.ok(await page.getByText("No question was asked about this draft.",{exact:true}).isVisible());
  assert.equal(requests,1);
});

test("a blinded editor records an exact passage and independent rating before revealing and downloading the model comparison",async t=>{
  const d=await mkdtemp(join(tmpdir(),"slopcheck-blind-browser-"));
  t.after(()=>rm(d,{recursive:true,force:true}));
  const rows=await Promise.all(demoCases().map(async row=>({...row,status:"complete",review:await workedJudge(row)})));
  const {study}=makeBlindStudy(rows,"editor-test","run-one");
  const file=join(d,"study.html");await writeFile(file,await renderReport(study));
  const page=await browser.newPage();t.after(()=>page.close());
  const outside=[];page.on("request",r=>{if(/^https?:/.test(r.url()))outside.push(r.url());});
  await page.goto(pathToFileURL(file).href);
  await page.getByRole("heading",{name:"Blinded article comparison"}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"Reviewer’s reading"}).count(),0);
  await page.getByLabel("Editor name or initials").fill("Independent editor");
  const card=page.locator(".comparison-card").first();
  await card.getByText("Your passage judgments",{exact:true}).click();
  const clarity=card.getByRole("group",{name:"Clarity",exact:true});
  await clarity.getByLabel("Your rating").selectOption("3");
  const excerpt="a box for whether the staff could help";
  await clarity.getByLabel("Exact words in this draft").fill(excerpt);
  await clarity.getByLabel("Why you would change or keep them").fill("The clipboard shows what staff could do.");
  await page.getByRole("button",{name:"Reveal reviews for this assignment"}).click();
  assert.equal(await page.getByRole("heading",{name:"Reviewer’s reading"}).count(),2);
  assert.match(await card.innerText(),/no point scores/i);
  assert.doesNotMatch(await card.innerText(),/\d+\/100/);
  assert.equal(await card.getByText("Your reading · Mixed (3/5)",{exact:true}).count(),1);
  await card.getByText("Your passage judgments",{exact:true}).click();
  assert.equal(await clarity.getByLabel("Your rating").isEnabled(),false);
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download my judgments"}).click();
  const saved=await download,output=join(d,"editor.json");await saved.saveAs(output);
  const ballot=JSON.parse(await readFile(output,"utf8"));
  assert.equal(ballot.format,"slopcheck-comparison-notes/1");
  assert.equal(ballot.cases[0].drafts[0].quotes.clarity,excerpt);
  assert.equal(ballot.cases[0].drafts[0].ratings.clarity,3);
  assert.equal(ballot.cases[0].sealed,true);
  const independent=join(d,"ballot.html");
  await writeFile(independent,composeBallot(study,await loadReportAssets()));
  await page.goto(pathToFileURL(independent).href);
  await page.getByLabel("Your editor label").fill("Keep my current reading");
  await page.getByLabel("Resume from a judgment file").setInputFiles(output);
  await page.getByText(/can resume only work saved in the current independent/).waitFor();
  assert.equal(await page.getByLabel("Your editor label").inputValue(),"Keep my current reading");
  assert.equal(await page.getByRole("button",{name:"Finish this assignment"}).isEnabled(),true);
  assert.deepEqual(outside,[]);
});

test("the generated blind report keeps point scores off screen until lock, then shows exact ratings, mean, and all lowest dimensions",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"slopcheck-scored-report-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const inputs=demoCases().map((row,i)=>({...row,writer:"hidden-author-"+i}));
  const run=await openRun(dir,inputs,{mode:"test",config:await reviewMetadata(workedReviewer)});
  try {
    await runBatch(run,{limit:2,review:row=>workedJudge(row,{pointScores:true})});
    await writeRunFiles(run);
  } finally {run.close();}
  const report=join(dir,"blind-report.html");
  assert.ok(!(await readFile(report,"utf8")).includes("hidden-author-"));
  const lines=(await readFile(join(dir,"reviews.jsonl"),"utf8")).trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(lines.map(({review})=>review.editing.mean),[78.8,85.6]);
  const page=await browser.newPage();t.after(()=>page.close());
  const requests=[];page.on("request",r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
  await page.goto(pathToFileURL(report).href);
  const main=page.getByRole("main");
  assert.doesNotMatch(await main.ariaSnapshot(),/\/100|Reviewer’s reading|hidden-author/);
  const key=JSON.parse(await readFile(join(dir,"comparison-key.json"),"utf8"));
  const label=key.cases[0].drafts.find(d=>d.draftId===inputs[1].draftId).label;
  const revised=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Draft "+label,exact:true})});
  await revised.getByText("Your passage judgments",{exact:true}).click();
  const clarity=revised.getByRole("group",{name:"Clarity",exact:true});
  await clarity.getByLabel("Your rating").selectOption("3");
  await page.getByRole("button",{name:"Reveal reviews for this assignment"}).click();
  const text=await revised.innerText();
  assert.match(text,/85\.6\/100/);
  assert.match(text,/Lowest[^\n]*Reader value[^\n]*Clarity[^\n]*82\/100/i);
  assert.match(text,/Clarity · Strong \(82\/100\)/);
  assert.match(text,/Your reading · Mixed \(3\/5\)/);
  const scoreLinks=revised.getByRole("list",{name:"Scores and passages for Draft "+label});
  assert.equal(await scoreLinks.getByRole("link").count(),5);
  await scoreLinks.getByRole("link",{name:"Clarity 82/100",exact:true}).click();
  assert.equal(await page.evaluate(()=>document.activeElement.querySelector("h4")?.textContent),"Clarity · Strong (82/100)");
  for(const row of lines[1].review.profile) {
    assert.ok((await revised.ariaSnapshot()).includes(row.points+"/100"));
    assert.ok(text.includes(row.quote));
  }
  assert.match(await main.ariaSnapshot(),/78\.8\/100/);
  assert.deepEqual(requests,[]);
});

test("two synthetic independent editor ballots download offline and join the coordinator summary with missing marks",async t=>{
  const keep=process.env.STORY_REVIEW_BALLOT_TEST_OUTPUT;
  const dir=await mkdtemp(join(keep||tmpdir(),"slopcheck-synthetic-ballots-"));
  if(keep)t.diagnostic("Synthetic editor files and summary: "+dir);
  else t.after(()=>rm(dir,{recursive:true,force:true}));
  const rows=demoCases().map((row,i)=>({...row,writer:"test-only-generator-"+i}));
  const run=await openRun(dir,rows,{mode:"worked",config:await reviewMetadata(workedReviewer)});
  try {
    await runBatch(run,{limit:2,review:row=>workedJudge(row,{pointScores:true})});
    await writeRunFiles(run);
  } finally {run.close();}
  const quote="A reader who went out for dinner and came back made two entries.";
  const record="The gate counts each inward crossing, including a return by the same visitor.";
  const files=[],requests=[];
  for(const [i,editor] of ["Synthetic editor one (test)","Synthetic editor two (test)"].entries()){
    const context=await browser.newContext({offline:true,acceptDownloads:true});
    try {
      context.on("request",r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
      const page=await context.newPage();
      const ballotName=i===0?"editor-ballot.html":"editor-ballot-reverse.html";
      await page.goto(pathToFileURL(join(dir,ballotName)).href);
      await page.getByRole("heading",{name:"Independent editor ballot"}).waitFor();
      assert.equal(await page.getByText("Read the reporting record",{exact:true}).locator("..").getAttribute("open"),"");
      assert.equal(await page.getByRole("button",{name:/reveal/i}).count(),0);
      assert.equal(await page.getByRole("textbox",{name:"Your editor label"}).inputValue(),"");
      await page.getByLabel("Your editor label").fill(editor);
      const first=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Draft A",exact:true})});
      await first.getByText("Your passage judgments",{exact:true}).click();
      const clarity=first.getByRole("group",{name:"Clarity",exact:true});
      await clarity.getByLabel("Your rating").selectOption(i===0?"2":"3");
      await clarity.getByLabel("Exact words in this draft").fill(quote);
      await clarity.getByLabel("Why you would change or keep them").fill("Count repeat entries explicitly.");
      const specificity=first.getByRole("group",{name:"Specificity",exact:true});
      await specificity.getByLabel("Your rating").selectOption("4");
      await specificity.getByLabel("Exact words in this draft").fill("a box for whether the staff could help");
      const facts=first.getByRole("group",{name:"Source fidelity"});
      await facts.getByLabel("How the draft uses the reporting").selectOption("sound");
      await facts.getByLabel("Exact claim in the draft").fill(quote);
      if(i===0){
        await facts.getByLabel("Exact words in the reporting record").fill("Invented quotation for the test.");
        await page.getByRole("button",{name:"Finish this assignment"}).click();
        assert.match(await page.getByRole("status").innerText(),/source quotation does not match/);
      } else {
        const second=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Draft B",exact:true})});
        await second.getByText("Your passage judgments",{exact:true}).click();
        await second.getByRole("group",{name:"Clarity",exact:true}).getByLabel("Your rating").selectOption("4");
      }
      await facts.getByLabel("Exact words in the reporting record").fill(record);
      await page.getByRole("button",{name:"Finish this assignment"}).click();
      assert.match(await page.getByRole("status").innerText(),/marks are locked/);
      assert.equal(await page.getByRole("heading",{name:"Reviewer’s reading"}).count(),0);
      assert.doesNotMatch(await page.getByRole("main").ariaSnapshot(),/\d+\/100|test-only-generator/);
      await first.getByText("Your passage judgments",{exact:true}).click();
      assert.equal(await clarity.getByLabel("Your rating").isEnabled(),false);
      const download=page.waitForEvent("download");
      await page.getByRole("button",{name:"Download my judgments"}).click();
      const filename=join(dir,"synthetic-editor-"+(i+1)+".json");
      await (await download).saveAs(filename);
      const ballot=JSON.parse(await readFile(filename,"utf8"));
      assert.equal(ballot.format,"slopcheck-independent-judgments/1");
      assert.equal(ballot.order,i===0?"forward":"reverse");
      assert.equal(ballot.editor,editor);
      assert.equal(ballot.cases[0].sealed,true);
      assert.equal(ballot.cases[0].drafts.find(d=>d.draft==="A").sourceQuote,record);
      await page.reload();
      await page.getByLabel("Resume from a judgment file").setInputFiles(filename);
      await page.getByText("Restored your saved marks.").waitFor();
      assert.equal(await page.getByLabel("Your editor label").inputValue(),editor);
      assert.equal(await page.getByRole("button",{name:"Finish this assignment"}).count(),0);
      files.push(filename);
    } finally {await context.close();}
  }
  assert.deepEqual(requests,[]);
  await batchMain(["summarize","--out",dir,"--judgments",files[0],"--judgments",files[1]]);
  const summary=JSON.parse(await readFile(join(dir,"editor-summary.json"),"utf8"));
  assert.deepEqual(summary.editors.map(editor=>editor.order),["forward","reverse"]);
  assert.equal(summary.cases,1);assert.equal(summary.drafts,2);assert.equal(summary.editors.length,2);
  const agreement=summary.editorAgreement[0];
  assert.deepEqual(agreement.editors,["Synthetic editor one (test)","Synthetic editor two (test)"]);
  assert.deepEqual(agreement.axes.clarity,{compared:1,agree:0,disagree:1,unassessed:1});
  assert.deepEqual(agreement.axes.specificity,{compared:1,agree:1,disagree:0,unassessed:1});
  assert.deepEqual(agreement.axes.engagement,{compared:0,agree:0,disagree:0,unassessed:2});
  const joined=summary.editors[0].decisions.find(d=>d.draft==="A"&&d.axis==="clarity");
  assert.equal(joined.editorQuote,quote);assert.equal(joined.human,2);
  assert.ok(Number.isInteger(joined.modelPoints));assert.ok(joined.reviewerQuote.length>0);
});

test("a desk observer can record an unaided decision or failed visit and release only a cleared example offline",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"story-review-first-use-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const worksheet=new URL("../../evaluation/first-use-trial.html",import.meta.url).href;
  for(const width of [1280,390]){
    const context=await browser.newContext({viewport:{width,height:844},offline:true,acceptDownloads:true});
    try {
      const page=await context.newPage(),requests=[];
      page.on("request",r=>{if(/^https?:/.test(r.url()))requests.push(r.url());});
      await page.goto(worksheet);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.getByLabel("Session label").fill("Private desk observation");
      const outcome=page.getByLabel("Could they explain");
      const time=page.getByLabel("Seconds to the first decision");
      await page.getByRole("button",{name:"Start timer when review appears"}).click();
      await outcome.selectOption("alone");
      assert.ok(Number.isInteger(await time.evaluate(el=>el.valueAsNumber)));
      await time.fill("32");
      await page.getByLabel("Taps or clicks to reach").fill("0");
      await page.getByLabel("What did they decide, and why?").fill("Keep the concrete closing image.");
      async function exported(button){
        const pending=page.waitForEvent("download");
        await button.click();
        const download=await pending,path=join(dir,download.suggestedFilename());
        await download.saveAs(path);
        return readFile(path,"utf8");
      }
      const save=page.getByRole("button",{name:"Download desk observation"});
      const desk=await exported(save);
      assert.match(desk,/Yes, unaided[\s\S]*32 seconds/);
      assert.match(desk,/Taps or clicks to the passage\n0\n/);
      await outcome.selectOption("no-review");
      assert.equal(await time.inputValue(),"");
      assert.match(await exported(save),/They could not reach a review[\s\S]*No decision observed/);
      const suggestion=page.getByLabel("Example and what");
      const permission=page.getByLabel("Has the reporter cleared");
      const share=page.getByRole("button",{name:"Download cleared suggestion"});
      await suggestion.fill("Use entries when a gate can count a visitor twice.");
      assert.equal(await share.isEnabled(),false);
      await permission.selectOption("yes");
      await suggestion.fill("Ask whether a counter recorded entries or individual visitors.");
      assert.equal(await share.isEnabled(),false);
      await permission.selectOption("yes");
      assert.equal((await exported(share)).trim(),await suggestion.inputValue());
      assert.ok(!(await exported(save)).includes(await suggestion.inputValue()));
      assert.deepEqual(requests,[]);
    } finally {await context.close();}
  }
});
