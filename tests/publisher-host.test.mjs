import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readArticle } from "../article-review.mjs";
import { libraryStory } from "../library-reading.mjs";

async function listen(t, server) {
  const ready = once(server,"listening");
  server.listen(0,"127.0.0.1");
  await ready;
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return server.address().port;
}

async function jsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString());
}

async function startEditor(t, env) {
  const entry = fileURLToPath(new URL("../hosting/server.mjs",import.meta.url));
  const app = spawn(process.execPath,[entry],{env:{PATH:process.env.PATH,PORT:"0",...env},stdio:["ignore","pipe","pipe"]});
  t.after(async () => {
    if (app.exitCode === null && !app.signalCode) {
      const exited = once(app,"exit");
      app.kill();
      await exited;
    }
  });
  return new Promise((resolve,reject) => {
    let output = "", errors = "";
    const timer = setTimeout(()=>reject(new Error("The test editor did not become ready.")),12000);
    app.stderr.on("data",chunk=>{ errors += chunk; });
    app.stdout.on("data",chunk=>{
      output += chunk;
      const match = /listening on port (\d+)/u.exec(output);
      if (match) { clearTimeout(timer); resolve("http://127.0.0.1:"+match[1]); }
    });
    app.once("exit",()=>{ clearTimeout(timer); reject(new Error("The test editor exited. "+errors)); });
  });
}

test("the installed editor previews an edition over trusted TLS and rechecks it before sending the reporter's edits", async t => {
  const dir = await mkdtemp(join(tmpdir(),"slopcheck-source-host-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const cert = join(dir,"adapter.pem");
  const key = join(dir,"adapter.key");
  const config = join(dir,"tls.conf");
  await writeFile(config,"[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=local\n[dn]\nCN=localhost\n[local]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=CA:TRUE\n");
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-config",config,
    "-keyout",key,"-out",cert],{stdio:"ignore"});

  const url = "https://news.example.org/stories/library";
  const reviewer = {provider:"ollama",model:"library-fixture"};
  const credential = randomBytes(32).toString("base64url");
  const requests = [], prompts = [];
  const article = {canonicalUrl:url,title:"Thursday after six",publication:"Example Gazette",
    completeness:"complete",revision:"1",blocks:libraryStory.input.draft.split(/\n\s*\n/u).map(text=>({kind:"paragraph",text}))};
  const edition = {version:1,adapterVersion:"1.0.0",status:"ok",article,rights:{reviewers:[reviewer]}};
  let answer = edition;
  const adapter = httpsServer({cert:await readFile(cert),key:await readFile(key)},async (req,res)=>{
    if (req.headers.authorization !== "Bearer "+credential || req.url !== "/v1/articles/resolve") {
      res.writeHead(401); res.end(); return;
    }
    requests.push(await jsonBody(req));
    res.writeHead(200,{"Content-Type":"application/json"}); res.end(JSON.stringify(answer));
  });
  const adapterPort = await listen(t,adapter);
  const recordedReviewer = httpServer(async (req,res)=>{
    const job = await jsonBody(req);
    prompts.push(JSON.parse(job.messages.find(message=>message.role==="user").content));
    res.writeHead(200,{"Content-Type":"application/json"});
    res.end(JSON.stringify({message:{content:JSON.stringify(libraryStory.reply)}}));
  });
  const modelPort = await listen(t,recordedReviewer);
  const route = {id:"desk",version:"1.0.0",hosts:["news.example.org"],pathPrefixes:["/stories"],identity:"none",
    endpoint:"https://127.0.0.1:"+adapterPort+"/v1/articles/resolve",auth:{type:"bearer-env",env:"SLOPCHECK_SOURCE_CALLER_TOKEN"}};
  const manifest = join(dir,"sources.json");
  await writeFile(manifest,JSON.stringify({version:1,adapters:[route,
    {...route,id:"staff",hosts:["staff.example.org"],identity:"required"}]}));
  const base = await startEditor(t,{NODE_EXTRA_CA_CERTS:cert,STORY_REVIEW_LOCAL_MODEL:reviewer.model,
    STORY_REVIEW_OLLAMA_URL:"http://127.0.0.1:"+modelPort,STORY_REVIEW_ARTICLE_SOURCES:manifest,
    STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET:randomBytes(32).toString("base64url"),STORY_REVIEW_SOURCE_CALLER_TOKEN:credential});
  const post = (path,body,headers={}) => fetch(base+path,{method:"POST",
    headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
  assert.equal((await fetch(base+"/")).status,200);
  const settings = await (await fetch(base+"/api/review")).json();
  assert.deepEqual(settings.publisherSources,{configured:true});
  assert.deepEqual(settings.reviewer,reviewer);
  assert.equal(requests.length,0);
  const privatePreview = await post("/api/import",{url:"https://staff.example.org/stories/library"});
  assert.equal(privatePreview.status,403);
  assert.equal((await privatePreview.json()).code,"publisher_access");
  assert.equal(requests.length,0);

  const response = await post("/api/import",{url});
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  const preview = await response.json();
  assert.equal(preview.text,libraryStory.input.draft);
  assert.deepEqual(requests,[{version:1,adapterVersion:"1.0.0",purpose:"preview",url,principal:null}]);
  assert.equal(prompts.length,0);
  const headers = {"X-SlopCheck-Article-Source":preview.publisher.receipt};
  const draft = preview.text+"\n\nThe reporter checked the closing time again.";
  const input = {...libraryStory.input,draft};
  const accepted = await post("/api/review",input,headers);
  assert.equal(accepted.status,200);
  const result = await accepted.json();
  assert.equal(result.saveReceipt,undefined);
  assert.equal((await readArticle(input,()=>result.text)).profile.length,5);
  assert.equal(prompts[0].draft.at(-1).text,"The reporter checked the closing time again.");
  assert.deepEqual(requests.at(-1),{version:1,adapterVersion:"1.0.0",purpose:"review",url,principal:null,reviewer});

  for (const [next, code] of [
    [{...edition,rights:{reviewers:[]}},"publisher_reviewer_denied"],
    [{...edition,article:{...article,revision:"2"}},"publisher_changed"],
    [{version:1,adapterVersion:"1.0.0",status:"withdrawn"},"publisher_access"]
  ]) {
    answer=next;
    const rejected=await post("/api/review",input,headers);
    assert.equal((await rejected.json()).code,code);
    assert.equal(prompts.length,1);
  }
  answer={...edition,article:{...article,completeness:"partial",missing:["Sunday's follow-up"]}};
  const partial=await (await post("/api/import",{url})).json();
  assert.equal(partial.knownIncomplete,true);
  const partialReview=await post("/api/review",input,{"X-SlopCheck-Article-Source":partial.publisher.receipt});
  assert.equal(partialReview.status,200);
  assert.match(prompts.at(-1).scope,/excerpt/u);
  const beforePaste=requests.length;
  assert.equal((await post("/api/review",input)).status,200);
  assert.equal(requests.length,beforePaste);
  assert.equal(prompts.at(-1).scope,undefined);
});
