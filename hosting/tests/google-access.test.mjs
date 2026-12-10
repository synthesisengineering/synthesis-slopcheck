import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {Readable} from "node:stream";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
import {SignJWT, generateKeyPair} from "jose";
import {googleAccess} from "../google-access.mjs";

const {publicKey:iapKey,privateKey:iapSigner}=await generateKeyPair("ES256");
const {publicKey:googleKey,privateKey:googleSigner}=await generateKeyPair("RS256");
const audience="/projects/123/locations/region/services/editor";
const email="editor@example.org";
const iapEnv={STORY_REVIEW_AUTH_MODE:"iap",STORY_REVIEW_IAP_AUDIENCE:audience,STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"example.org"};
const nativeEnv={STORY_REVIEW_AUTH_MODE:"google",STORY_REVIEW_AUTH_ALLOWED_EMAILS:email,STORY_REVIEW_AUTH_ORIGIN:"https://editor.example.org",
  STORY_REVIEW_AUTH_CLIENT_ID:"example.apps.googleusercontent.com",STORY_REVIEW_AUTH_SESSION_SECRET:randomBytes(32).toString("base64url")};

function request(headers={},method="GET",body="") {
  const req=Readable.from(body ? [Buffer.from(body)] : []);
  return Object.assign(req,{headers,method});
}
function assertion(claims={},aud=audience) {
  return new SignJWT({email,hd:"example.org",...claims}).setProtectedHeader({alg:"ES256"}).setIssuer("https://cloud.google.com/iap")
    .setAudience(aud).setSubject("test-user").setIssuedAt().setExpirationTime("5m").sign(iapSigner);
}
function presented(token) {return request({"x-goog-iap-jwt-assertion":token});}
function googleToken(nonce,claims={}) {
  return new SignJWT({email,hd:"example.org",email_verified:true,nonce,...claims}).setProtectedHeader({alg:"RS256"}).setIssuer("https://accounts.google.com")
    .setSubject("test-user").setAudience(nativeEnv.STORY_REVIEW_AUTH_CLIENT_ID).setIssuedAt().setExpirationTime("15m").sign(googleSigner);
}
async function login(gate) {
  const page=await gate.check(request(),"/faq.html",true);
  assert.equal(page.status,401);
  const html=await page.text();
  return {nonce:/data-nonce="([^"]+)"/.exec(html)[1],transaction:page.headers.getSetCookie()[0].split(";")[0],html};
}
function callback(transaction,token,csrf="browser-generated-fixture") {
  return request({cookie:transaction+"; g_csrf_token=browser-generated-fixture","content-type":"application/x-www-form-urlencoded"},"POST",
    new URLSearchParams({credential:token,g_csrf_token:csrf}).toString());
}

test("access defaults to the existing public flow and incomplete private configuration fails closed",async()=>{
  assert.equal(await googleAccess({}).check(request(),"/",true),null);
  for (const env of [{STORY_REVIEW_AUTH_MODE:"other"},{STORY_REVIEW_AUTH_ALLOWED_EMAILS:email},
    {...nativeEnv,STORY_REVIEW_AUTH_SESSION_SECRET:"short"},{...nativeEnv,STORY_REVIEW_AUTH_ALLOWED_EMAILS:"*"},
    {...iapEnv,STORY_REVIEW_AUTH_ALLOWED_DOMAINS:""},{...iapEnv,STORY_REVIEW_IAP_AUDIENCE:""},
    {...iapEnv,STORY_REVIEW_AUTH_POLICY_URL:"http://policy.example.org/decision"}]) {
    assert.throws(()=>googleAccess(env));
  }
});

test("IAP checks a signed service identity and matches the Workspace claim or an exact account",async()=>{
  const gate=googleAccess({...iapEnv,STORY_REVIEW_AUTH_ALLOWED_EMAILS:"guest@gmail.com"},{iap:iapKey});
  assert.equal(await gate.check(presented(await assertion()),"/api/review",false),null);
  assert.equal(await gate.check(presented(await assertion({email:"editor@alias.example",hd:"example.org"})),"/",true),null);
  assert.equal(await gate.check(presented(await assertion({email:"guest@gmail.com",hd:undefined})),"/",true),null);
  assert.equal((await gate.check(presented(await assertion({hd:undefined})),"/",true)).status,403);
  assert.equal((await gate.check(presented(await assertion({},"different-service")),"/",true)).status,401);
  assert.equal((await gate.check(request(),"/api/review",false)).status,401);
});

