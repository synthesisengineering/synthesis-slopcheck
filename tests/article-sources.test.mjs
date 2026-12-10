import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { previewArticle } from "../article-input/import.mjs";
import { articleSources } from "../hosting/article-sources.mjs";
import { validSourceRequest, validSourceResult } from "../hosting/article-source-protocol.mjs";
import { sponsoredReview } from "../hosting/sponsored-review.mjs";
import { modelCatalog } from "../model-api.mjs";

const story = "https://news.example.org/stories/42";
const outside = "https://other.example.org/walking";
const version = "1.0.0";
const operator = {authority:"iap",subject:"editor-id"};
const reviewer = {provider:"ollama",model:"fixture"};
const route = {id:"desk",version,hosts:["news.example.org","paper.example.org"],pathPrefixes:["/stories"],
  endpoint:"https://publisher.example.org/v1/articles/resolve",auth:{type:"bearer-env",env:"DESK_SOURCE_TOKEN"},identity:"required"};
const env = {STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET:randomBytes(32).toString("base64url"),
  DESK_SOURCE_TOKEN:randomBytes(32).toString("base64url")};
const success = {version:1,adapterVersion:version,status:"ok",article:{canonicalUrl:story,
  title:"Evening ferry",publication:"Example Gazette",sourceId:"42",revision:"3",edition:"County",
  completeness:"complete",blocks:[{kind:"heading",text:"Last sailing"},{kind:"quote",text:"“I took the ferry.”"},
    {kind:"list-item",text:"Dock Street"},{kind:"list-item",text:"2. Quay Road"},{kind:"caption",text:"A skiff at dusk."},
    {kind:"paragraph",text:"The last ferry leaves at six."}]},rights:{reviewers:[reviewer],notice:"Cleared for the desk reviewer."}};
function fixture({adapters=[route],result=success,sourceEnv=env,extra={}}={}) {
  const calls=[];
  let reply=result;
  const sources=articleSources({version:1,adapters},{env:sourceEnv,fetcher:async (endpoint,options)=>{
    calls.push({endpoint,options,payload:JSON.parse(options.body)});
    return reply instanceof Response ? reply : Response.json(reply);
  },...extra});
  return {sources,calls,set:value=>{reply=value;}};
}
const outcome = code => error => error.code === code;

test("a managed story offers reporting links only for words in the supplied edition", async () => {
  const text = "The board minutes give the time of the last sailing.";
  const article = {...success.article,blocks:[{kind:"paragraph",text}]};
  const minutes = {url:"https://example.org/minutes",label:"board minutes"};
  const links = [minutes,{url:"/records/sailing",label:"last sailing"},
    {url:"https://example.org/appendix",label:"absent appendix"},
    {url:"#top",label:"time"},{url:"mailto:desk@example.org",label:"give"}];
  const {sources,calls,set} = fixture({result:{...success,article}});
  const withoutLinks = await sources.preview(new URL(story),operator);
  assert.equal(withoutLinks.links,undefined);
  set({...success,article:{...article,links}});
  const withLinks = await sources.preview(new URL(story),operator);
  assert.deepEqual(withLinks.links,[minutes,{url:"https://news.example.org/records/sailing",label:"last sailing"}]);
  assert.equal(withLinks.text,withoutLinks.text);
  assert.equal(withLinks.publisher.links,undefined);
  assert.deepEqual(calls.map(call=>call.payload.purpose),["preview","preview"]);
  assert.deepEqual(await sources.authorizeReview(withLinks.publisher.receipt,operator,reviewer),{excerpt:false});
});

test("a publisher-owned URL is resolved at its original or redirected address", async () => {
  const visited = [];
  const preview = {title:"Evening ferry",text:"The last ferry leaves at six."};
  const resolve = async url => url.href === story ? preview : null;
  const publicPage = async url => {
    visited.push(url.href);
    if (url.href === outside) return Response.redirect(story,302);
    return new Response("Page unavailable",{status:404});
  };
  assert.deepEqual(await previewArticle(story,publicPage,undefined,resolve),preview);
  assert.deepEqual(visited,[]);
  assert.deepEqual(await previewArticle(outside,publicPage,undefined,resolve),preview);
  assert.deepEqual(visited,[outside]);
});

