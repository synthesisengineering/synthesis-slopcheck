import test from "node:test";
import assert from "node:assert/strict";
import { sponsoredReview } from "../sponsored-review.mjs";
import { libraryTrial } from "../../library-reading.mjs";

test("an eligible signed-in writer can explicitly save the review they already paid for", async () => {
  const request = new Request("https://desk.example.org/api/review", {method:"POST",
    headers:{"Content-Type":"application/json"}, body:JSON.stringify(libraryTrial.input)});
  let calls = 0;
  const raw = JSON.stringify(libraryTrial.reply);
  const reading = await sponsoredReview(request, {provider:"fixture", model:"fictional",
    reserve:async()=>true, generate:async()=>{ calls++; return raw; },
    issueSaveReceipt:async (input,text,reviewer) => {
      assert.equal(input.draft, libraryTrial.input.draft);
      assert.equal(text, raw);
      assert.equal(reviewer.model, "fictional");
      return "returned-to-this-writer";
    }});
  const body = await reading.json();
  assert.equal(body.saveReceipt, "returned-to-this-writer");
  assert.equal(body.text, raw);
  assert.equal(calls, 1);
});

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { Readable } from "node:stream";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import pg from "pg";
import { EncryptJWT, SignJWT, generateKeyPair } from "jose";
import { googleAccess } from "../google-access.mjs";
import { historySettings, storyPolicy } from "../history-access.mjs";

const origin="https://desk.example.org";
const secret=()=>randomBytes(32).toString("base64url");
function privateEnv() {
  return {STORY_REVIEW_HOST_ACCESS:"private",STORY_REVIEW_AUTH_MODE:"google",STORY_REVIEW_AUTH_ORIGIN:origin,
    STORY_REVIEW_AUTH_CLIENT_ID:"fixture.apps.googleusercontent.com",STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"news.example",
    STORY_REVIEW_AUTH_SESSION_SECRET:secret(), STORY_REVIEW_HISTORY_ENABLED:"true",STORY_REVIEW_HISTORY_SCOPE:randomUUID(),
    STORY_REVIEW_HISTORY_DATABASE_URL:"postgresql://localhost/saved",STORY_REVIEW_HISTORY_RETENTION_DAYS:"2",
    STORY_REVIEW_HISTORY_POLICY_URL:"https://policy.example.org/decide",STORY_REVIEW_HISTORY_POLICY_TOKEN:secret(),
    STORY_REVIEW_HISTORY_RECEIPT_SECRET:secret()};
}
const story={source:"cms",parent:"river-desk",id:"friday-feature",version:"7"};
const storyLink={url:"https://news.example/edit/friday-feature"};
const hash=value=>createHash("sha256").update(value).digest("hex");

test("the operator can choose standalone history without a publishing-system adapter",()=>{
  const env=privateEnv();
  assert.equal(historySettings(env).mode,"cms");
  delete env.STORY_REVIEW_HISTORY_POLICY_URL;
  delete env.STORY_REVIEW_HISTORY_POLICY_TOKEN;
  assert.throws(()=>historySettings(env));
  const standalone={...env,STORY_REVIEW_HISTORY_MODE:"standalone"};
  assert.equal(historySettings(standalone).mode,"standalone");
  assert.equal(historySettings({...standalone,STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE:"true"}).allowFullSource,false);
  assert.throws(()=>historySettings({...standalone,STORY_REVIEW_AUTH_MODE:"off"}));
  assert.throws(()=>historySettings({...standalone,STORY_REVIEW_HISTORY_MODE:"both"}));
});

test("private history is off by default and requires independent storage, verified identity and an explicit retention policy",()=>{
  assert.equal(historySettings({}),null);
  assert.equal(historySettings({STORY_REVIEW_HISTORY_ENABLED:"false"}),null);
  const env=privateEnv();
  assert.equal(historySettings(env).retentionDays,2);
  assert.equal(historySettings(env).allowFullSource,false);
  assert.equal(historySettings({...env,STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE:"true"}).allowFullSource,true);
  assert.throws(()=>historySettings({...env,STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE:"yes"}));
  for (const fields of [
    {STORY_REVIEW_HISTORY_ENABLED:"false"}, {STORY_REVIEW_AUTH_MODE:"off"}, {STORY_REVIEW_HOST_ACCESS:"public"},
    {STORY_REVIEW_HISTORY_DATABASE_URL:"sqlite:x"}, {STORY_REVIEW_HISTORY_POLICY_URL:"http://desk.example"},
    {STORY_REVIEW_HISTORY_POLICY_URL:"https://user@desk.example",}, {STORY_REVIEW_HISTORY_RETENTION_DAYS:""},
    {STORY_REVIEW_HISTORY_ORIGIN:"https://desk.example.org/private"}, {STORY_REVIEW_HISTORY_RECEIPT_SECRET:"weak"},
    {STORY_REVIEW_HISTORY_SCOPE:""}, {STORY_REVIEW_HISTORY_POLICY_TOKEN:""},
    {STORY_REVIEW_USAGE_DATABASE_URL:env.STORY_REVIEW_HISTORY_DATABASE_URL.replace("localhost","reader@localhost")}
  ]) assert.throws(()=>historySettings({...env,...fields}));
});

