import { installationSettings } from "../hosting/installation-settings.mjs";
import {DatabaseSync} from "node:sqlite";
import {writeFileSync,renameSync} from "node:fs";
import {randomUUID, createHash, randomBytes} from "node:crypto";
import {mkdir, open, readFile, rename, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";

import {inputDigest, reviewInput, reviewMetadata, sha256} from "../review-contract.mjs";
import {portableDraft} from "../comparison-core.mjs";
import {demoCases, workedJudge, workedReviewer} from "./library-pair.mjs";
import {makeBlindStudy, summarizeStudy, variantLabels} from "./study.mjs";
import {loadReportAssets,composeReport,composeBallot} from "./report.mjs";

export function requestFor(row) {
  const input={draftId:row.draftId, draft:row.draft, genre:row.genre || "Auto"};
  if(row.assignment != null) input.assignment=row.assignment;
  if(row.question !== undefined) input.question=row.question;
  if(row.excerpt !== undefined) input.excerpt=row.excerpt;
  if(row.coverage !== undefined) input.coverage=row.coverage;
  if(row.source != null) input.source=row.source;
  if(row.sources != null) input.sources=row.sources;
  return input;
}
function sorted(value) {
  if(Array.isArray(value)) return value.map(sorted);
  if(value && typeof value==="object") return Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])]));
  return value;
}
function hash(value) {return createHash("sha256").update(JSON.stringify(sorted(value))).digest("hex");}
const validId = value => typeof value==="string" && value.trim() && value.length<=160;
const fields=new Set(["caseId","draftId","draft","genre","source","sources","assignment","question","excerpt","coverage","writer","variant"]);
function validatedRows(rows) {
  if(!Array.isArray(rows)||!rows.length) throw new Error("The JSONL input must contain at least one draft.");
  const ids=new Set(),assignments=new Map(),byCase=new Map();
  const normalized=rows.map((row,i)=>{
    if(!row || Object.keys(row).some(k=>!fields.has(k)) || !validId(row.caseId) || !validId(row.draftId) ||
        (row.variant!=null && !validId(row.variant)))
      throw new Error("Check the caseId, draftId and field names on input row "+(i+1)+".");
    if(ids.has(row.draftId)) throw new Error("Duplicate draftId on input row "+(i+1)+".");
    ids.add(row.draftId);
    const input=reviewInput(requestFor(row));
    const assignment=hash([input.assignment??"",input.question??null,input.genre,input.sources??input.source??null,Boolean(input.excerpt),input.coverage??null]);
    if(assignments.has(row.caseId)&&assignments.get(row.caseId)!==assignment)
      throw new Error("Drafts in case "+row.caseId+" differ in assignment, editorial question, genre, source record, page material or excerpt status.");
    assignments.set(row.caseId,assignment);
    if(row.writer!=null && !(validId(row.writer) || typeof row.writer==="object" && validId(row.writer.provider) && validId(row.writer.model)))
      throw new Error("A writer must be a label or an object describing its provider and model.");
    if(!byCase.has(row.caseId))byCase.set(row.caseId,[]);
    byCase.get(row.caseId).push(row);
    return {...input,caseId:row.caseId,writer:row.writer??null,variant:row.variant??null};
  });
  for(const entries of byCase.values())variantLabels(entries);
  return normalized;
}
function transaction(db,action) {
  db.exec("BEGIN IMMEDIATE");
  try {const value=action(); db.exec("COMMIT");return value;}
  catch(error){db.exec("ROLLBACK");throw error;}
}
export async function openRun(dir, input, spec) {
  const rows=validatedRows(input);
  if(!spec?.mode || !spec.config?.fingerprint) throw new Error("The reviewer did not identify its configuration.");
  await mkdir(dir,{recursive:true,mode:0o700});
  const path=join(dir,"run.sqlite");
  const file=await open(path,"a",0o600);await file.close();
  const db=new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS jobs (ordinal INTEGER PRIMARY KEY, draft_id TEXT UNIQUE NOT NULL,input TEXT NOT NULL," +
      "status TEXT NOT NULL DEFAULT 'pending', reserved INTEGER NOT NULL DEFAULT 0, dispatches INTEGER NOT NULL DEFAULT 0," +
      "owner TEXT, result TEXT, error TEXT);");
    const meta=db.prepare("SELECT value FROM meta WHERE key=?");
    const manifest=hash([...rows].sort((a,b)=>a.draftId<b.draftId?-1:1));
    const definition=hash(spec);
    transaction(db,()=>{
      if(meta.get("manifest")){
        if(meta.get("manifest").value!==manifest) throw new Error("Input manifest differs from this run. Use a new output directory.");
        if(meta.get("configuration").value!==definition) throw new Error("Reviewer configuration differs from this run. Use a new output directory.");
      } else {
        const put=db.prepare("INSERT INTO meta VALUES (?,?)");
        for(const [k,v] of [["manifest",manifest],["configuration",definition],["id",randomUUID()],
          ["seed",randomBytes(24).toString("hex")],["spec",JSON.stringify(spec)]]) put.run(k,v);
        const insert=db.prepare("INSERT INTO jobs (ordinal,draft_id,input) VALUES (?,?,?)");
        rows.forEach((row,i)=>insert.run(i,row.draftId,JSON.stringify(row)));
      }
    });
    return {dir,db,id:meta.get("id").value,seed:meta.get("seed").value,spec,snapshot:()=>jobRows(db),close:()=>db.close()};
  } catch (error){db.close();throw error;}
}
function jobRows(db) {
  return db.prepare("SELECT * FROM jobs ORDER BY ordinal").all().map(job=>({
    ...JSON.parse(job.input),status:job.status,attempted:!!job.reserved,dispatches:job.dispatches,
    review:job.result?JSON.parse(job.result):null,error:job.error?JSON.parse(job.error):null
  }));
}
export function readRunSnapshot(dir) {
  const db=new DatabaseSync(join(dir,"run.sqlite"),{readOnly:true});
  try {
    db.exec("BEGIN");
    const meta=Object.fromEntries(db.prepare("SELECT key,value FROM meta").all().map(row=>[row.key,row.value]));
    return {id:meta.id,seed:meta.seed,spec:JSON.parse(meta.spec),rows:jobRows(db)};
  }finally{db.close();}
}
function getCounts(db) {
  const counts={total:0,attempted:0,complete:0,pending:0,indeterminate:0,failed:0,deferred:0};
  for(const row of db.prepare("SELECT status,count(*) AS n,sum(reserved) AS charged FROM jobs GROUP BY status").all()){
    counts[row.status==="running"?"indeterminate":row.status]+=row.n;
    counts.total+=row.n;counts.attempted+=row.charged;
  }
  return counts;
}