test("a verified employee receives ordered blocks from the pinned edition; paste and unrelated URLs do not contact it", async () => {
  const {sources,calls}=fixture();
  assert.equal(await sources.preview(new URL(outside),operator),null);
  await assert.rejects(sources.preview(new URL(story),null),outcome("publisher_access"));
  assert.equal(calls.length,0);
  const imported = await sources.preview(new URL(story),{...operator,email:"private@example.org"});
  assert.equal(imported.text,"Last sailing\n\n“I took the ferry.”\n\n• Dock Street\n2. Quay Road\n\nCaption: A skiff at dusk.\n\nThe last ferry leaves at six.");
  assert.equal(imported.publisher.edition,"County");
  assert.equal(imported.url,story);
  assert.equal(imported.publisher.revision,"3");
  assert.equal(imported.warning,"");
  assert.equal(calls[0].endpoint,route.endpoint);
  assert.deepEqual(calls[0].payload,{version:1,adapterVersion:version,purpose:"preview",url:story,principal:operator});
  assert.equal(calls[0].options.headers.Authorization,"Bearer "+env.DESK_SOURCE_TOKEN);
  assert.equal(calls[0].options.credentials,"omit");
  assert.equal(calls[0].options.redirect,"error");
  assert.ok(validSourceRequest(calls[0].payload));
  assert.ok(validSourceResult(success));
  assert.equal(JSON.stringify(imported).includes(env.DESK_SOURCE_TOKEN),false);
});

