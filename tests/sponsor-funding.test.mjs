import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {modelCatalog} from "../model-api.mjs";
import {onRequest} from "../functions/api/review.js";
import {sponsoredReview} from "../hosting/sponsored-review.mjs";

const address="https://editor.example.test/api/review";
const post=()=>new Request(address,{method:"POST",headers:{"Content-Type":"application/json","X-Turnstile-Token":"fictional-token"},body:JSON.stringify({draft:"The footbridge on Mill Street opens at noon."})});
const providerError=code=>Response.json({error:{code,type:"insufficient_quota",message:"An internal account reference that must not reach the reader."}},{status:429});

test("an identified sponsor spending limit gives a different result from brief model congestion",async()=>{
  for (const [provider,error,expected] of [
    ["openai","api_key_spend_limit_exceeded","sponsor_funding_paused"],
    ["openai","project_spend_limit_exceeded","sponsor_funding_paused"],
    ["openai","organization_spend_limit_exceeded","sponsor_funding_paused"],
    ["openai","organization_usage_limit_exceeded","sponsor_funding_paused"],
    ["openai","credit_balance_exhausted","sponsor_funding_paused"],
    ["openai","rate_limit_exceeded","reviewer_busy"],
    ["openai","insufficient_quota","reviewer_busy"],
    ["anthropic","api_key_spend_limit_exceeded","reviewer_busy"],
    ["google","credit_balance_exhausted","reviewer_busy"],
  ]) {
    const started=Date.now();
    const response=await sponsoredReview(post(),{provider,model:modelCatalog[provider].defaultModel,key:"test-only",reserve:()=>true,fetcher:()=>providerError(error)});
    assert.equal(response.status,429);
    const body=await response.json();assert.equal(body.code,expected,provider+"/"+error);
    assert.ok(!JSON.stringify(body).includes("internal account reference"));
    if (expected==="sponsor_funding_paused") {
      const expiry=Date.parse(body.fundingPausedUntil);
      assert.ok(expiry>=started+300000 && expiry<=Date.now()+300000);
      assert.equal(body.fundingPausedUntil,new Date(expiry).toISOString());
      assert.deepEqual(Object.keys(body).sort(),["code","error","fundingPausedUntil"]);
      assert.ok(!JSON.stringify(body).includes(error));
    } else assert.equal(body.fundingPausedUntil,undefined);
  }
});

test("arbitrary messages, error types and non-429 statuses cannot mark a sponsor as unfunded",async()=>{
  for(const [status,raw,expected] of [
    [429,{error:{type:"api_key_spend_limit_exceeded",message:"credit_balance_exhausted"}},"reviewer_busy"],
    [429,{error:{code:{code:"credit_balance_exhausted"}}},"reviewer_busy"],
    [429,"api_key_spend_limit_exceeded","reviewer_busy"],
    [503,{error:{code:"credit_balance_exhausted"}},undefined],
  ]){
    const fetcher=()=>new Response(typeof raw==="string"?raw:JSON.stringify(raw),{status});
    const response=await sponsoredReview(post(),{provider:"openai",model:modelCatalog.openai.defaultModel,key:"test-only",reserve:()=>true,fetcher});
    const body=await response.json();
    assert.equal(response.status,status===429?429:502);
    assert.equal(body.code,expected);assert.equal(body.fundingPausedUntil,undefined);
  }
});

function site(t,reviewer) {
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec(readFileSync(new URL("../hosting/quota.sql",import.meta.url),"utf8"));
  const binding={prepare:sql=>({bind:(...args)=>({first:()=>db.prepare(sql).get(...args)})})};
  const kv=new Map(), writes=[];
  const config={STORY_REVIEW_REVIEW_PROVIDER:"openai",STORY_REVIEW_REVIEW_KEY:"fixture",STORY_REVIEW_SITE_KEY:"fixture-site",TURNSTILE_SECRET_KEY:"fixture-secret",STORY_REVIEW_DAILY_LIMIT:"1000",STORY_REVIEW_REVIEW_DB:binding,
    STORY_REVIEW_KV:{get:async k=>kv.get(k)??null,put:async(k,v,options)=>{writes.push([k,v,options]);kv.set(k,v);}}};
  const calls={models:0,challenges:0};
  t.mock.method(globalThis,"fetch",async url=>{
    if(String(url).includes("challenges.cloudflare.com")){calls.challenges++;return Response.json({success:true});}
    assert.equal(url,"https://api.openai.com/v1/chat/completions");return reviewer(++calls.models);
  });
  const get=async(env=config)=>{
    const response=await onRequest({request:new Request(address),env});
    assert.equal(response.status,200);assert.equal(response.headers.get("Cache-Control"),"no-store");
    return response.json();
  };
  const submit=(env=config)=>onRequest({request:post(),env});
  return {get,submit,kv,writes,config,calls};
}
const success=()=>Response.json({choices:[{message:{content:"a reading"}}]});

