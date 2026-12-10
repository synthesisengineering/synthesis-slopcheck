import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {generateKeyPair,SignJWT} from "jose";
import {chatgptAccount,registrationStore,completedText} from "../chatgpt-account.mjs";
import {personalEditor} from "../personal-editor.mjs";
import {libraryStory} from "../../library-reading.mjs";
import {readArticle} from "../../article-review.mjs";
import {chatPacket,returnedReading} from "../../account-review.mjs";

const local="http://127.0.0.1:1234/auth/callback";
async function fixture(t) {
  const issued="oaiapp_pilot", dir=await mkdtemp(join(tmpdir(),"story-review-account-")), keys=await generateKeyPair("RS256");
  const state={calls:[],scope:"openid resource.invoke chatgpt.tokens.use.direct",subject:"reader",idAudience:issued};
  const fetcher=async(url,options)=>{
    const target=String(url);
    state.calls.push({target,method:options.method??"GET"});
    if(target.endsWith("/oauth/token")) {
      if(options.body.get("grant_type")==="refresh_token") {
        state.refreshes=(state.refreshes??0)+1;
        return Response.json({access_token:"refreshed-test-token",expires_in:600,refresh_token:"rotated-test-token"});
      }
      assert.equal(options.body.get("client_id"),issued);
      assert.equal(options.body.get("redirect_uri"),state.redirect);
      assert.equal(createHash("sha256").update(options.body.get("code_verifier")).digest("base64url"),state.challenge);
      const id=await new SignJWT({nonce:state.idNonce??state.nonce,email:"reader@example.org",email_verified:true})
        .setProtectedHeader({alg:"RS256"}).setIssuer("https://auth.openai.com").setAudience(state.idAudience)
        .setSubject(state.subject).setIssuedAt().setExpirationTime("5m").sign(keys.privateKey);
      return Response.json({access_token:"local-test-token",refresh_token:"refresh-test-token",expires_in:state.expires??600,scope:state.scope,id_token:id});
    }
    if(target.endsWith("/v1/models")) return Response.json({models:[{slug:"fixture-reviewer",display_name:"Test reviewer",visibility:"list"},{slug:"hidden",visibility:"hide"}]});
    if(target.endsWith("/v1/responses")) {
      state.request=JSON.parse(options.body);
      state.accept = new Headers(options.headers).get("Accept");
      if(state.limit) return new Response(null,{status:429});
      return sse([{type:"response.output_text.delta",delta:JSON.stringify(libraryStory.reply)},{type:"response.completed",response:{status:"completed"}}]);
    }
    if(target.endsWith("openid-configuration"))return Response.json({issuer:"https://auth.openai.com",revocation_endpoint:"https://auth.openai.com/revoke"});
    if(target.endsWith("/revoke")){state.revoked=options.body.get("token");return new Response(null,{status:200});}
    throw Error("Unexpected provider request");
  };
  const account=chatgptAccount(await registrationStore(dir),{fetcher,verificationKeys:keys.publicKey});
  function callback(url) {
    const q=new URL(url).searchParams;
    state.nonce=q.get("nonce");state.challenge=q.get("code_challenge");state.redirect=q.get("redirect_uri");
    return new URLSearchParams({state:q.get("state"),client_id:issued,code:"fictional-code"});
  }
  return {account,state,callback,dir,issued};
}
function sse(events) {return new Response(events.map(e=>"data: "+JSON.stringify(e)+"\r\n\r\n").join(""),{headers:{"Content-Type":"text/event-stream"}});}