test("the actual reviewer is checked against fresh rights and edition before consumption", async () => {
  const {sources,calls,set}=fixture();
  const preview = await sources.preview(new URL(story),operator);
  const receipt = preview.publisher.receipt;
  await assert.rejects(sources.authorizeReview(receipt,{...operator,subject:"different-editor"},reviewer),outcome("publisher_access"));
  assert.equal(calls.length,1);
  assert.deepEqual(await sources.authorizeReview(receipt,operator,reviewer),{excerpt:false});
  assert.deepEqual(calls.at(-1).payload,{version:1,adapterVersion:version,purpose:"review",url:story,principal:operator,reviewer});
  await assert.rejects(sources.authorizeReview(receipt,operator,{provider:"openai",model:"another-model"}),outcome("publisher_reviewer_denied"));
  set({...success,article:{...success.article,revision:"4"}});
  await assert.rejects(sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_changed"));
  set({...success,article:{...success.article,blocks:[{kind:"paragraph",text:"A corrected ending."}]}});
  await assert.rejects(sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_changed"));
  set({version:1,adapterVersion:version,status:"withdrawn"});
  await assert.rejects(sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_access"));
  set({...success,rights:{reviewers:[]}});
  await assert.rejects(sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_reviewer_denied"));
});

test("the publisher contract accepts the exact provider selected by each installed reviewer", async () => {
  const targets = Object.entries(modelCatalog).map(([provider,settings])=>({provider,model:settings.defaultModel}));
  for (const target of [...targets,reviewer]) {
    const result = {...success,rights:{reviewers:[{provider:target.provider,model:"*"}]}};
    assert.ok(validSourceResult(result),target.provider+" rights");
    const {sources,calls}=fixture({result});
    const preview = await sources.preview(new URL(story),operator);
    assert.deepEqual(await sources.authorizeReview(preview.publisher.receipt,operator,target),{excerpt:false});
    assert.deepEqual(calls.at(-1).payload.reviewer,target);
  }
});

test("a declared missing ending stays an excerpt; an unknown ending stays distinct", async () => {
  for (const completeness of ["partial","unknown"]) {
    const {sources} = fixture({result:{...success,article:{...success.article,completeness,missing:["Check the ending."]}}});
    const preview = await sources.preview(new URL(story),operator);
    assert.equal(preview.excerpt,true);
    assert.equal(preview.knownIncomplete,completeness==="partial" ? true : undefined);
    assert.deepEqual(preview.publisher.missing,["Check the ending."]);
    assert.deepEqual(await sources.authorizeReview(preview.publisher.receipt,operator,reviewer),{excerpt:true});
  }
});

test("disabled, denied, withdrawn, absent and unavailable matches remain owned", async () => {
  const {sources,calls,set} = fixture();
  let publicRequests = 0;
  const publicPage = async () => { publicRequests++; return Response.redirect(story); };
  for (const status of ["denied","withdrawn","not_found","unavailable"]) {
    set({version:1,adapterVersion:version,status});
    await assert.rejects(previewArticle(story,publicPage,undefined,(url,signal)=>sources.preview(url,operator,signal)),
      status==="unavailable" ? outcome("publisher_unavailable") : error=>error.code==="publisher_access" && error.sourceOutcome===status);
  }
  assert.equal(publicRequests,0);
  assert.equal(calls.length,4);
  const off=fixture({adapters:[{...route,enabled:false}]});
  await assert.rejects(off.sources.preview(new URL(story),operator),outcome("publisher_unavailable"));
  assert.equal(off.calls.length,0);
  assert.equal(off.sources.enabled,false);
  assert.equal(await off.sources.preview(new URL(outside),operator),null);
  assert.equal(await off.sources.preview(new URL("https://news.example.org/story-ideas"),operator),null);
});

test("overlapping publisher routes and unpinned or invalid installation rules are refused", () => {
  for (const changed of [
    {id:"desk-two",hosts:["paper.example.org"],pathPrefixes:["/stories/county"]},
    {id:"desk-two",hosts:["NEWS.EXAMPLE.ORG."],pathPrefixes:[]},
    {id:"desk-two",version:"latest",hosts:["third.example.org"]},
    {id:"desk-two",endpoint:"http://adapter.example.org",hosts:["third.example.org"]},
    {id:"desk-two",hosts:["*.example.org"]},
    {id:"desk-two",hosts:["third.example.org"],pathPrefixes:["stories"]}
  ]) assert.throws(()=>fixture({adapters:[route,{...route,...changed}]}));
  assert.throws(()=>fixture({sourceEnv:{}}),/independent 32-byte/);
  assert.equal(articleSources({version:1,adapters:[]},{env:{}}),null);
});

test("an invalid adapter response never substitutes another story or exposes its contents", async () => {
  for (const result of [
    {...success,adapterVersion:"2.0.0"},
    {...success,article:{...success.article,canonicalUrl:outside}},
    {...success,article:{...success.article,blocks:[{kind:"paragraph",text:" "}]}},
    {...success,article:{...success.article,publishedAt:"2026-29-42T10:00:00Z"}},
    {...success,article:{...success.article,missing:["Two pages omitted"]}},
    {...success,status:"denied"},
    new Response("internal diagnostic",{status:401}),
    new Response("internal diagnostic",{status:503})
  ]) {
    const {sources} = fixture({result});
    await assert.rejects(sources.preview(new URL(story),operator),error=>error.code==="publisher_unavailable" && !error.message.includes("internal diagnostic"));
  }
  const {sources,calls}=fixture({sourceEnv:{...env,DESK_SOURCE_TOKEN:undefined}});
  await assert.rejects(sources.preview(new URL(story),operator),outcome("publisher_unavailable"));
  assert.equal(calls.length,0);
});

test("four independent previews can finish while a busy or oversized source stays unavailable", async () => {
  const gates=[];
  let ready;
  const allFour=new Promise(resolve=>{ ready=resolve; });
  const {sources}=fixture({extra:{fetcher:async ()=>{
    return new Promise(resolve=>{
      gates.push(()=>resolve(Response.json(success)));
      if (gates.length===4) ready();
    });
  }}});
  const active=Array.from({length:4},()=>sources.preview(new URL(story),operator));
  await allFour;
  await assert.rejects(sources.preview(new URL(story),operator),outcome("publisher_unavailable"));
  for (const finish of gates) finish();
  assert.equal((await Promise.all(active)).length,4);
  const oversized=fixture({result:new Response(new Uint8Array(1024*1024+1),{headers:{"Content-Type":"application/json"}})});
  await assert.rejects(oversized.sources.preview(new URL(story),operator),outcome("publisher_unavailable"));
});

test("a Google service identity token uses the configured audience independently of article URLs", async () => {
  const requests=[];
  const sampleToken=["header","claims","signature"].join(".");
  const metadataFetch=async (url,opts)=>{
    requests.push({url,opts});
    return new Response(sampleToken,{headers:{"Metadata-Flavor":"Google"}});
  };
  const {sources,calls}=fixture({adapters:[{...route,identity:"none",auth:{type:"google-id-token",audience:"https://publisher.example.org"}}],extra:{metadataFetch}});
  await sources.preview(new URL(story),operator);
  assert.equal(requests[0].url.hostname,"metadata.google.internal");
  assert.equal(requests[0].url.searchParams.get("audience"),"https://publisher.example.org");
  assert.equal(requests[0].opts.headers["Metadata-Flavor"],"Google");
  assert.equal(calls[0].options.headers.Authorization,"Bearer "+sampleToken);
  assert.equal(calls[0].payload.principal,null);
});

test("receipts expire and cannot be used across installations or route version changes", async () => {
  let time=Date.now();
  const {sources}=fixture({extra:{now:()=>time}});
  const receipt=(await sources.preview(new URL(story),operator)).publisher.receipt;
  const other=fixture({sourceEnv:{...env,STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET:randomBytes(32).toString("base64url")}});
  await assert.rejects(other.sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_receipt_expired"));
  const changed=fixture({adapters:[{...route,version:"1.0.1"}]});
  await assert.rejects(changed.sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_receipt_expired"));
  time+=3600001;
  await assert.rejects(sources.authorizeReview(receipt,operator,reviewer),outcome("publisher_receipt_expired"));
});

test("two editions with the same headline require exact URLs or publisher-confirmed aliases", async () => {
  const county=new URL(story+"?edition=county");
  const city=new URL(story+"?edition=city");
  const alias=new URL("https://paper.example.org/stories/42?edition=county");
  const result={...success,article:{...success.article,canonicalUrl:county.href,alternateUrls:[alias.href]}};
  const {sources,set}=fixture({result});
  const imported=await sources.preview(alias,operator);
  assert.equal(imported.url,county.href);
  set({...result,article:{...result.article,alternateUrls:[story,alias.href]}});
  assert.deepEqual(await sources.authorizeReview(imported.publisher.receipt,operator,reviewer),{excerpt:false});
  const refreshed = await sources.preview(alias,operator);
  assert.equal(refreshed.publisher.editionFingerprint,imported.publisher.editionFingerprint);
  const otherReader = await sources.preview(alias,{...operator,subject:"second-editor"});
  assert.notEqual(otherReader.publisher.editionFingerprint,refreshed.publisher.editionFingerprint);
  assert.equal((await sources.preview(new URL(county+"&utm_source=letter"),operator)).url,county.href);
  await assert.rejects(sources.preview(city,operator),outcome("publisher_unavailable"));
  await assert.rejects(sources.preview(new URL(story.replace("42","43")),operator),outcome("publisher_unavailable"));
});

test("a publisher review checks rights before charging, keeps edits, and issues no history receipt", async () => {
  const {sources,set}=fixture();
  const preview=await sources.preview(new URL(story),operator);
  const receipt=preview.publisher.receipt;
  let charges=0, saves=0;
  const jobs=[];
  const settings={...reviewer,authorizeSource:(tag,target,signal)=>sources.authorizeReview(tag,operator,target,signal),
    reserve:async()=>{charges++; return true;},generate:async job=>{jobs.push(job);return "fixture response";},
    issueSaveReceipt:async()=>{saves++;return "saved";}};
  const draft="The reporter checked the last crossing with the captain before filing.";
  const request=()=>new Request("https://review.example.org/api/review",{method:"POST",
    headers:{"Content-Type":"application/json","X-SlopCheck-Article-Source":receipt},body:JSON.stringify({draft})});
  set({...success,rights:{reviewers:[]}});
  const inactive=await sponsoredReview(request(),{...settings,authorizeSource:undefined});
  assert.equal(inactive.status,409);
  assert.equal((await inactive.json()).code,"publisher_receipt_expired");
  const denied=await sponsoredReview(request(),settings);
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,"publisher_reviewer_denied");
  assert.equal(charges,0);
  assert.equal(jobs.length,0);
  set(success);
  const accepted=await sponsoredReview(request(),settings);
  assert.equal(accepted.status,200);
  assert.equal((await accepted.json()).saveReceipt,undefined);
  assert.equal(charges,1);
  assert.equal(saves,0);
  const prompt=JSON.stringify(jobs[0]);
  assert.ok(prompt.includes(draft));
  for (const secret of [receipt,story,operator.subject,env.DESK_SOURCE_TOKEN]) assert.ok(!prompt.includes(secret));
});