test("new public visitors can see a confirmed funding pause while daily slots remain, and recovery takes no automatic review",async t=>{
  let now=Date.parse("2026-05-12T08:00:00Z");t.mock.method(Date,"now",()=>now);
  let blocked=true;
  const {get,submit,writes,config,calls}=site(t,()=>blocked?providerError("api_key_spend_limit_exceeded"):success());
  assert.equal((await get()).allowance.remaining,1000);
  const rejection=await(await submit()).json();assert.equal(rejection.code,"sponsor_funding_paused");
  const pause=await get();assert.equal(pause.allowance.remaining,999);
  assert.equal(Date.parse(pause.fundingPausedUntil),now+300000);
  assert.equal(pause.fundingPausedUntil,rejection.fundingPausedUntil);
  const unavailableCounter={prepare(){throw new Error("private accounting error");}};
  const unreadable=await get({...config,STORY_REVIEW_REVIEW_DB:unavailableCounter});
  assert.equal(unreadable.allowance.remaining,null);assert.equal(unreadable.fundingPausedUntil,pause.fundingPausedUntil);
  assert.equal((await get({...config,STORY_REVIEW_USAGE_SCOPE:"partner"})).fundingPausedUntil,undefined);
  assert.equal((await get({...config,STORY_REVIEW_REVIEW_PROVIDER:"anthropic"})).fundingPausedUntil,undefined);
  assert.equal((await(await submit()).json()).code,"sponsor_funding_paused");
  assert.deepEqual([calls.models,calls.challenges,writes.length],[1,1,1]);
  const [key,value,options]=writes[0];
  assert.ok(key.includes("public") && key.includes("openai"));assert.equal(value,pause.fundingPausedUntil);
  assert.equal(options.expirationTtl,300);assert.doesNotMatch(JSON.stringify(writes),/Mill Street|fixture|account reference|limit_exceeded/);
  now=Date.parse(pause.fundingPausedUntil)+1000;blocked=false;
  assert.equal((await get()).fundingPausedUntil,undefined);assert.equal(calls.models,1);
  assert.equal((await submit()).status,200);assert.equal(calls.models,2);
  assert.equal((await get()).allowance.remaining,998);
});

test("a public visitor can explicitly retry after ordinary rate limiting without a stored funding pause",async t=>{
  const {get,submit,calls,writes}=site(t,n=>n===1?providerError("rate_limit_exceeded"):success());
  const busy=await submit();assert.equal(busy.status,429);assert.equal((await busy.json()).code,"reviewer_busy");
  const status=await get();assert.equal(status.fundingPausedUntil,undefined);assert.equal(status.allowance.remaining,999);
  assert.equal((await submit()).status,200);
  assert.deepEqual([calls.models,calls.challenges,writes.length],[2,2,0]);
});

test("missing or failed advisory storage leaves the confirmed response and actual allowance intact",async t=>{
  const {get,submit,config,calls}=site(t,()=>providerError("credit_balance_exhausted"));
  const broken=async()=>{throw new Error("private storage error");};
  for(const [index,kv] of [undefined,{get:broken,put:broken},{get:async()=>null,put:broken}].entries()){
    const env={...config,STORY_REVIEW_KV:kv};
    const rejection=await submit(env);assert.equal(rejection.status,429);
    const body=await rejection.json();assert.equal(body.code,"sponsor_funding_paused");assert.ok(Date.parse(body.fundingPausedUntil)>Date.now());
    const status=await get(env);assert.equal(status.fundingPausedUntil,undefined);assert.equal(status.allowance.remaining,999-index);
    assert.doesNotMatch(JSON.stringify([body,status]),/private storage error|internal account reference|credit_balance_exhausted/);
  }
  assert.equal(calls.models,3);
});

test("corrupt or stale advisory data neither fabricates a pause nor consumes a daily slot",async t=>{
  const {get,submit,config,calls}=site(t,success);
  for(const value of ["bad date",{},new Date(Date.now()-1000).toISOString(),new Date(Date.now()+86400000).toISOString()]){
    const env={...config,STORY_REVIEW_KV:{get:async()=>value}};
    const status=await get(env);assert.equal(status.fundingPausedUntil,undefined);assert.equal(status.allowance.remaining,1000);
  }
  assert.equal(calls.models,0);
  const exhausted={...config,STORY_REVIEW_DAILY_LIMIT:"1"};
  assert.equal((await submit(exhausted)).status,200);
  assert.equal((await(await submit(exhausted)).json()).code,"daily_allowance_exhausted");
  assert.equal((await get(exhausted)).allowance.remaining,0);assert.equal(calls.models,1);
});

test("a confirmed denial stops simultaneous new submissions even if an already admitted review finishes",async t=>{
  let started,finish;
  const admitted=new Promise(resolve=>{started=resolve;});
  const held=new Promise(resolve=>{finish=resolve;});
  const {get,submit,calls,writes}=site(t,async n=>{
    if(n===1){started();await held;return success();}
    return providerError("project_spend_limit_exceeded");
  });
  const first=submit();await admitted;
  try{
    assert.equal((await(await submit()).json()).code,"sponsor_funding_paused");
    const blocked=await Promise.all(Array.from({length:8},async()=>(await submit()).json()));
    assert.ok(blocked.every(body=>body.code==="sponsor_funding_paused"));
  }finally{finish();}
  assert.equal((await first).status,200);
  const status=await get();assert.equal(status.allowance.remaining,998);assert.ok(Date.parse(status.fundingPausedUntil)>Date.now());
  assert.deepEqual([calls.models,calls.challenges,writes.length],[2,2,1]);
});

test("a funding pause and the day's spent review survive switching operator variable and binding names", async t => {
  const {get,submit,config,calls}=site(t,()=>providerError("credit_balance_exhausted"));
  const previous=Object.fromEntries(Object.entries(config).map(([key,value]) =>
    [key.replace(/^STORY_REVIEW_/,"SLOPCHECK_"),value]));
  const before=await get(previous);
  assert.equal(before.allowance.remaining,1000);
  assert.equal((await submit(previous)).status,429);
  const during=await get({...previous,...config});
  const after=await get(config);
  assert.equal(after.allowance.remaining,999);
  assert.equal(after.fundingPausedUntil,during.fundingPausedUntil);
  assert.ok(after.fundingPausedUntil);
  assert.equal((await submit({...config,SLOPCHECK_DAILY_LIMIT:"2000"})).status,503);
  assert.equal((await submit({...config,SLOPCHECK_KV:{}})).status,503);
  assert.deepEqual(calls,{models:1,challenges:1});
});