test("only an admitted Google or IAP request exposes a subject and a native sign-in retains the original finding link",async()=>{
  const {publicKey,privateKey}=await generateKeyPair("RS256");
  const env=privateEnv();
  const gate=googleAccess(env,{google:publicKey});
  const id=randomUUID();
  const create=(headers={},method="GET",body="")=>Object.assign(Readable.from(body?[Buffer.from(body)]:[]),
    {headers,method,url:"/saved-view.html?review="+id+"&axis=clarity"});
  const plain=create();
  const login=await gate.check(plain,"/saved-view.html",true);
  assert.equal(login.status,401);assert.equal(gate.identity(plain),undefined);
  const nonce=/data-nonce="([^"]+)"/.exec(await login.text())[1];
  const tx=login.headers.getSetCookie()[0].split(";")[0];
  const signed=await new SignJWT({email:"reporter@news.example",hd:"news.example",nonce,email_verified:true})
    .setProtectedHeader({alg:"RS256"}).setIssuer("https://accounts.google.com").setSubject("reporter")
    .setIssuedAt().setAudience(env.STORY_REVIEW_AUTH_CLIENT_ID).setExpirationTime("5m").sign(privateKey);
  const post=create({cookie:tx+"; g_csrf_token=fixture","content-type":"application/x-www-form-urlencoded"},"POST",
    new URLSearchParams({g_csrf_token:"fixture",credential:signed}).toString());
  const redirect=await gate.check(post,"/auth/google",false);
  assert.equal(redirect.status,303); assert.equal(redirect.headers.get("location"),plain.url);
  const cookie=redirect.headers.getSetCookie().find(value=>value.startsWith("__Host-slopcheck-session=")).split(";")[0];
  const admitted=create({cookie});
  assert.equal(await gate.check(admitted,"/api/saved-reviews",false),null);
  assert.deepEqual(gate.identity(admitted),{subject:"reporter",email:"reporter@news.example"});
  const iap=await generateKeyPair("ES256");
  const audience="/projects/000/locations/test/services/saved";
  const igate=googleAccess({STORY_REVIEW_AUTH_MODE:"iap",STORY_REVIEW_IAP_AUDIENCE:audience,
    STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"news.example",STORY_REVIEW_AUTH_POLICY_URL:"https://policy.example.org/"},
    {iap:iap.publicKey,fetchPolicy:async()=>Response.json({allowed:false})});
  const token=await new SignJWT({hd:"news.example",email:"reporter@news.example"}).setProtectedHeader({alg:"ES256"})
    .setIssuer("https://cloud.google.com/iap").setSubject("reporter").setAudience(audience).setIssuedAt().setExpirationTime("5m").sign(iap.privateKey);
  const denied=create({"x-goog-iap-jwt-assertion":token});
  assert.equal((await igate.check(denied,"/api/saved-reviews",false)).status,403);
  assert.equal(igate.identity(denied),undefined);
  const approved=googleAccess({STORY_REVIEW_AUTH_MODE:"iap",STORY_REVIEW_IAP_AUDIENCE:audience,STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"news.example"},{iap:iap.publicKey});
  assert.equal(await approved.check(denied,"/api/saved-reviews",false),null);
  assert.deepEqual(approved.identity(denied),{subject:"reporter",email:"reporter@news.example"});
});