export async function runBatch(run,{review,limit,concurrency=1,reconcile=false,signal,onResult}={}) {
  if(!Number.isSafeInteger(limit)||limit<0) throw new Error("Set a whole-run attempt limit of zero or more.");
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>16) throw new Error("Concurrency must be between 1 and 16.");
  const db=run.db, owner=randomUUID();
  // Snapshot eligible work once. A busy provider is tried at most once per item per invocation.
  const eligible=db.prepare("SELECT draft_id,status FROM jobs ORDER BY ordinal").all()
    .filter(r=>["pending","deferred"].includes(r.status) || reconcile && ["running","indeterminate"].includes(r.status));
  let cursor=0,halt=false;
  const reserve=db.prepare("UPDATE jobs SET status='running',reserved=1,dispatches=dispatches+1,owner=?,error=NULL WHERE draft_id=?");
  const byId=db.prepare("SELECT * FROM jobs WHERE draft_id=?");
  const spend=db.prepare("SELECT coalesce(sum(reserved),0) AS n FROM jobs");
  const finish=db.prepare("UPDATE jobs SET status=?,error=?,reserved=?,owner=NULL WHERE draft_id=? AND owner=?");
  const complete=db.prepare("UPDATE jobs SET status='complete',result=?,error=NULL,owner=NULL WHERE draft_id=? AND status!='complete'");
  async function worker() {
    while(!halt && !signal?.aborted && cursor<eligible.length) {
      const entry=eligible[cursor++];
      const job=transaction(db,()=>{
        const current=byId.get(entry.draft_id);
        // A finished response is immutable. A reconcile must use the same request key.
        if(current.status!==entry.status || current.status==="running" && current.owner===owner) return null;
        if(!current.reserved && spend.get().n>=limit) return null;
        reserve.run(owner,entry.draft_id); return current;
      });
      if(!job) continue;
      const row=JSON.parse(job.input);
      const key="slopcheck-"+hash([run.id,row.draftId]);
      let result, failure;
      try {
        result=await review(row,key);
        if(result.draftId!==row.draftId || result.inputHash!==await inputDigest(requestFor(row)) ||
            result.draftHash!==await sha256(row.draft)) throw Object.assign(new Error("Review identity does not match the requested draft."),{indeterminate:true});
        if(result.fingerprint!==run.spec.config.fingerprint) throw Object.assign(new Error("Reviewer configuration changed during this run."),{indeterminate:true,halt:true});
        portableDraft(row,result);
      } catch(error) {failure=error;}
      if(failure) {
        const attempt=failure.attempt??"unknown";
        // A refused reconciliation says nothing about the earlier charge whose response was lost.
        const priorUnknown=job.reserved===1 && ["running","indeterminate"].includes(job.status);
        const unresolved=attempt==="unknown" || priorUnknown && attempt==="not-started";
        const state=unresolved?"indeterminate":attempt==="not-started"&&failure.retryable?"deferred":"failed";
        const detail={message:String(failure.message??"Review failed."),code:failure.code??"review_error",attempt:unresolved?"unknown":attempt};
        if(finish.run(state,JSON.stringify(detail),attempt==="not-started"&&!priorUnknown?0:1,row.draftId,owner).changes)
          onResult?.({caseId:row.caseId,draftId:row.draftId,status:state,error:detail,review:null});
        if(failure.halt)halt=true;
      } else if(complete.run(JSON.stringify(result),row.draftId).changes){
        onResult?.({caseId:row.caseId,draftId:row.draftId,status:"complete",error:null,review:result});
      }
    }
  }
  await Promise.all(Array.from({length:concurrency},worker));
  return getCounts(db);
}

