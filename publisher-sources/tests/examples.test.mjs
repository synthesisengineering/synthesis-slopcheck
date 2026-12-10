import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import test from "node:test";

import { createAdapterServer } from "../runtime.mjs";
import { createEssayResolver, extractEssay } from "../examples/rajiv-com/adapter.mjs";
import { listenLoopback, runDemo, stopServer } from "../conformance.mjs";
import { createStarterResolver } from "../starter/adapter.mjs";
import { createFixtureSource } from "../starter/fixture-source.mjs";
import { validSourceInstallation } from "../../hosting/article-source-protocol.mjs";
import { articleSources } from "../../hosting/article-sources.mjs";
import { sponsoredReview } from "../../hosting/sponsored-review.mjs";

const fixture = await readFile(new URL("../fixtures/essay-with-profile.html", import.meta.url), "utf8");
const address = "https://rajiv.com/blog/2026/06/12/neighborhood-notebook/";
const preview = {version:1, adapterVersion:"1.0.0", purpose:"preview", principal:null, url:address};
const ending = "She folded the last map along its old crease.";

test("an author's essay keeps the signed story, ordered material and true ending", () => {
  const result = extractEssay(fixture,address);
  assert.equal(result.status,"ok");
  assert.equal(result.article.byline,"Example Correspondent");
  assert.equal(result.article.completeness,"complete");
  assert.equal(result.article.publishedAt,"2026-06-12T12:00:00Z");
  assert.deepEqual(result.article.blocks.map(block=>block.kind),
    ["paragraph","heading","paragraph","list-item","list-item","quote","caption","paragraph"]);
  assert.equal(result.article.blocks[2].text,"Rajiv Pant signed the visitor book, then passed the pen along.");
  assert.equal(result.article.blocks[3].text,"3. Count each entry.");
  assert.equal(result.article.blocks.at(-1).text,ending);
  assert.doesNotMatch(JSON.stringify(result.article.blocks),/About Rajiv Pant|Fictional profile/);
});

test("a story without the profile keeps an editorial heading that names the author", () => {
  const html = fixture.replace(/<aside[\s\S]+?<\/aside>/,"")
    .replace("The entries","About Rajiv Pant");
  const result = extractEssay(html,address);
  assert.equal(result.status,"ok");
  assert.ok(result.article.blocks.some(block=>block.kind==="heading" && block.text==="About Rajiv Pant"));
  assert.equal(result.article.blocks.at(-1).text,ending);
});

test("partial pages disclose a missing ending; a restricted or unmatched page supplies no story", () => {
  const partial = extractEssay(fixture,address,{partial:true});
  assert.equal(partial.article.completeness,"partial");
  assert.match(partial.article.missing.join(" "),/ending/i);
  const interrupted = extractEssay(fixture.slice(0,fixture.indexOf("</article>")),address);
  assert.equal(interrupted.article.completeness,"unknown");
  assert.match(interrupted.article.missing[0],/page ended/i);
  const restricted = fixture.replace("</head>",'<meta property="article:content_tier" content="paid"></head>');
  assert.deepEqual(extractEssay(restricted,address),{status:"denied"});
  assert.deepEqual(extractEssay(fixture,address.replace("neighborhood-notebook","different-edition")),{status:"not_found"});
});

test("the real HTTP adapter authenticates its caller and requests only the selected essay", async t => {
  const calls = [];
  const resolver = createEssayResolver(async (url,options) => {
    calls.push({url:String(url),headers:new Headers(options.headers),redirect:options.redirect});
    return new Response(fixture,{headers:{"Content-Type":"text/html; charset=utf-8"}});
  });
  const token = randomBytes(32).toString("hex");
  const server = createAdapterServer({token,resolve:resolver});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(() => new Promise(resolve=>server.close(resolve)));
  const endpoint = "http://127.0.0.1:"+server.address().port+"/v1/articles/resolve";
  async function request(body, credential=token) {
    return fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+credential},
      body:JSON.stringify(body)});
  }
  assert.equal((await request(preview,randomBytes(32).toString("hex"))).status,401);
  assert.equal((await request({...preview,adapterVersion:"2.0.0"})).status,400);
  assert.deepEqual(calls,[]);
  const outside = await request({...preview,url:"https://news.example.org/stories/gate"});
  assert.deepEqual(await outside.json(),{version:1,adapterVersion:"1.0.0",status:"not_found"});
  const answer = await request(preview);
  assert.equal(answer.status,200);
  assert.equal(answer.headers.get("cache-control"),"no-store");
  assert.equal((await answer.json()).article.blocks.at(-1).text,ending);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,address);
  assert.equal(calls[0].headers.has("authorization"),false);
  assert.equal(calls[0].headers.has("cookie"),false);
  assert.equal(calls[0].redirect,"manual");
});