test("a story permission decision must confirm the current exact revision and may not redirect the installation credential",async()=>{
  const config=historySettings(privateEnv());
  const digest=hash(libraryTrial.input.draft);
  const checks=[
    [new Response(null,{status:204}),503], [Response.json({allowed:true}),503],
    [Response.json({allowed:true,story:{...story,parent:"elsewhere"},draftHash:digest}),503],
    [Response.json({allowed:true,story,draftHash:"wrong"}),503],
    [new Response(null,{status:403}),null], [Response.json({allowed:false}),null],
    [new Response(null,{status:302,headers:{Location:"https://elsewhere.example/"}}),503]
  ];
  for (const [reply,expected] of checks) {
    const decide=storyPolicy(config,async(url,options)=>{
      assert.equal(url,config.policy); assert.equal(options.redirect,"error"); assert.equal(options.cache,"no-store");
      assert.deepEqual(Object.keys(JSON.parse(options.body)).sort(),["action","authority","draftHash","installation","story","subject","version"]);
      assert.equal(options.headers.Authorization,"Bearer "+config.token);
      return reply;
    });
    if (expected) await assert.rejects(decide({subject:"writer"},"read_review",story,digest),e=>e.status===expected);
    else assert.equal(await decide({subject:"writer"},"read_review",story,digest),null);
  }
});

async function localServer(server,t) {
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return server.address().port;
}

async function startEditor(osEnv,t) {
  const child=spawn(process.execPath,[fileURLToPath(new URL("../server.mjs",import.meta.url))],{
    env:{PATH:process.env.PATH,...osEnv,PORT:"0"},stdio:["ignore","pipe","pipe"]});
  let stderr=""; child.stderr.on("data",part=>{stderr+=part;});
  let stopped=false;
  async function stop() {
    if (stopped || child.exitCode!==null || child.signalCode!==null) return;
    stopped=true;
    const exit=once(child,"exit");child.kill();await exit;
  }
  t.after(stop);
  const lines=createInterface({input:child.stdout});
  const {value}=await lines[Symbol.asyncIterator]().next();lines.close();
  assert.match(value??stderr,/Synthesis Story Review is listening on port (\d+)/);
  return {url:"http://127.0.0.1:"+/port (\d+)/.exec(value)[1],stop};
}
async function nativeCookie(env,subject,email=subject+"@news.example") {
  const token=await new EncryptJWT({sub:subject,email,hd:"news.example"}).setProtectedHeader({alg:"dir",enc:"A256GCM"})
    .setIssuer(origin).setAudience(env.STORY_REVIEW_AUTH_CLIENT_ID+"/session").setIssuedAt().setExpirationTime("20m")
    .encrypt(Buffer.from(env.STORY_REVIEW_AUTH_SESSION_SECRET,"base64url"));
  return "__Host-slopcheck-session="+token;
}