async function atomicFile(path, data) {
  const tmp=path+"."+randomUUID()+".tmp";
  await writeFile(tmp,data,{mode:0o600,flag:"wx"});
  await rename(tmp,path);
}
export async function writeRunFiles(run) {
  const assets=await loadReportAssets();
  // Serialize snapshots with other writers. A slow older export cannot replace a later completed one.
  transaction(run.db,()=>{
    const rows=run.snapshot(), {study,key}=makeBlindStudy(rows,run.seed,run.id);
    const jsonl=rows.map(row=>JSON.stringify({caseId:row.caseId,draftId:row.draftId,writer:row.writer,variant:row.variant,
      status:row.status==="running"?"indeterminate":row.status,error:row.error,review:row.review})).join("\n")+"\n";
    const files=[["reviews.jsonl",jsonl],["comparison-key.json",JSON.stringify(key,null,2)+"\n"],
      ["editor-ballot.html",composeBallot(study,assets)],
      ["editor-ballot-reverse.html",composeBallot(study,assets,"reverse")],
      ["blind-report.html",composeReport(study,assets)],
      ["summary.json",JSON.stringify(summarizeStudy(study,key,[]),null,2)+"\n"]];
    for(const [name,data] of files){
      const target=join(run.dir,name),tmp=target+"."+randomUUID()+".tmp";
      writeFileSync(tmp,data,{mode:0o600,flag:"wx"});renameSync(tmp,target);
    }
  });
}
const help = [
  "Synthesis Story Review article evaluations",
  "  node evaluation/batch.mjs demo --out RUN",
  "  node evaluation/batch.mjs run --input articles.jsonl --out RUN --base https://your-host --max-attempts N",
  "  node evaluation/batch.mjs summarize --out RUN --judgments editor-one.json --judgments editor-two.json",
  "  node evaluation/batch.mjs report --out RUN",
  "  --concurrency 1..16  --budget-usd N --max-review-usd N  --timeout-seconds N  --reconcile  --stream",
  "Set STORY_REVIEW_API_TOKEN in the environment for a live run. See evaluation/README.md."
].join("\n");
function integer(value,label,min=0) {
  if(!/^\d+$/.test(value||"") || !Number.isSafeInteger(Number(value)) || Number(value)<min) throw new Error("Enter a whole number for "+label+".");
  return Number(value);
}
function micros(value) {
  const match=/^(\d+)(?:\.(\d{1,6}))?$/.exec(value||"");
  if(!match) throw new Error("Enter dollar amounts with at most six decimal places.");
  const n=Number(match[1])*1e6+Number((match[2]||"").padEnd(6,"0"));
  if(!Number.isSafeInteger(n)||n<=0) throw new Error("Use positive, finite dollar amounts.");
  return n;
}
export function attemptLimit(attempts,budget,ceiling) {
  const max=integer(attempts,"--max-attempts");
  if(budget==null && ceiling==null)return max;
  return Math.min(max,Math.floor(micros(budget)/micros(ceiling)));
}
export function operatorClient(address,token,fetcher=fetch,timeoutMs=360000) {
  let base;
  try {base=new URL(address);} catch {throw new Error("Supply the installation's absolute base URL.");}
  if(!token || base.username || base.password || base.search || base.hash ||
      base.protocol!=="https:" && !(base.protocol==="http:" && ["localhost","127.0.0.1","[::1]"].includes(base.hostname)))
    throw new Error("Use HTTPS for a remote host, or HTTP on loopback. Set STORY_REVIEW_API_TOKEN.");
  const endpoint=base.href.replace(/\/$/,"")+"/v1/reviews";
  async function request(url,options) {
    const res=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(timeoutMs)});
    if(res.ok) return res.json();
    const body=await res.json().catch(()=>({}));
    const detail=body.error||{}, err=new Error(typeof detail.message==="string"?detail.message:"The review service returned HTTP "+res.status+".");
    Object.assign(err,{code:typeof detail.code==="string"?detail.code:"http_"+res.status,
      attempt:detail.attempt??"unknown",retryable:!!detail.retryable,
      halt:[401,403,404,412,429].includes(res.status)});
    throw err;
  }
  const auth={Authorization:"Bearer "+token}, route=endpoint+"/meta";
  return {base:base.href,meta:()=>request(route,{headers:auth}),review:(row,key,fingerprint)=>request(endpoint,{
    method:"POST",headers:{...auth,"Content-Type":"application/json","Idempotency-Key":key,"X-SlopCheck-Review-Fingerprint":fingerprint},
    body:JSON.stringify(requestFor(row))})};
}
async function loadLines(path) {
  const text=await readFile(path,"utf8");
  return text.split(/\r?\n/).flatMap((line,i)=>{
    if(!line.trim())return [];
    try{return [JSON.parse(line)];}catch{throw new Error("Invalid JSON on input line "+(i+1)+".");}
  });
}
async function readExisting(dir) {
  const db=new DatabaseSync(join(dir,"run.sqlite"),{readOnly:true});
  try {return {spec:JSON.parse(db.prepare("SELECT value FROM meta WHERE key='spec'").get().value),
    rows:db.prepare("SELECT input FROM jobs ORDER BY ordinal").all().map(r=>JSON.parse(r.input))};}
  finally {db.close();}
}

