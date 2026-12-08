import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {readArticle} from "../article-review.mjs";
import {serializeReview} from "../review-contract.mjs";

import {runBatch, openRun, writeRunFiles, requestFor, operatorClient, attemptLimit} from "../evaluation/batch.mjs";
import {demoCases, workedJudge, workedReviewer} from "../evaluation/library-pair.mjs";
import {capturedRubric,recording,secondRecording,readSavedReview} from "../evaluation/recorded-pair.mjs";
import {reviewMetadata} from "../review-contract.mjs";
import {levelComparison, changedParagraphs, portableDraft} from "../comparison-core.mjs";
import {makeBlindStudy, summarizeStudy} from "../evaluation/study.mjs";
import {calibrateRuns} from "../evaluation/calibration.mjs";
import {pointScorecard} from "../evaluation/point-scores.mjs";
import {calibrationHtml} from "../evaluation/compare-runs.mjs";
import {renderReport} from "../evaluation/report.mjs";

const config = await reviewMetadata(workedReviewer);
const local = {mode:"worked", config};
function embeddedStudy(html) {
  return JSON.parse(html.match(/<script type="application\/json" id="study-data">(.+?)<\/script>/s)[1]);
}
function hundredPairs() {
  const desks=["North reading room","West market","South garden","East gallery","Hill museum","Elm workshop","Brook pavilion","Lake kiosk","Park archive","Maple hall"];
  const rows=[];
  for(const [index,place] of desks.entries()) for(let day=1;day<=10;day++) {
    const n=day+index+12, caseId="evening-"+index+"-"+day;
    const assignment="Report what the "+place+" counted on June "+day+" and how its counter works.";
    const source={name:"Door count",text:"June "+day+" at the "+place+": "+n+" entries between 6 and 7 p.m. Returning visitors count again."};
    for(const version of ["earlier","revised"]){
      const lead=version==="earlier"?"The extra hour brought "+n+" new people to the "+place+".": "The "+place+" logged "+n+" entries between 6 and 7 p.m. on June "+day+".";
      const body="The counter moves once for every person who walks in. Someone who leaves and comes back adds another entry.";
      rows.push({caseId,draftId:caseId+"-"+version,assignment,variant:version,writer:"Purpose-written load fixture",draft:lead+"\n\n"+body,source,genre:"Report"});
    }
  }
  return rows;
}
async function loadFixtureJudge(row) {
  const first=row.draft.split("\n")[0], revised=row.variant==="revised";
  const profile=["reader-value","contribution","specificity","clarity","engagement"].map(id=>({
    id,paragraph:1,quote:first,rating:!revised&&id==="clarity"?"Developing":"Strong",reason:"This test reading is tied to the opening passage.",nextStep:"Check how the lead describes the people at the door."
  }));
  const facts=[{paragraph:1,quote:first,kind:revised?"supported":"unconfirmed",reason:"The counter records repeat entries.",
    ...(revised?{evidence:{paragraph:1,quote:row.source.text}}:{})}];
  const reading=await readArticle(row,async()=>JSON.stringify({genre:"Report",profile,findings:[],facts}));
  return serializeReview(requestFor(row),reading,workedReviewer);
}