const connection=process.env.STORY_REVIEW_TEST_DATABASE_URL;
test("authenticated saved reviews survive restart, enforce live story and finding access, and remove expired content",
  {skip:!connection,timeout:90_000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),"private-editor-test-"));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const cert=join(dir,"cert.pem"),key=join(dir,"key.pem");
    await promisify(execFile)("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-subj","/CN=localhost",
      "-addext","subjectAltName=IP:127.0.0.1","-days","1","-keyout",key,"-out",cert]);
    const env=privateEnv();
    env.NODE_EXTRA_CA_CERTS=cert;
    env.STORY_REVIEW_HISTORY_DATABASE_URL=connection;
    const db=new pg.Pool({connectionString:connection});
    const scope=env.STORY_REVIEW_HISTORY_SCOPE;
    await db.query(await readFile(new URL("../schema/saved-reviews.sql",import.meta.url),"utf8"));
    t.after(async()=>{
      await db.query("DELETE FROM saved_reviews WHERE scope=$1",[scope]);
      await db.query("DELETE FROM saved_review_receipts WHERE scope=$1",[scope]);
      await db.query("DELETE FROM standalone_saved_reviews WHERE scope=$1",[scope]);
      await db.query("DELETE FROM standalone_saved_review_receipts WHERE scope=$1",[scope]);
      await db.end();
    });
    const recordCount=async()=>Number((await db.query("SELECT count(*) FROM saved_reviews WHERE scope=$1",[scope])).rows[0].count);
    const author=await nativeCookie(env,"reporter"),colleague=await nativeCookie(env,"colleague","editor@news.example");
    const other=await nativeCookie(env,"someone-else","editor@news.example");
    let policyState="allowed",pauseRead=null,canExport=true;
    const decisions=[];
    const digest=hash(libraryTrial.input.draft);
    const adapter=httpsServer({cert:await readFile(cert),key:await readFile(key)},async(req,res)=>{
      let input="";for await(const part of req) input+=part;
      const call=JSON.parse(input);decisions.push(call);
      res.setHeader("Content-Type","application/json");
      assert.equal(req.headers.authorization,"Bearer "+env.STORY_REVIEW_HISTORY_POLICY_TOKEN);
      assert.equal(req.url,"/story"); assert.equal(call.authority,"google"); assert.equal(call.installation,scope);
      if (policyState==="down") {res.writeHead(503);res.end("{}");return;}
      const current=call.story.url===storyLink.url || JSON.stringify(call.story)===JSON.stringify(story) ||
        Object.keys(story).every(k=>call.story[k]===story[k]);
      let allowed=current && call.draftHash===digest && policyState==="allowed" &&
        (call.action!=="export" || canExport);
      if (call.action==="share_finding" && call.recipientEmail!=="editor@news.example") allowed=false;
      if (pauseRead && call.action==="read_finding" && call.subject==="colleague") {
        pauseRead.enter();await pauseRead.resume;
      }
      res.end(JSON.stringify({allowed,story,draftHash:call.draftHash,
        ...(call.action==="share_finding"?{recipientSubject:"colleague"}:{})}));
    });
    const adapterPort=await localServer(adapter,t);
    env.STORY_REVIEW_HISTORY_POLICY_URL="https://127.0.0.1:"+adapterPort+"/story";
    let calls=0;
    const model=createServer(async(req,res)=>{
      for await(const unused of req) { /* Consume the local fixture request. */ }
      calls++;res.setHeader("Content-Type","application/json");
      res.end(JSON.stringify({message:{content:JSON.stringify(libraryTrial.reply)}}));
    });
    env.STORY_REVIEW_LOCAL_MODEL="fixture";
    env.STORY_REVIEW_OLLAMA_URL="http://127.0.0.1:"+await localServer(model,t);
    let server=await startEditor(env,t);
    const url=(path)=>server.url+path;
    const home="/api/saved-reviews";
    function request(path,{cookie=author,method="GET",body,sendOrigin=origin}={}) {
      return fetch(url(path),{method,headers:{...(cookie?{Cookie:cookie}:{}),...(sendOrigin?{Origin:sendOrigin}:{}),
        ...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
    }
    assert.equal((await request("/api/review",{cookie:null})).status,401);
    assert.deepEqual((await(await request("/api/review")).json()).history,{enabled:true,retentionDays:2,allowFullSource:false});
    const reviewed=await request("/api/review",{method:"POST",body:libraryTrial.input});
    assert.equal(reviewed.status,200);
    const {text,saveReceipt}=await reviewed.json();
    assert.ok(saveReceipt);assert.equal(await recordCount(),0);assert.equal(decisions.length,0);
    const input=structuredClone(libraryTrial.input);
    const body={input,text,receipt:saveReceipt,story:storyLink};
    const save=(change={},options={})=>request(home,{method:"POST",body:{...body,...change},...options});
    assert.equal((await save({input:{...input,source:{...input.source,text:"Different reporting."}}})).status,409);
    assert.equal((await save({text:text+" "})).status,409);
    assert.equal((await save({}, {cookie:colleague})).status,409);
    assert.equal((await save({}, {sendOrigin:"https://other.example"})).status,403);
    assert.equal((await save({story:{...story,parent:"a-different-parent"}})).status,404);
    assert.equal(await recordCount(),0);
    const created=await Promise.all([save(),save()]);
    assert.deepEqual(created.map(r=>r.status).sort(),[200,201]);
    const [first,second]=await Promise.all(created.map(r=>r.json()));
    assert.equal(first.id,second.id);assert.equal(await recordCount(),1);
    const saved=home+"/"+first.id,link=saved+"?axis=clarity";
    const page=await(await request(saved)).json();
    assert.equal(page.role,"owner");assert.deepEqual(page.story,story);assert.equal(page.input.source,null);
    assert.equal(page.review.factCheck.sourceRetention,"none");
    assert.equal(page.review.factCheck.sourceName,null);
    assert.ok(page.review.factCheck.claims.every(claim=>claim.evidence===null));
    const selected={paragraph:2,quote:"Money for a second staff member on those six evenings is approved."};
    assert.equal((await save({sourceRetention:{mode:"excerpts",excerpts:[selected]}})).status,409);
    assert.equal((await save({sourceRetention:{mode:"full"}})).status,403);
    const stored=(await db.query("SELECT input,review FROM saved_reviews WHERE scope=$1 AND id=$2",[scope,first.id])).rows[0];
    assert.equal(stored.input.source,null);
    assert.ok(stored.review.factCheck.claims.every(claim=>claim.evidence===null));
    assert.equal(page.review.profile.length,5);assert.deepEqual(page.grants,[]);
    for(const finding of page.review.profile) assert.equal(input.draft.slice(finding.start,finding.end),finding.quote);
    const listing=await(await request(home)).json();
    assert.equal(listing.items[0].preview,input.draft.slice(0,100));
    assert.equal((await request(link,{cookie:colleague})).status,404);
    const grant=()=>request(saved+"/grants",{method:"POST",body:{email:"editor@news.example",axis:"clarity"}});
    const shared=await grant();assert.equal(shared.status,201);const firstGrant=await shared.json();
    const narrow=await(await request(link,{cookie:colleague})).json();
    assert.equal(narrow.role,"recipient");assert.equal(narrow.finding.quote,page.review.profile.find(axis=>axis.id==="clarity").quote);
    assert.deepEqual(Object.keys(narrow).sort(),["expiresAt","finding","id","role","savedAt"]);
    assert.equal(narrow.finding.paragraph,page.review.profile.find(axis=>axis.id==="clarity").paragraph);
    assert.deepEqual(Object.keys(narrow.finding).sort(),["end","id","label","nextStep","paragraph","points","quote","rating","reason","start"]);
    assert.deepEqual((await(await request(home,{cookie:colleague})).json()).items,[]);
    for(const path of [saved,saved+"?axis=engagement",saved+"/export"]) assert.equal((await request(path,{cookie:colleague})).status,404);
    assert.equal((await request(link,{cookie:other})).status,404);
    assert.equal((await request(saved,{method:"DELETE",cookie:colleague})).status,404);
    canExport=false;assert.equal((await request(saved+"/export")).status,404);
    canExport=true;assert.equal((await request(saved+"/export")).status,200);
    for(const state of ["moved","down"]) {
      policyState=state;const expected=state==="down"?503:404;
      for(const options of [[saved,author],[link,colleague],[saved+"/export",author]]) {
        const denied=await request(options[0],{cookie:options[1]});assert.equal(denied.status,expected);
        assert.deepEqual(Object.keys(await denied.json()),["error"]);
      }
      const list=await request(home);
      if (state==="moved") assert.deepEqual((await list.json()).items,[]);else assert.equal(list.status,503);
    }
    policyState="allowed";
    await server.stop();server=await startEditor(env,t);
    assert.equal((await request(link,{cookie:colleague})).status,200);
    // A grant removed while the policy check is in flight must be checked again before returning any passage.
    let enter,resume;
    const entered=new Promise(resolve=>{enter=resolve;});
    pauseRead={enter,resume:new Promise(resolve=>{resume=resolve;})};
    const pending=request(link,{cookie:colleague});await entered;
    assert.equal((await request(saved+"/grants/"+firstGrant.id,{method:"DELETE"})).status,204);
    resume();pauseRead=null;assert.equal((await pending).status,404);
    assert.equal((await request(link,{cookie:colleague})).status,404);
    assert.equal((await grant()).status,201);
    assert.equal((await request(saved,{method:"DELETE"})).status,204);
    assert.equal(await recordCount(),0);
    assert.equal((await save()).status,409);
    assert.equal(Number((await db.query("SELECT count(*) FROM saved_review_grants WHERE scope=$1",[scope])).rows[0].count),0);
    assert.equal(calls,1);

    // A second review of different reporting is a separate, immutable result.
    const later={...input,source:{...input.source,text:input.source.text+"\n\nA later desk note was attached."}};
    const rawLater=await(await request("/api/review",{method:"POST",body:later})).json();
    const added=await save({input:later,receipt:rawLater.saveReceipt,text:rawLater.text,story,sourceRetention:{mode:"excerpts",excerpts:[selected]}});
    assert.equal(added.status,201);
    const next=await added.json();
    assert.notEqual(next.id,first.id);
    const laterRead=await(await request(home+"/"+next.id)).json();
    assert.notEqual(page.review.inputHash,laterRead.review.inputHash);
    const selectedQuotes=record=>record.review.factCheck.claims.filter(c=>c.evidence).map(c=>c.evidence.quote);
    assert.deepEqual(selectedQuotes(laterRead),[selected.quote]);
    assert.equal(laterRead.review.factCheck.sourceRetention,"excerpts");
    const exported=await(await request(home+"/"+next.id+"/export")).json();
    assert.deepEqual(selectedQuotes(exported),[selected.quote]);
    const savedRow=(await db.query("SELECT input,review FROM saved_reviews WHERE scope=$1 AND id=$2",[scope,next.id])).rows[0];
    for (const item of [savedRow,laterRead,exported]) {
      assert.equal(item.input.source,null);
      assert.ok(!JSON.stringify(item).includes("A later desk note was attached."));
    }
    await server.stop(); env.STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE="true"; server=await startEditor(env,t);
    const rawFull=await(await request("/api/review",{method:"POST",body:later})).json();
    const full=await save({input:later,receipt:rawFull.saveReceipt,text:rawFull.text,story,sourceRetention:{mode:"full"}});
    assert.equal(full.status,201);
    const fullPath=home+"/"+(await full.json()).id;
    const complete=await(await request(fullPath+"/export")).json();
    assert.equal(complete.input.source.text,later.source.text);
    assert.equal(complete.review.factCheck.sourceRetention,"full");
    assert.equal((await request(fullPath+"/export",{cookie:colleague})).status,404);
    await db.query("UPDATE saved_reviews SET expires_at=CURRENT_TIMESTAMP-interval '1 second' WHERE scope=$1",[scope]);
    assert.equal((await request(home+"/"+next.id)).status,404);
    await server.stop();server=await startEditor(env,t);
    assert.equal(await recordCount(),0);
    assert.equal(calls,3);
    assert.equal(decisions.some(c=>c.action==="export"),true);
    for(const call of decisions) {
      assert.equal(Object.hasOwn(call,"input"),false);
      assert.equal(Object.hasOwn(call,"text"),false);
      assert.ok(!JSON.stringify(call).includes("brass key"));
    }
    if (process.env.STORY_REVIEW_TEST_HISTORY_BROWSER==="1") {
      const {runSavedBrowserTrial}=await import("../../tests/browser/private-service-trial.mjs");
      await runSavedBrowserTrial({t,serverUrl:server.url,origin,author,colleague,input,storyLink:storyLink.url});
    }
    await t.test("a standalone installation keeps drafts owner-only through a CMS to standalone to CMS switch",async t=>{
      const free={...input,source:null};
      const generate=async article=>await(await request("/api/review",{method:"POST",body:article})).json();
      const from=(result,article=free)=>({receipt:result.saveReceipt,input:article,text:result.text});
      const persist=body=>request(home,{method:"POST",body});
      const cmsResult=await generate(free);
      const cms=await persist({...from(cmsResult),story});
      assert.equal(cms.status,201);
      const cmsPath=home+"/"+(await cms.json()).id;
      const named=await request(cmsPath+"/grants",{method:"POST",body:{email:"editor@news.example",axis:"clarity"}});
      assert.equal(named.status,201);
      const namedId=(await named.json()).id;
      assert.equal((await request(cmsPath+"?axis=clarity",{cookie:colleague})).status,200);
      const cmsRaw=await generate(free);
      await server.stop();
      server=await startEditor({...env,STORY_REVIEW_HISTORY_MODE:"standalone"},t);
      // The two hosts use identical account signing, origin, database, scope and receipt key.
      const decisionsBefore=decisions.length;
      const status=await(await request("/api/review")).json();
      assert.deepEqual(status.history,{enabled:true,retentionDays:2,allowFullSource:false,mode:"standalone"});
      assert.deepEqual((await(await request(home)).json()).items,[]);
      for (const [path,cookie] of [[cmsPath,author],[cmsPath+"/export",author],[cmsPath+"?axis=clarity",colleague]]) {
        assert.equal((await request(path,{cookie})).status,404);
      }
      assert.equal((await request(cmsPath+"/grants/"+namedId,{method:"DELETE"})).status,404);
      assert.equal((await persist(from(cmsRaw))).status,409);
      const attached=await generate(input);
      assert.equal(typeof attached.text,"string");
      assert.equal(Object.hasOwn(attached,"saveReceipt"),false);
      if (process.env.STORY_REVIEW_TEST_HISTORY_BROWSER==="1") {
        const {runStandaloneBrowserTrial}=await import("../../tests/browser/private-service-trial.mjs");
        await runStandaloneBrowserTrial({t,serverUrl:server.url,origin,author,colleague,input});
      }
      const personal=await generate(free);
      const draft=from(personal);
      assert.ok(draft.receipt);
      assert.equal((await persist({...draft,input})).status,422);
      assert.equal((await persist({...draft,story})).status,400);
      assert.equal((await persist({...draft,mode:"cms"})).status,400);
      assert.equal((await persist({...draft,sourceRetention:{mode:"full"}})).status,400);
      const saves=await Promise.all([persist(draft),persist(draft)]);
      assert.deepEqual(saves.map(r=>r.status).sort(),[200,201]);
      const personalId=(await saves[0].json()).id,personalPath=home+"/"+personalId;
      const listed=await(await request(home)).json();assert.deepEqual(listed.items.map(row=>row.id),[personalId]);
      const record=await(await request(personalPath)).json();
      assert.equal(record.input.source,null);assert.equal(record.story,null);assert.equal(record.mode,"standalone");
      assert.equal(record.input.draft,free.draft);assert.equal(record.review.profile.length,5);
      assert.equal((await request(personalPath+"?axis=clarity")).status,200);
      const exported=await(await request(personalPath+"/export")).json();assert.deepEqual(exported.review,record.review);
      assert.deepEqual((await(await request(home,{cookie:colleague})).json()).items,[]);
      for (const path of [personalPath,personalPath+"?axis=clarity",personalPath+"/export"]) {
        assert.equal((await request(path,{cookie:colleague})).status,404);
        assert.equal((await request(path,{cookie:null})).status,401);
      }
      assert.equal((await request(personalPath,{method:"DELETE",cookie:colleague})).status,404);
      assert.equal((await request(personalPath+"/grants",{method:"POST",body:{email:"editor@news.example",axis:"clarity"}})).status,404);
      assert.equal((await request(personalPath+"/grants/"+namedId,{method:"DELETE"})).status,404);
      const extra=await generate(free);
      const sourceFreeCounts=await db.query("SELECT count(*) AS n FROM standalone_saved_reviews WHERE scope=$1 AND story IS NULL AND input->'source'='null'::jsonb",[scope]);
      assert.equal(Number(sourceFreeCounts.rows[0].n),1);
      assert.equal(decisions.length,decisionsBefore);
      await server.stop();server=await startEditor(env,t);
      assert.equal((await request(personalPath)).status,404);
      assert.equal((await request(personalPath+"/export")).status,404);
      assert.equal((await persist({...from(extra),story})).status,409);
      assert.ok(!(await(await request(home)).json()).items.some(row=>row.id===personalId));
      assert.equal((await request(cmsPath)).status,200);
      assert.equal((await request(cmsPath+"?axis=clarity",{cookie:colleague})).status,200);
      policyState="down";
      assert.equal((await request(cmsPath)).status,503);
      assert.equal((await request(cmsPath+"?axis=clarity",{cookie:colleague})).status,503);
      policyState="allowed";
      await server.stop();server=await startEditor({...env,STORY_REVIEW_HISTORY_MODE:"standalone"},t);
      assert.equal((await request(personalPath)).status,200);
      assert.equal((await request(personalPath,{method:"DELETE"})).status,204);
      assert.equal((await persist(draft)).status,409);
      assert.deepEqual((await(await request(home)).json()).items,[]);
    });
  });

test("a default self-host offers the editor without exposing private saved-review routes or assets",async t=>{
  const server=await startEditor({STORY_REVIEW_LOCAL_MODEL:"fixture"},t);
  const status=await(await fetch(server.url+"/api/review")).json();
  assert.equal(status.installation,"self-hosted");
  assert.equal(Object.hasOwn(status,"history"),false);
  for(const path of ["/api/saved-reviews","/api/saved-reviews/"+randomUUID(),"/saved-view.html","/saved-reviews.mjs","/saved-review.css"]) {
    assert.equal((await fetch(server.url+path)).status,404);
  }
});

test("the public Pages handler writes only its quota on review and provider failure, including with private settings present",async t=>{
  const {onRequest}=await import("../../functions/api/review.js");
  const {DatabaseSync}=await import("node:sqlite");
  const db=new DatabaseSync(":memory:");
  db.exec(await readFile(new URL("../quota.sql",import.meta.url),"utf8"));
  t.after(()=>db.close());
  const dbCalls=[],challenge=[],logs=[];
  for(const method of ["log","warn","error"]) t.mock.method(console,method,(...line)=>logs.push(line));
  const binding={prepare:sql=>({bind:(...args)=>({first:async()=>{dbCalls.push({sql,args});return db.prepare(sql).get(...args);}})})};
  const env={...privateEnv(),STORY_REVIEW_REVIEW_KEY:"folding-chair",STORY_REVIEW_SITE_KEY:"fixture-site",
    TURNSTILE_SECRET_KEY:"local-test",STORY_REVIEW_DAILY_LIMIT:"5",STORY_REVIEW_REVIEW_DB:binding};
  let upstream=true;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (url==="https://challenges.cloudflare.com/turnstile/v0/siteverify") {
      challenge.push(options.body.get("remoteip"));return Response.json({success:options.body.get("response")==="allow"});
    }
    assert.equal(url,"https://api.openai.com/v1/chat/completions");
    return upstream ? Response.json({choices:[{message:{content:"private-response-fixture"}}]}) : new Response(null,{status:503});
  });
  const make=(body,check="allow")=>onRequest({env,request:new Request("https://public.example/api/review",body===null?{}:{
    method:"POST",headers:{"Content-Type":"application/json","X-Turnstile-Token":check,"CF-Connecting-IP":"192.0.2.34",
      Cookie:"private-cookie-fixture"},body:JSON.stringify(body)})});
  const input={draft:"At noon the fictional desk counted a dozen visitors.",genre:"Report",source:{
    name:"private-notebook-name",text:"A separate notebook recorded twelve entries."}};
  const config=await(await make(null)).json();assert.equal(Object.hasOwn(config,"history"),false);
  assert.equal((await make(input,"deny")).status,403);
  assert.equal((await make({...input,draft:"x".repeat(48001)})).status,413);
  const answer=await(await make(input)).json();
  assert.deepEqual(Object.keys(answer).sort(),["reviewer","text"]);
  upstream=false;assert.equal((await make(input)).status,502);
  const mutations=dbCalls.filter(call=>call.sql.startsWith("INSERT"));
  assert.equal(mutations.length,2);
  for(const {args} of mutations) {
    assert.equal(args[0],"public");assert.match(args[1],/^\d{4}-\d{2}-\d{2}$/);assert.equal(args[2],5);
  }
  assert.deepEqual(db.prepare("SELECT scope,used FROM review_quota").all().map(r=>[r.scope,r.used]),[["public",2]]);
  assert.deepEqual(challenge,["192.0.2.34","192.0.2.34","192.0.2.34"]);
  const saved=JSON.stringify([dbCalls,logs]);
  for(const privateValue of [input.draft,input.source.name,input.source.text,"private-response-fixture","private-cookie-fixture","192.0.2.34"]) {
    assert.ok(!saved.includes(privateValue));
  }
});