export async function main(argv) {
  if(!argv.length||["help","--help","-h"].includes(argv[0])) {console.log(help);return;}
  const [command,...args]=argv;
  const {values:o}=parseArgs({args,options:{input:{type:"string"},out:{type:"string"},base:{type:"string"},
    "max-attempts":{type:"string"},"budget-usd":{type:"string"},"max-review-usd":{type:"string"},concurrency:{type:"string"},
    reconcile:{type:"boolean"},stream:{type:"boolean"},"timeout-seconds":{type:"string"},judgments:{type:"string",multiple:true}}});
  if(!o.out) throw new Error("Supply --out with a dedicated run directory.");
  const dir=resolve(o.out);
  if(command==="summarize"||command==="report") {
    const existing=await readExisting(dir),run=await openRun(dir,existing.rows,existing.spec);
    try {
      await writeRunFiles(run);
      if(command==="summarize"){
        const {study,key}=makeBlindStudy(run.snapshot(),run.seed,run.id);
        const ballots=await Promise.all((o.judgments||[]).map(async file=>JSON.parse(await readFile(file,"utf8"))));
        const out=summarizeStudy(study,key,ballots);
        await atomicFile(join(dir,"editor-summary.json"),JSON.stringify(out,null,2)+"\n");
      }
      console.log("Wrote the report in "+dir);
    } finally{run.close();}
    return;
  }
  let rows,spec,review,limit;
  if(command==="demo"){
    rows=demoCases();spec={mode:"worked",exampleRevision:"point-scored-library",config:await reviewMetadata(workedReviewer)};
    review=row=>workedJudge(row,{pointScores:true});limit=rows.length;
  }else if(command==="run"){
    if(!o.input) throw new Error("Supply --input with the JSONL manifest.");
    limit=attemptLimit(o["max-attempts"],o["budget-usd"],o["max-review-usd"]);
    rows=await loadLines(o.input);validatedRows(rows);
    const seconds=integer(o["timeout-seconds"]??"360","--timeout-seconds",1);
    if(seconds>3600)throw new Error("Set a request timeout of up to one hour.");
    const client=operatorClient(o.base,installationSettings(process.env).STORY_REVIEW_API_TOKEN,fetch,seconds*1000);
    const config=await client.meta();
    spec={mode:"self-hosted",base:client.base,config};review=(row,key)=>client.review(row,key,config.fingerprint);
  }else throw new Error("Unknown command. "+help);
  const concurrency=integer(o.concurrency??"1","--concurrency",1);
  const run=await openRun(dir,rows,spec);
  if(command==="demo") await atomicFile(join(dir,"input.jsonl"),rows.map(r=>JSON.stringify(r)).join("\n")+"\n");
  const controller=new AbortController(),stop=()=>controller.abort();
  process.once("SIGINT",stop);process.once("SIGTERM",stop);
  try{
    const counts=await runBatch(run,{review,limit,concurrency,reconcile:o.reconcile,signal:controller.signal,
      onResult:o.stream?row=>console.log(JSON.stringify(row)):undefined});
    await writeRunFiles(run);
    const log=o.stream?console.error:console.log;
    log(JSON.stringify(counts));
    log("Independent ballots in two reading orders: "+join(dir,"editor-ballot.html")+" and "+join(dir,"editor-ballot-reverse.html"));
    log("Coordinator comparison: "+join(dir,"blind-report.html"));
    if(counts.complete<counts.total) process.exitCode=2;
  } finally{process.off("SIGINT",stop);process.off("SIGTERM",stop);run.close();}
  if(command==="demo") (o.stream?console.error:console.log)("Worked editorial example. No provider was called.");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