test("local sign-in uses a per-install registration, verifies identity and requires the plan grant",async t=>{
  const {account,state,callback,dir,issued}=await fixture(t);
  const url=account.begin(local),q=new URL(url).searchParams;
  assert.equal(q.get("client_id"),"dynamic_agent_client");assert.equal(q.get("agent_name_hint"),"Synthesis Story Review");
  assert.equal(q.get("code_challenge_method"),"S256");assert.match(q.get("ext_agent_host_id"),/^urn:uuid:/);
  const result=callback(url);
  await assert.rejects(account.finish(new URLSearchParams({state:"other"})));
  state.scope="openid profile";await account.finish(result);
  assert.equal(account.status().sharing,false);assert.equal(state.calls.some(c=>c.target.endsWith("/models")),false);
  const reconnect=new URL(account.begin(local,issued));assert.equal(reconnect.searchParams.get("client_id"),issued);
  assert.equal(reconnect.searchParams.has("agent_name_hint"),false);
  assert.equal(reconnect.searchParams.get("ext_agent_host_id"),q.get("ext_agent_host_id"));
  state.subject="different-reader";await assert.rejects(account.finish(callback(reconnect)),/different account/);
  const files=await readdir(dir);const disk=await Promise.all(files.map(f=>readFile(join(dir,f),"utf8")));
  assert.doesNotMatch(disk.join(""),/local-test-token|refresh-test-token/);
  assert.equal((await registrationStore(dir)).host,q.get("ext_agent_host_id"));
  await account.disconnect();assert.equal(state.revoked,"refresh-test-token");assert.equal(account.status().connected,false);
});

test("nonce, audience and issued registration must match before a model can be used",async t=>{
  const {account,state,callback,issued}=await fixture(t);
  state.idNonce="wrong";await assert.rejects(account.finish(callback(account.begin(local))));
  delete state.idNonce;state.idAudience="another-app";await assert.rejects(account.finish(callback(account.begin(local,issued))));
  assert.equal(account.status().connected,false);
  state.idAudience=issued;const q=callback(account.begin(local,issued));q.set("client_id","another-client");
  await assert.rejects(account.finish(q),/expected registration/);
  await assert.rejects(account.finish(q));
  assert.equal(state.calls.some(c=>c.target.endsWith("/v1/models")),false);
});

test("private launch, real OAuth verification and a complete full-story replay through the editor HTTP interface",async t=>{
  const {account,state,callback}=await fixture(t);
  const {server,url}=await personalEditor(account);t.after(()=>{server.closeAllConnections();server.close();});
  const origin=new URL(url).origin;
  assert.equal((await fetch(origin+"/api/review")).status,403);
  const preview = await fetch(url, {method:"HEAD", redirect:"manual"});
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.has("set-cookie"), false);
  for (let read = 0; read < 2; read++) {
    const welcome = await fetch(url, {redirect:"manual"});
    assert.equal(welcome.status, 200);
    assert.match(await welcome.text(), /<button[^>]*>Open Story Review<\/button>/);
    assert.equal(welcome.headers.has("set-cookie"), false);
  }
  const wrongOrigin = await fetch(url, {method:"POST", headers:{origin:"https://example.org"}, redirect:"manual"});
  assert.equal(wrongOrigin.status, 403);
  const launch=await fetch(url,{method:"POST",headers:{origin},redirect:"manual"});assert.equal(launch.status,303);
  const cookie=launch.headers.get("set-cookie").split(";")[0], common={cookie,origin};
  assert.equal(cookie.split("=")[0], "story_review_personal_" + new URL(origin).port);
  assert.equal((await fetch(url,{redirect:"manual"})).status,403);
  assert.equal((await fetch(url,{method:"POST",headers:{origin},redirect:"manual"})).headers.has("set-cookie"),false);
  assert.equal((await fetch(url,{headers:{cookie},redirect:"manual"})).headers.get("location"),"/");
  assert.equal((await fetch(origin+"/api/account/connect",{method:"POST",headers:{cookie,origin:"https://example.org"}})).status,403);
  const begin=await fetch(origin+"/api/account/connect",{method:"POST",headers:common});
  const answer=callback((await begin.json()).url);state.expires=1;
  assert.equal((await fetch(origin+"/auth/callback?"+answer)).status,200);
  const info=await (await fetch(origin+"/api/review",{headers:{cookie}})).json();
  assert.equal(info.installation,"personal-chatgpt");assert.deepEqual(info.account.models,[{id:"fixture-reviewer",label:"Test reviewer"}]);
  assert.doesNotMatch(JSON.stringify(info),/local-test-token|refresh-test-token/);
  const review=()=>fetch(origin+"/api/review",{method:"POST",headers:{...common,"Content-Type":"application/json","X-Story-Review-Model":"fixture-reviewer"},body:JSON.stringify(libraryStory.input)});
  const response=await review();assert.equal(response.status,200);const reply=await response.json();
  assert.equal(state.accept, "text/event-stream");
  assert.equal(reply.reviewer.model,"fixture-reviewer");assert.equal(state.request.stream,true);assert.equal(state.request.store,false);
  assert.equal(state.refreshes,1);assert.match(state.request.input[0].content,/brass key/);
  assert.equal((await readArticle(libraryStory.input,async()=>reply.text)).profile.length,5);
  state.limit=true;assert.equal((await review()).status,429);
  assert.equal(state.calls.filter(c=>c.target.endsWith("/v1/responses")).length,2);
  await account.disconnect();assert.equal(state.revoked,"rotated-test-token");
});