test("owner pagination returns every eligible review when the page boundary falls inside one millisecond",
  {skip:!connection},async t=>{
    const {openSavedReviewStore}=await import("../saved-review-store.mjs");
    const {savedReviewService}=await import("../saved-reviews.mjs");
    const env={...privateEnv(),STORY_REVIEW_HISTORY_DATABASE_URL:connection};
    const config=historySettings(env);
    const db=new pg.Pool({connectionString:connection});
    await db.query(await readFile(new URL("../schema/saved-reviews.sql",import.meta.url),"utf8"));
    const store=openSavedReviewStore(config);
    t.after(async()=>{
      await db.query("DELETE FROM saved_reviews WHERE scope=$1",[config.scope]);
      await store.close();await db.end();
    });
    const checks=[];
    const service=savedReviewService(config,store,{fetchPolicy:async(url,{body})=>{
      const call=JSON.parse(body);checks.push(call.story.id);
      return Response.json({allowed:call.story.id!=="hidden",story:call.story,draftHash:call.draftHash});
    }});
    const ids=[];
    for (let i=0;i<16;i++) {
      const id=randomUUID();
      const ref={...story,id:i===3?"hidden":"edition-"+i};
      const provided=new Date("2020-01-02T03:04:05.123Z").toISOString().replace("123Z","123"+String(5+i).padStart(3,"0")+"Z");
      // These inputs differ in PostgreSQL microseconds but map to the same JS Date.
      await db.query("INSERT INTO saved_reviews(scope,id,owner_subject,story,draft_hash,input,review,saved_at,expires_at) "
        +"VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW()+INTERVAL '1 day')",
        [config.scope,id,"google:reporter",ref,"fixture",{draft:i===3?"hidden-private-line":"Article "+i},{},provided]);
      if (i!==3) ids.push(id);
    }
    const times=await db.query("SELECT COUNT(DISTINCT saved_at) AS n FROM saved_reviews WHERE scope=$1",[config.scope]);
    assert.equal(Number(times.rows[0].n),1);
    const endpoint=origin+"/api/saved-reviews";
    const get=(cursor,subject="reporter")=>service.handle(new Request(endpoint+(cursor?"?cursor="+encodeURIComponent(cursor):"")),{subject});
    const first=await(await get()).json();
    assert.ok(first.nextCursor);
    const second=await(await get(first.nextCursor)).json();
    assert.equal(second.nextCursor,null);
    const combined=[...first.items,...second.items];
    assert.deepEqual(combined.map(row=>row.id).sort(),ids.sort());
    assert.equal(checks.length,16);
    assert.ok(!JSON.stringify([first,second]).includes("hidden-private-line"));
    assert.equal((await get(first.nextCursor,"another-person")).status,400);
  });