async function inRun(t, rows = demoCases(), spec = local) {
  const dir = await mkdtemp(join(tmpdir(),"slopcheck-batch-test-"));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const run = await openRun(dir, rows, spec);
  t.after(() => run.close());
  return {run,dir};
}
test("worked library revision compares the gate claim and preserves the exact closing passage",async ()=>{
  const rows=demoCases();
  const a=await workedJudge(rows[0]);
  const b=await workedJudge(rows[1]);
  const prior=portableDraft(rows[0],a);
  const revised=portableDraft(rows[1],b);
  assert.equal(levelComparison(prior.review.profile,revised.review.profile).find(x=>x.id==="clarity").outcome,"increase");
  const diff=changedParagraphs(prior.input.draft,revised.input.draft);
  assert.equal(diff.filter(x=>x.kind!=="same").length,1);
  assert.match(diff.find(x=>x.kind==="changed").left,/twice as many people/);
  assert.match(diff.find(x=>x.kind==="changed").right,/24 entries/);
  assert.match(diff.at(-1).right,/brass key/);
  assert.equal(prior.review.factCheck.claims.some(c=>c.kind==="unconfirmed"),true);
  assert.equal(revised.review.factCheck.claims.some(c=>c.evidence?.quote),true);
  const wrong={...b,profile:b.profile.map((r,i)=>i===0?{...r,quote:"a different story"}:r)};
  assert.throws(()=>portableDraft(rows[1],wrong),/passage|quote/i);
});
test("local redrafting preserves paragraph alignment after insertion or deletion",()=>{
  const rows=changedParagraphs("One.\n\nKeep.\n\nEnd.","New.\n\nOne.\n\nEnd.");
  assert.deepEqual(rows.map(r=>r.kind),["added","same","removed","same"]);
  assert.equal(rows[1].leftNumber,1);
  assert.equal(rows[1].rightNumber,2);
});
test("an interrupted hundred-pair run resumes with 200 accounted originals and zero repeat submissions",async t=>{
  const input=hundredPairs();
  assert.equal(new Set(input.map(r=>r.draft)).size,200);
  assert.equal(new Set(input.map(r=>r.assignment)).size,100);
  const {run,dir}=await inRun(t,input);
  const abort=new AbortController();
  const seen=new Set();
  let active=0,peak=0;
  const review=async row=>{
    assert.ok(!seen.has(row.draftId)); seen.add(row.draftId); active++; peak=Math.max(peak,active);
    try { const output=await loadFixtureJudge(row); if(seen.size>=31) abort.abort();return output; }
    finally {active--;}
  };
  const partial=await runBatch(run,{review,limit:200,concurrency:3,signal:abort.signal});
  assert.ok(partial.complete>=31 && partial.complete<200);
  assert.equal(partial.pending+partial.complete,200);
  const final=await runBatch(run,{review,limit:200,concurrency:4});
  assert.equal(final.complete,200);
  assert.equal(seen.size,200);
  assert.equal(final.attempted,200);
  assert.ok(peak<=4);
  const repeated=await runBatch(run,{review,limit:200,concurrency:1});
  assert.deepEqual(repeated,final);
  t.diagnostic("100 distinct assignments, 200 distinct drafts; stopped after "+partial.complete+", resumed to "+final.complete+", repeated submissions 0.");
  await writeRunFiles(run);
  assert.equal((await readFile(join(dir,"reviews.jsonl"),"utf8")).trim().split("\n").length,200);
  const ballot=embeddedStudy(await readFile(join(dir,"editor-ballot.html"),"utf8"));
  const reverse=embeddedStudy(await readFile(join(dir,"editor-ballot-reverse.html"),"utf8"));
  assert.equal(reverse.runId,ballot.runId);
  assert.deepEqual(reverse.cases,[...ballot.cases].reverse().map(c=>({...c,drafts:[...c.drafts].reverse()})));
  const key=JSON.parse(await readFile(join(dir,"comparison-key.json"),"utf8"));
  assert.equal(new Set(ballot.cases.map(c=>c.id)).size,100);
  const byId=new Map(input.map(row=>[row.draftId,row]));
  const byCase=new Map(ballot.cases.map(c=>[c.id,c]));
  for(const entry of key.cases){
    const c=byCase.get(entry.id);
    assert.deepEqual(c.drafts.map(d=>d.label),["A","B"]);
    for(const privateDraft of entry.drafts){
      const row=byId.get(privateDraft.draftId);
      assert.equal(row.caseId,entry.caseId);
      assert.deepEqual(c.drafts.find(d=>d.label===privateDraft.label),{label:privateDraft.label,draft:row.draft});
    }
  }
});
test("indeterminate provider outcomes require explicit reconciliation with the same idempotency key",async t=>{
  const {run}=await inRun(t);
  let firstKey;
  const lost=async (row,key)=>{firstKey=key;throw Object.assign(new Error("connection lost"),{indeterminate:true});};
  const initial=await runBatch(run,{review:lost,limit:1});
  assert.equal(initial.indeterminate,1);assert.equal(initial.pending,1);
  const unchanged=await runBatch(run,{review:()=>assert.fail("replayed without request"),limit:1});
  assert.deepEqual(unchanged,initial);
  const done=await runBatch(run,{review:async(row,key)=>{assert.equal(key,firstKey);return workedJudge(row);},limit:1,reconcile:true});
  assert.equal(done.complete,1);assert.equal(done.attempted,1);
});
test("an existing run rejects changed inputs and changed reviewer configuration",async t=>{
  const {dir}=await inRun(t);
  const rows=demoCases().map((r,i)=>i?{...r,draft:r.draft+" Added."}:r);
  await assert.rejects(openRun(dir,rows,local),/input|manifest/i);
  await assert.rejects(openRun(dir,demoCases(),{...local,config:{...config,fingerprint:"other"}}),/configuration/i);
});
test("conflicting variant labels are rejected before a job can be admitted",async t=>{
  const rows=demoCases();
  rows[0].variant=rows[1].writer;
  const dir=await mkdtemp(join(tmpdir(),"slopcheck-variant-test-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await assert.rejects(openRun(dir,rows,local),/distinct variant/);
  await assert.rejects(readFile(join(dir,"run.sqlite")),{code:"ENOENT"});
});
test("both recorded judges replay their exact inputs and demonstrate disagreement without a provider call",async()=>{
  const snapshots=[];
  const load=url=>readFile(url,"utf8");
  for(const capture of [recording,secondRecording]){
    const rows=await Promise.all(demoCases().map(async row=>({...row,status:"complete",review:await readSavedReview(row,capture,load)})));
    const config=await reviewMetadata(capture.reviewer,capturedRubric(capture));
    const current=await reviewMetadata(capture.reviewer);
    assert.notEqual(config.fingerprint,current.fingerprint);
    assert.notEqual(config.rubricVersion,current.rubricVersion);
    await assert.rejects(readSavedReview(demoCases()[0], {...capture,rubricHash:current.rubricHash}, load),/rubric/);
    assert.equal(config.fingerprint,capture.fingerprint);
    assert.equal(config.reviewer.settings.think,false);
    assert.match(config.reviewer.settings.outputTokenLimit,/default/);
    snapshots.push({id:capture.fingerprint,seed:"test",spec:{mode:"recorded-model",config,captureReplies:capture.replies},rows});
  }
  const [first,second]=snapshots;
  assert.deepEqual(first.rows.map(r=>r.review.inputHash),second.rows.map(r=>r.review.inputHash));
  const {report}=await calibrateRuns(first,second);
  assert.equal(report.coverage.pairedReviews,2);
  assert.equal(Object.values(report.axes).reduce((n,b)=>n+b.compared,0),10);
  assert.equal(Object.values(report.axes).reduce((n,b)=>n+b.same,0),5);
  assert.equal(report.facts.differentCheckStatus,2);
  assert.equal(report.conditions.type,"reviewer-or-settings-change");
  assert.ok(report.articles.every(article=>article.scorecards.left.scored===0 && article.scorecards.right.mean===null));
  assert.equal(report.axes.clarity.points.unavailable,2);
  assert.match(await calibrationHtml(report),/No dimension had point scores in both reviews/);
  await assert.rejects(calibrateRuns(first,{...first,id:"separate directory, identical recording"}),/same editorial example or saved replies/);
  await assert.rejects(readSavedReview({...demoCases()[0],draft:"Unrelated article."},recording,load),/different draft/);
});
test("the blind editor handout excludes writer identities and compares separate editor votes by axis",async t=>{
  const rows=demoCases().map((r,i)=>({...r,writer:i?"private-model-y":"private-model-x"}));
  const {run}=await inRun(t,rows);
  await runBatch(run,{review:workedJudge,limit:2});
  const {study,key}=makeBlindStudy(run.snapshot(),run.seed,run.id);
  const html=await renderReport(study);
  assert.ok(!html.includes("private-model-"));
  assert.ok(!JSON.stringify(study).includes("private-model-"));
  assert.equal(study.cases.length,1);
  assert.equal(study.cases[0].drafts.length,2);
  assert.match(html,/Reveal review/);
  const pair=study.cases[0];
  const ballots=pair.drafts.map(d=>({draft:d.label,ratings:Object.fromEntries(["reader-value","contribution","specificity","clarity","engagement"].map(id=>[id,id==="clarity"?1:4])),notes:{clarity:"An editor questions the comparison."}}));
  const ballot={format:"slopcheck-independent-judgments/1",order:"forward",runId:study.runId,editor:"Desk one",cases:[{id:pair.id,sealed:true,drafts:ballots}]};
  const summary=summarizeStudy(study,key,[ballot]);
  assert.equal(summary.editors[0].axes.clarity.disagree,2);
  assert.equal(summary.editors[0].axes.clarity.compared,2);
  assert.deepEqual(summary.pairs[0].axes.engagement,{leftHigher:0,rightHigher:0,ties:1,unrated:0,missing:0});
  assert.equal(summary.sourceByVariant.length,2);
  assert.ok(summary.sourceByVariant.every(v=>v.reviewedDrafts===1&&v.checkedClaims>=3));
  const next=structuredClone(ballot);next.editor="Desk two";next.cases[0].drafts[0].ratings.clarity=3;
  const both=summarizeStudy(study,key,[ballot,next]);
  assert.equal(both.editorAgreement[0].axes.clarity.compared,2);
  assert.equal(both.editorAgreement[0].axes.clarity.disagree,1);
});

test("independent agreement counts finished assignments and excludes practice and unfinished marks",async()=>{
  const rows=await Promise.all(["one","two","three"].map(async caseId=>{
    const row=demoCases()[0];
    return {...row,caseId,draftId:caseId,status:"complete",review:await workedJudge(row)};
  }));
  const {study,key}=makeBlindStudy(rows,"private-seed","trial-run");
  const [finished,inProgress]=study.cases;
  const mark=c=>({id:c.id,sealed:c===finished,drafts:[{draft:"A",ratings:{clarity:3}}]});
  const saved={format:"slopcheck-editor-judgments/1",runId:study.runId,editor:"Reader A",cases:[mark(finished),mark(inProgress)]};
  assert.throws(()=>summarizeStudy(study,key,[saved]),/older|origin/i);
  const blind={...saved,format:"slopcheck-independent-judgments/1",order:"forward"};
  const practice={...blind,format:"slopcheck-comparison-notes/1"};
  assert.throws(()=>summarizeStudy(study,key,[practice]),/comparison report/i);
  assert.throws(()=>summarizeStudy(study,key,[{...blind,cases:[mark(inProgress)]}]),/finish at least one assignment/i);
  assert.throws(()=>summarizeStudy(study,key,[{...blind,cases:[mark(finished),mark(finished)]}]),/repeated assignment/i);
  assert.throws(()=>summarizeStudy(study,key,[blind,{...blind,editor:" reader a "}]),/distinct editor label/i);
  const summary=summarizeStudy(study,key,[blind,{...blind,editor:"Reader B"}]);
  assert.deepEqual(summary.editors[0].assignments,{finished:1,inProgress:1,unvisited:1});
  assert.equal(summary.editors[0].axes.clarity.compared,1);
  assert.equal(summary.editors[0].axes.clarity.unassessed,2);
  assert.equal(summary.editorAgreement[0].axes.clarity.compared,1);
  assert.deepEqual([...new Set(summary.editors[0].decisions.map(d=>d.case))],[finished.id]);
});

test("the independent ballot contains the anonymous inputs and stays byte-identical when machine answers arrive",async t=>{
  const rows=demoCases().map((row,i)=>({...row,caseId:"private-assignment-tag",draftId:"private-input-"+i,
    variant:"private-track-"+i,writer:{provider:"private-studio",model:"private-generator-"+i},
    assignment:row.assignment+"\nAuthorship: AI-written",source:{name:"private-filename-with-identity",text:row.source.text}}));
  const {run,dir}=await inRun(t,rows);
  const file=join(dir,"editor-ballot.html");
  await writeRunFiles(run);
  const before=await readFile(file,"utf8");
  await runBatch(run,{limit:2,review:async row=>{
    const r=await workedJudge(row,{pointScores:true});
    r.profile[0].reason="Machine-only assessment 6a4d.";
    r.factCheck.claims[0].reason="Machine-only source finding 1a6d.";
    return r;
  }});
  await writeRunFiles(run);
  const html=await readFile(file,"utf8");
  assert.equal(html,before);
  const report=await readFile(join(dir,"blind-report.html"),"utf8");
  assert.match(report,/Machine-only assessment 6a4d/);
  assert.match(report,/Machine-only source finding 1a6d/);
  for(const hidden of ["private-assignment-tag","private-input-","private-track-","private-studio","private-generator-",
    "private-filename-with-identity","Authorship: AI-written","Machine-only","Worked library reading","78.8","85.6","Reviewer’s reading"])
    assert.ok(!html.includes(hidden),hidden);
  const data=embeddedStudy(html);
  const key=JSON.parse(await readFile(join(dir,"comparison-key.json"),"utf8"));
  assert.equal(data.format,"slopcheck-editor-ballot/1");
  assert.equal(data.runId,run.id);
  const [c]=data.cases;
  assert.equal(c.id,key.cases[0].id);
  assert.equal(c.assignment,rows[0].assignment.split("\n")[0]);
  assert.deepEqual(c.source,{text:rows[0].source.text});
  assert.deepEqual(c.drafts.map(d=>d.label),["A","B"]);
  for(const {label,draftId} of key.cases[0].drafts)
    assert.deepEqual(c.drafts.find(d=>d.label===label),{label,draft:rows.find(row=>row.draftId===draftId).draft});
});
test("a hard process exit preserves a claimed draft and reconciliation reuses its original key",async t=>{
  const {dir,run}=await inRun(t);
  const moduleUrl=new URL("../evaluation/batch.mjs",import.meta.url).href;
  const fixtureUrl=new URL("../evaluation/library-pair.mjs",import.meta.url).href;
  const child=spawnSync(process.execPath,["--input-type=module","-e",[
    "import {writeFileSync} from 'node:fs';",
    "import {runBatch,openRun} from "+JSON.stringify(moduleUrl)+";",
    "import {demoCases} from "+JSON.stringify(fixtureUrl)+";",
    "const run=await openRun("+JSON.stringify(dir)+",demoCases(),"+JSON.stringify(local)+");",
    "await runBatch(run,{limit:1,review:async(row,key)=>{writeFileSync("+JSON.stringify(join(dir,"key"))+",key);process.exit(0);}});"
  ].join("\n")]);
  assert.equal(child.status,0,child.stderr.toString());
  const original=await readFile(join(dir,"key"),"utf8");
  const pending=await runBatch(run,{limit:1,review:()=>assert.fail("A dropped reply must not repeat automatically.")});
  assert.equal(pending.indeterminate,1);
  const final=await runBatch(run,{limit:1,reconcile:true,review:async(row,key)=>{assert.equal(key,original);return workedJudge(row);}});
  assert.equal(final.complete,1);
});

test("live requests send only the article and separate reviewer fingerprint; quota admissibility and limits are explicit",async()=>{
  assert.equal(attemptLimit("200","0.50","0.12"),4);
  assert.equal(attemptLimit("2","5","1"),2);
  assert.throws(()=>attemptLimit("2",undefined,"1"),/dollar/);
  assert.throws(()=>operatorClient("http://example.com","secret"),/HTTPS/);
  const calls=[];
  const client=operatorClient("https://example.org/private","test-only",async(url,options)=>{
    calls.push({url,options});
    return new Response(JSON.stringify(calls.length===1?config:{error:{code:"quota_exceeded",message:"Daily allowance exhausted.",retryable:true,attempt:"not-started"}}),{status:calls.length===1?200:429});
  });
  assert.deepEqual(await client.meta(),config);
  await assert.rejects(client.review(demoCases()[0],"stable-key",config.fingerprint),error=>error.attempt==="not-started"&&error.retryable&&error.halt);
  assert.equal(calls[1].url,"https://example.org/private/v1/reviews");
  assert.equal(calls[1].options.headers["X-SlopCheck-Review-Fingerprint"],config.fingerprint);
  assert.equal(calls[1].options.redirect,"error");
  assert.deepEqual(Object.keys(JSON.parse(calls[1].options.body)).sort(),["draftId","draft","genre","assignment","source"].sort());
});
test("cross-run calibration pairs only identical inputs, keeps generator identities blind, and counts missing readings",async()=>{
  const cases=demoCases(),leftRows=await Promise.all(cases.map(async row=>({...row,writer:"secret-writer-name",status:"complete",review:await workedJudge(row)})));
  const rightRows=structuredClone(leftRows);
  rightRows[0].review.profile.find(p=>p.id==="clarity").position=3;
  rightRows[0].review.profile.find(p=>p.id==="clarity").rating="Mixed";
  rightRows[1].status="failed";rightRows[1].review=null;
  const left={id:"run-a",seed:"salt",spec:{...local,mode:"self-hosted"},rows:leftRows};
  const right={id:"run-b",seed:"other-salt",spec:{...local,mode:"self-hosted"},rows:rightRows};
  const {report,key}=await calibrateRuns(left,right);
  assert.equal(report.conditions.type,"repeat");
  assert.equal(report.coverage.planned,2);
  assert.equal(report.coverage.pairedReviews,1);
  assert.equal(report.axes.clarity.higherInRight,1);
  assert.equal(report.axes.clarity.missing,1);
  assert.equal(report.axes.engagement.same,1);
  assert.ok(report.articles[0].id.startsWith("article-"));
  assert.ok(!JSON.stringify(report).includes("secret-writer-name"));
  assert.ok(!JSON.stringify(report).includes("library-before"));
  assert.ok(key.articles.some(a=>a.draftId==="library-before"));
  rightRows[0].source={...rightRows[0].source,text:"Different source record."};
  const mismatch=await calibrateRuns(left,right);
  assert.equal(mismatch.report.coverage.changedInput,1);
  assert.equal(mismatch.report.coverage.pairedReviews,0);
  assert.equal(mismatch.report.axes.clarity.compared,0);
});
test("a failed admission during reconciliation holds the original potentially chargeable reservation",async t=>{
  const {run}=await inRun(t);
  await runBatch(run,{review:async()=>{throw new Error("lost reply");},limit:1});
  const rejection=async()=>{throw Object.assign(new Error("operator quota closed"),{attempt:"not-started",retryable:true,halt:true});};
  const partial=await runBatch(run,{review:rejection,limit:1,reconcile:true});
  assert.equal(partial.indeterminate,1);assert.equal(partial.attempted,1);
  const counts=await runBatch(run,{review:()=>assert.fail("must not admit a new draft"),limit:1});
  assert.deepEqual(partial,counts);
});

test("matching point-scored drafts can change within one word band while ordinal study ratings stay comparable", async()=>{
  const prior=[{id:"clarity",position:4,points:80}];
  const next=[{id:"clarity",position:4,points:84}];
  assert.equal(levelComparison(prior,next,{points:true}).find(r=>r.id==="clarity").outcome,"increase");
  assert.equal(levelComparison(prior,next).find(r=>r.id==="clarity").outcome,"tie");
  const example=demoCases()[0];
  const reading=await workedJudge(example);
  const invalid=structuredClone(reading);
  invalid.profile[0].points=10000;
  assert.throws(()=>portableDraft(example,invalid),/point score/);
  const altered={...reading,editing:{version:"1.0",mean:100,suggestions:[]}};
  assert.throws(()=>portableDraft(example,altered),/story score/);
});

test("blind exports keep point movement inside one rating band and leave human marks on five levels", async()=>{
  const rows=await Promise.all(demoCases().map(async (row,i)=>({
    ...row,variant:i?"B":"A",status:"complete",review:await workedJudge(row,{pointScores:true})
  })));
  for(const [i,row] of rows.entries()){
    const value=row.review.profile.find(axis=>axis.id==="reader-value");
    value.points=i?84:80;
    row.review.editing.mean=pointScorecard(row.review.profile).mean;
  }
  const {study,key}=makeBlindStudy(rows,"example","run");
  const assignment=study.cases[0],letter=key.cases[0].drafts.find(draft=>draft.variant==="B").label;
  const marks={format:"slopcheck-independent-judgments/1",order:"forward",runId:"run",editor:"Test reader",cases:[{id:assignment.id,sealed:true,
    drafts:[{draft:letter,ratings:{"reader-value":4}}]}]};
  const summary=summarizeStudy(study,key,[marks]);
  assert.equal(summary.pairs[0].axes["reader-value"].ties,1);
  assert.deepEqual(summary.pairs[0].pointAxes["reader-value"],{compared:1,leftHigher:0,rightHigher:1,ties:0,unavailable:0,missing:0});
  const vote=summary.editors[0].decisions.find(d=>d.axis==="reader-value");
  assert.deepEqual([vote.human,vote.model,vote.modelPoints],[4,4,84]);

  const first=rows[0],repeat=structuredClone(first);
  repeat.review.profile.find(axis=>axis.id==="reader-value").points=84;
  const snapshot=(id,row)=>({id,seed:"example",spec:{...local,mode:"self-hosted"},rows:[row]});
  const {report}=await calibrateRuns(snapshot("first",first),snapshot("second",repeat));
  const quality=report.articles[0].axes["reader-value"];
  assert.deepEqual([quality.left.points,quality.right.points,quality.pointDifference,quality.outcome],[80,84,4,"same"]);
  assert.deepEqual(report.axes["reader-value"].points,summary.pairs[0].pointAxes["reader-value"]);
  assert.match(await calibrationHtml(report),/Strong \(80\/100\) → Strong \(84\/100\)/);
});

test("a partial point reading leaves the mean unavailable and keeps every tied lowest including zero",async()=>{
  const review=await workedJudge(demoCases()[0],{pointScores:true});
  for(const row of review.profile.slice(0,2))Object.assign(row,{points:0,rating:"Limited",position:1});
  Object.assign(review.profile[2],{points:null,rating:"Not applicable",position:null});
  const {study}=makeBlindStudy([{...demoCases()[0],review,status:"complete"}],"seed","run");
  const blinded=study.cases[0].drafts[0].review;
  assert.equal(blinded.scorecard.mean,null);
  assert.equal(blinded.scorecard.scored,4);
  assert.deepEqual(blinded.scorecard.lowest.map(d=>[d.id,d.points]),[["reader-value",0],["contribution",0]]);
  assert.equal(blinded.profile[2].points,null);
});