test("a protected request consults the current installation policy with identity only",async()=>{
  const token=await assertion();
  const statuses=[new Response(null,{status:204}),Response.json({allowed:true}),Response.json({allowed:false}),
    new Response(null,{status:403}),new Response("unavailable",{status:503}),new Response("sign in",{status:200})];
  const calls=[];
  const gate=googleAccess({...iapEnv,STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"",STORY_REVIEW_AUTH_POLICY_URL:"https://policy.example.org/decision"},
    {iap:iapKey,fetchPolicy:async(url,init)=>{calls.push({url,init});return statuses.shift();}});
  for (const expected of [null,null,403,403,503,503]) {
    const decision=await gate.check(request({"x-goog-iap-jwt-assertion":token,cookie:"private-browser-cookie"},"POST","draft stays here"),"/api/review",false);
    assert.equal(decision?.status ?? null,expected);
  }
  assert.equal(calls.length,6);
  for (const call of calls) {
    assert.equal(call.url.href,"https://policy.example.org/decision");
    assert.equal(call.init.method,"GET");
    assert.equal(call.init.body,undefined);
    assert.deepEqual(call.init.headers,{Authorization:`Bearer ${token}`,Accept:"application/json"});
    assert.equal(call.init.redirect,"error");
  }
});

test("a Google account signs in once and returns to the requested page with a private session",async()=>{
  const gate=googleAccess(nativeEnv,{google:googleKey,installation:{name:"Harbor Desk",operator:"Harbor Press"}});
  const {transaction,nonce,html}=await login(gate);
  assert.match(html,/<h1>Sign in to Harbor Desk<\/h1>/);
  assert.match(html,/Operated by Harbor Press/);
  assert.match(html,/https:\/\/accounts.google.com\/gsi\/client/);
  assert.match(html,/https:\/\/editor.example.org\/auth\/google/);
  const result=await gate.check(callback(transaction,await googleToken(nonce)),"/auth/google",false);
  assert.equal(result.status,303);
  assert.equal(result.headers.get("location"),"/faq.html");
  const values=result.headers.getSetCookie();
  assert.equal(values.length,2);
  const session=values.find(c=>c.startsWith("__Host-slopcheck-session="));
  assert.match(session,/HttpOnly; Secure; SameSite=Lax/);
  assert.ok(!session.includes(email));
  const signedIn=request({cookie:session.split(";")[0]});
  assert.equal(await gate.check(signedIn,"/",true),null);
  assert.equal(await gate.check(signedIn,"/api/review",false),null);
  const logout=await gate.check(request({origin:nativeEnv.STORY_REVIEW_AUTH_ORIGIN},"POST"),"/auth/logout",false);
  assert.equal(logout.status,303);
  assert.match(logout.headers.getSetCookie()[0],/Max-Age=0/);
});

test("native login requires its browser transaction, verified Google identity and an eligible account",async()=>{
  const gate=googleAccess(nativeEnv,{google:googleKey});
  const {transaction,nonce}=await login(gate);
  for(const [req,expected] of [
    [callback(transaction,await googleToken(nonce),"different"),401],
    [callback(transaction,await googleToken("different")),401],
    [callback(transaction,await googleToken(nonce,{email_verified:false})),401],
    [callback(transaction,await googleToken(nonce,{email:"reader@elsewhere.example",hd:"elsewhere.example"})),403],
    [callback(transaction,await googleToken(nonce,{hd:undefined})),403]]) {
    assert.equal((await gate.check(req,"/auth/google",false)).status,expected);
  }
  assert.equal((await gate.check(request(),"/api/review",false)).status,401);
});

test("the running private server gates editor, import and sponsored review before charging",async t=>{
  const state=await mkdtemp(join(tmpdir(),"slopcheck-login-test-"));
  const machineToken=randomBytes(32).toString("base64url");
  const child=spawn(process.execPath,[fileURLToPath(new URL("../server.mjs",import.meta.url))],{
    env:{...nativeEnv,PORT:"0",STORY_REVIEW_LOCAL_MODEL:"fixture",STORY_REVIEW_API_TOKEN:machineToken,STORY_REVIEW_API_STATE_DIR:state},stdio:["ignore","pipe","pipe"]});
  t.after(async()=>{
    if(child.exitCode===null && child.signalCode===null) {
      const closed=new Promise(resolve=>child.once("exit",resolve));child.kill();await closed;
    }
    await rm(state,{recursive:true,force:true});
  });
  const lines=createInterface({input:child.stdout});
  const {value}=await lines[Symbol.asyncIterator]().next();lines.close();
  const base="http://127.0.0.1:"+/port (\d+)$/.exec(value)[1];
  assert.equal((await fetch(base+"/healthz")).status,200);
  assert.equal((await fetch(base+"/v1/reviews/meta")).status,401);
  assert.equal((await fetch(base+"/v1/reviews/meta",{headers:{Authorization:"Bearer "+machineToken}})).status,200);
  const landing=await fetch(base+"/");
  assert.match(await landing.text(),/Sign in to Synthesis Story Review/);
  assert.match(landing.headers.get("content-security-policy"),/accounts\.google\.com\/gsi\/client/);
  assert.doesNotMatch(landing.headers.get("content-security-policy"),/cdn\.jsdelivr/);
  assert.equal(landing.headers.get("cache-control"),"no-store");
  for(const [path,method] of [["/","GET"],["/faq.html","GET"],["/app.js","GET"],["/api/review","GET"],["/api/review","POST"],["/api/import","POST"]]){
    assert.equal((await fetch(base+path,{method})).status,401);
  }
});