test("partial streams never become completed editorial reports",async()=>{
  await assert.rejects(completedText(sse([{type:"response.output_text.delta",delta:"partial"}])),/did not finish/);
  await assert.rejects(completedText(sse([{type:"response.incomplete"}])),/did not finish/);
});

test("a plan response can carry a completed event stream with a generic media type", async () => {
  const expected = "Check the hours covered by each gate count.";
  const events = [{type:"response.output_text.delta", delta:expected},
    {type:"response.completed", response:{status:"completed"}}];
  const body = await sse(events).text();
  for (const type of ["application/octet-stream", "text/plain; charset=utf-8", "application/json"]) {
    const response = new Response(body, {headers:{"Content-Type":type}});
    assert.equal(await completedText(response), expected);
  }
  const incomplete = await sse(events.slice(0, 1)).text();
  await assert.rejects(completedText(new Response(incomplete)), /did not finish/);
});

test("a plan response explains provider errors without displaying an unrelated page or partial output", async () => {
  const quota = {error:{code:"subscription_sharing_usage_limit_exceeded", message:"private provider detail"}};
  for (const response of [Response.json(quota), sse([{type:"response.failed", response:quota}])]) {
    await assert.rejects(completedText(response), error => error.status === 429 && /usage limit/i.test(error.message) && !error.message.includes("private provider detail"));
  }
  const html = new Response("<!doctype html><title>Private contents</title>", {headers:{"Content-Type":"text/html"}});
  await assert.rejects(completedText(html), error => /HTML page/i.test(error.message) && !error.message.includes("Private contents"));
  await assert.rejects(completedText(Response.json({profile:[], text:"looks like a review"})), /completion event/);
});

test("a reporter can spend seven minutes on OpenAI consent and use the resulting connection", async t => {
  const {account, callback} = await fixture(t);
  const start = Date.now();
  let elapsed = 0;
  t.mock.method(Date, "now", () => start + elapsed);
  const returned = callback(account.begin(local));
  elapsed = 7 * 60_000;
  await account.finish(returned);
  assert.equal(account.status().sharing, true);
  assert.equal(account.status().models.length, 1);
});

test("a late browser return explains how to retry and leaves a newer sign-in usable", async t => {
  const {account, callback, state} = await fixture(t);
  const start = Date.now();
  let elapsed = 0;
  t.mock.method(Date, "now", () => start + elapsed);
  const first = callback(account.begin(local));
  elapsed = 30 * 60_000;
  await assert.rejects(account.finish(first), {code:"signin_expired"});
  assert.match(account.status().notice, /30 minutes/);
  assert.equal(state.calls.length, 0);
  const fresh = callback(account.begin(local));
  await assert.rejects(account.finish(first), {code:"signin_mismatch"});
  assert.equal(state.calls.length, 0);
  await account.finish(fresh);
  assert.equal(account.status().sharing, true);
  await assert.rejects(account.finish(fresh), {code:"signin_inactive"});
});
test("a chat reply is bound to the complete draft, attached sources, genre and reporter question",async()=>{
  const job={systemPrompt:"Editorial instructions",userPrompt:"Numbered article"};
  const packet=await chatPacket(libraryStory.input,job);
  assert.match(packet.text,/Editorial instructions/);assert.ok(packet.text.includes(packet.id));
  const returned=JSON.stringify({reviewId:packet.id,review:libraryStory.reply});
  assert.equal((await readArticle(libraryStory.input,async()=>returnedReading(returned,packet.id))).profile.length,5);
  for(const change of [{draft:libraryStory.input.draft+" Revised."},{source:{name:"Another log",text:"A new count."}},{question:"What do the hours tell us?"}]) {
    const now=await chatPacket({...libraryStory.input,...change},job);assert.notEqual(now.id,packet.id);
    assert.throws(()=>returnedReading(returned,now.id),/different draft/);
  }
});