test("an installation pins the example URL to the corresponding credited publication", async () => {
  const config = JSON.parse(await readFile(new URL("../examples/rajiv-com/installation.example.json",import.meta.url),"utf8"));
  assert.ok(validSourceInstallation(config));
  assert.deepEqual(config.adapters[0].hosts,[new URL(address).hostname]);
  assert.equal(config.adapters[0].version,preview.adapterVersion);
  assert.equal(config.adapters[0].endpoint.endsWith("/v1/articles/resolve"),true);
});

test("the starter sends only the reader subject to its source and reads corrections and withdrawals afresh", async () => {
  const request = {...preview,url:"https://news.example.org/stories/gate-morning",principal:{authority:"google",subject:"demo-editor"}};
  const token = randomBytes(32).toString("hex");
  const calls = [];
  const editions = JSON.parse(await readFile(new URL("../fixtures/published-records.json",import.meta.url),"utf8"));
  const source = structuredClone(editions["gate-morning"]);
  let withdrawn = false;
  const resolve = createStarterResolver({origin:"https://publisher.example.org",token,
    async fetchSource(url,options) {
      calls.push({address:String(url),data:JSON.parse(options.body)});
      assert.equal(new Headers(options.headers).get("authorization"),"Bearer "+token);
      return withdrawn ? new Response("",{status:410}) : Response.json(source);
    }});
  const first = await resolve(request);
  source.copy.at(-1)[1] = "At ten, an editor corrected the count.";
  source.revision = "morning-3";
  const corrected = await resolve(request);
  assert.notEqual(first.article.revision,corrected.article.revision);
  assert.equal(corrected.article.blocks.at(-1).text,source.copy.at(-1)[1]);
  withdrawn = true;
  assert.deepEqual(await resolve(request),{status:"withdrawn"});
  assert.equal(calls.length,3);
  for (const call of calls) {
    assert.deepEqual(call,{address:"https://publisher.example.org/api/stories/gate-morning",data:{principal:request.principal}});
  }
});

test("a rejected source credential returns a terminal outcome to the authenticated caller", async t => {
  const source = await createFixtureSource(randomBytes(32).toString("hex"));
  const origin = await listenLoopback(source);
  t.after(() => stopServer(source));
  const resolve = createStarterResolver({origin,token:randomBytes(32).toString("hex")});
  const decision = await resolve({...preview,url:"https://news.example.org/stories/gate-morning",
    principal:{authority:"google",subject:"demo-editor"}});
  assert.deepEqual(decision,{status:"unavailable"});
});

test("the host spends zero reviews on a preview-only essay and admits one when the publisher grants the model rights", async t => {
  const config = JSON.parse(await readFile(new URL("../examples/rajiv-com/installation.example.json",import.meta.url),"utf8"));
  const callerToken = randomBytes(32).toString("base64url");
  const permitted = [];
  const resolve = createEssayResolver(async () => new Response(fixture,{headers:{"Content-Type":"text/html"}}),permitted);
  const server = createAdapterServer({token:callerToken,resolve});
  const origin = await listenLoopback(server);
  t.after(() => stopServer(server));
  const sources = articleSources(config,{env:{STORY_REVIEW_SOURCE_CALLER_TOKEN:callerToken,
    STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET:randomBytes(32).toString("base64url")},
    fetcher:(url,options) => {
      assert.equal(url,config.adapters[0].endpoint);
      return fetch(origin+new URL(url).pathname,options);
    }});
  const previewed = await sources.preview(new URL(address),null);
  const target = {provider:"ollama",model:"fixture-local"};
  let reservations = 0;
  let modelCalls = 0;
  const settings = {...target,authorizeSource:(receipt,model,signal)=>sources.authorizeReview(receipt,null,model,signal),
    reserve:async () => { reservations++; return true; }, generate:async () => { modelCalls++; return "test response"; }};
  const review = () => sponsoredReview(new Request("https://editor.example.org/api/review",{method:"POST",
    headers:{"Content-Type":"application/json","X-SlopCheck-Article-Source":previewed.publisher.receipt},
    body:JSON.stringify({draft:previewed.text})}),settings);
  assert.equal((await review()).status,403);
  assert.deepEqual({reservations,modelCalls},{reservations:0,modelCalls:0});
  permitted.push(target);
  assert.equal((await review()).status,200);
  assert.deepEqual({reservations,modelCalls},{reservations:1,modelCalls:1});
});

test("the starter exercises the wire, source credential, editions, rights and terminal outcomes", async () => {
  const summary = await runDemo();
  const results = new Map(summary.map(result=>[result.name,result]));
  assert.equal(results.get("Morning edition").outcome,"complete");
  assert.equal(results.get("Evening edition").outcome,"complete");
  assert.equal(results.get("Opening only").outcome,"partial");
  assert.match(results.get("Opening only").reason,/ending/i);
  assert.equal(results.get("Eligible model").outcome,"complete");
  assert.equal(results.get("Restricted model").outcome,"denied");
  assert.equal(results.get("Reader without entitlement").outcome,"denied");
  assert.equal(results.get("Withdrawn story").outcome,"withdrawn");
  assert.equal(results.get("Missing edition").outcome,"not_found");
  assert.equal(results.get("Temporary outage").outcome,"unavailable");
});
