import { installationSettings } from "../hosting/installation-settings.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { validSourceRequest, validSourceResult } from "../hosting/article-source-protocol.mjs";
import { createAdapterServer, isEntryPoint, operationPath, readBytes, serviceToken } from "./runtime.mjs";
import { createStarterResolver } from "./starter/adapter.mjs";
import { createFixtureSource } from "./starter/fixture-source.mjs";

function checkEndpoint(address) {
  const url = new URL(address);
  const local = url.protocol === "http:" && ["127.0.0.1","[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password || url.hash || url.search) {
    throw new Error("Use an operator-supplied HTTPS endpoint or a loopback fixture.");
  }
  return url;
}

export function listenLoopback(server) {
  const ready = once(server,"listening");
  server.listen(0,"127.0.0.1");
  return ready.then(()=>"http://127.0.0.1:"+server.address().port);
}

export function stopServer(server) {
  return new Promise((resolve,reject) => server.close(error=>error ? reject(error) : resolve()));
}

export async function runCases(definition,endpoint,token) {
  const url = checkEndpoint(endpoint);
  serviceToken(token);
  const {adapter,cases} = definition;
  assert.ok(Array.isArray(cases) && cases.length && cases.some(c=>c.expect.status==="ok") &&
    cases.some(c=>c.expect.status!=="ok"),"Include a permitted edition and a rejected edition.");
  const results = [];
  for (const item of cases) {
    const story = new URL(item.url);
    const paths = adapter.pathPrefixes?.length ? adapter.pathPrefixes : ["/"];
    const prefix = paths.find(path => path === "/" || story.pathname === path || story.pathname.startsWith(path.replace(/\/$/,"")+"/"));
    assert.ok(adapter.hosts.includes(story.hostname) && prefix,item.name+": expected a declared story host and path");
    const request = {version:1,adapterVersion:adapter.version,url:story.href,purpose:item.reviewer ? "review" : "preview",
      principal:Object.hasOwn(item,"principal") ? item.principal : definition.principal ?? null};
    if (item.reviewer) request.reviewer = item.reviewer;
    assert.ok(validSourceRequest(request),item.name+": invalid request fixture");
    const response = await fetch(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(12000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(request)});
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(item.name+": adapter returned HTTP "+response.status);
    }
    const answer = JSON.parse((await readBytes(response.body,1024*1024)).toString("utf8"));
    assert.ok(validSourceResult(answer),item.name+": invalid result envelope");
    assert.equal(answer.adapterVersion,request.adapterVersion,item.name+": adapter version differs from the pin");
    assert.equal(answer.status,item.expect.status,item.name+": unexpected source outcome");
    let outcome = answer.status;
    let reason;
    if (outcome === "ok") {
      const {status,lastBlock,...expected} = item.expect;
      for (const [key,value] of Object.entries(expected)) {
        assert.deepEqual(answer.article[key],value,item.name+": unexpected "+key);
      }
      assert.equal(answer.article.canonicalUrl,item.expect.canonicalUrl ?? story.href,item.name+": wrong canonical edition");
      if (lastBlock) assert.equal(answer.article.blocks.at(-1).text,lastBlock,item.name+": ending differs");
      outcome = answer.article.completeness;
      reason = answer.article.missing?.join(" ");
    }
    results.push({name:item.name,source:adapter.id+"@"+answer.adapterVersion,
      rule:story.hostname+prefix,outcome,...(reason ? {reason} : {})});
  }
  return results;
}

export async function runDemo() {
  const sourceToken = randomBytes(32).toString("base64url");
  const callerToken = randomBytes(32).toString("base64url");
  const source = await createFixtureSource(sourceToken);
  const sourceOrigin = await listenLoopback(source);
  try {
    const adapter = createAdapterServer({token:callerToken,resolve:createStarterResolver({origin:sourceOrigin,token:sourceToken})});
    const adapterOrigin = await listenLoopback(adapter);
    try {
      const definition = JSON.parse(await readFile(new URL("./fixtures/starter-cases.json",import.meta.url),"utf8"));
      return await runCases(definition,adapterOrigin+operationPath,callerToken);
    } finally {
      await stopServer(adapter);
    }
  } finally {
    await stopServer(source);
  }
}

if (isEntryPoint(import.meta.url)) {
  try {
    const {values} = parseArgs({options:{endpoint:{type:"string"},cases:{type:"string"},help:{type:"boolean"}}});
    if (values.help) {
      console.log("node publisher-sources/conformance.mjs [--endpoint <adapter operation URL> --cases <JSON cases file>]");
      console.log("The default starts two local fixture services. For your endpoint, set STORY_REVIEW_SOURCE_CALLER_TOKEN.");
    } else {
      if (Boolean(values.endpoint)!==Boolean(values.cases)) throw new Error("Supply both --endpoint and --cases.");
      const results = values.endpoint
        ? await runCases(JSON.parse(await readFile(values.cases,"utf8")),values.endpoint,installationSettings(process.env).STORY_REVIEW_SOURCE_CALLER_TOKEN)
        : await runDemo();
      for (const result of results) console.log([result.name,result.rule,result.source,result.outcome,result.reason].filter(Boolean).join(" | "));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
