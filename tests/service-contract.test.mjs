import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

import { libraryStory } from "../library-reading.mjs";
import { readArticle } from "../article-review.mjs";
import { serializeReview } from "../review-contract.mjs";
import { machineService } from "../hosting/machine-api.mjs";
import { openRequestStore } from "../hosting/request-store.mjs";

const reviewer = { provider: "recorded", model: "library-example", settings: { mode: "replay" } };
const input = { ...libraryStory.input, draftId: "library-A", assignment: "Explain the Thursday trial." };
const ownRequire = createRequire(new URL("../hosting/package.json", import.meta.url));

function request(path, body, token, key) {
  return new Request("http://localhost" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function localService(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), "slopcheck-api-test-"));
  const store = await openRequestStore({ STORY_REVIEW_API_STATE_DIR: dir });
  t.after(async () => { await store.close(); await rm(dir, { recursive: true, force: true }); });
  const token = randomBytes(32).toString("hex");
  let calls = 0;
  const settings = { token, reviewer, store, reserve: async () => true,
    generate: async () => { calls++; return JSON.stringify(libraryStory.reply); }, ...overrides };
  return { token, service: machineService(settings), calls: () => calls, store, dir, settings };
}

test("the private API returns the browser's exact five readings and each proposed source match", async t => {
  const { service, token } = await localService(t);
  const result = await service(request("/v1/reviews", input, token, "library-trial-A"));
  assert.equal(result.status, 200);
  const review = await result.json();
  const actual = await readArticle(input, () => JSON.stringify(libraryStory.reply));
  assert.deepEqual(review, await serializeReview(input, actual, reviewer));
  assert.deepEqual(review.profile.map(row => row.position), [4,4,4,2,5]);
  assert.ok(review.profile.every(row => input.draft.slice(row.start, row.end) === row.quote && row.nextStep));
  assert.equal(review.factCheck.status, "complete");
  const match = review.factCheck.claims.find(claim => claim.kind === "source-match");
  assert.equal(match.sourceMatch, "pending");
  assert.equal(input.source.text.slice(match.evidence.start, match.evidence.end), match.evidence.quote);
  assert.match(review.inputHash, /^[a-f0-9]{64}$/u);
  assert.match(review.draftHash, /^[a-f0-9]{64}$/u);
  const Ajv = ownRequire("ajv/dist/2020").default;
  const schema = JSON.parse(await readFile(new URL("../hosting/schema/review-result.json", import.meta.url)));
  const validator = new Ajv().compile(schema);
  assert.ok(validator(review), JSON.stringify(validator.errors));
});

test("authorization, method, request bounds and quotas stop work before a model call", async t => {
  const { service, token, calls } = await localService(t, { reserve: async () => false });
  assert.equal((await machineService(null)(request("/v1/reviews", input))).status, 404);
  assert.equal((await service(request("/v1/reviews", input))).status, 401);
  assert.equal((await service(request("/v1/reviews", undefined, token))).status, 405);
  const invalid = [{ ...input, unknown: true }, { ...input, draftId: null }, { ...input, source: {name:"a", text:input.draft} }];
  for (const body of invalid) assert.equal((await service(request("/v1/reviews", body, token))).status, 400);
  assert.equal((await service(request("/v1/reviews", { ...input, draft: "a".repeat(49000) }, token))).status, 413);
  assert.equal((await service(request("/v1/reviews", input, token, "quota-test"))).status, 429);
  const meta = await (await service(request("/v1/reviews/meta", undefined, token))).json();
  assert.equal(meta.reviewer.model, reviewer.model);
  const artifact = await readFile(new URL("../editorial-rubric.json", import.meta.url));
  assert.deepEqual(meta.editorialRubric, {
    version:JSON.parse(artifact).version, sha256:createHash("sha256").update(artifact).digest("hex")
  });
  assert.match(meta.fingerprint, /^[a-f0-9]{64}$/u);
  assert.equal(calls(), 0);
});

test("idempotent replay survives reopening storage and rejects a different revision", async t => {
  const { service, token, calls, dir, settings } = await localService(t);
  const first = await service(request("/v1/reviews", input, token, "repeat"));
  const original = await first.json();
  assert.equal(first.status, 200);
  const secondStore = await openRequestStore({ STORY_REVIEW_API_STATE_DIR: dir });
  t.after(() => secondStore.close());
  const restarted = machineService({ ...settings, store: secondStore });
  assert.deepEqual(await (await restarted(request("/v1/reviews", input, token, "repeat"))).json(), original);
  const conflict = await restarted(request("/v1/reviews", { ...input, assignment: "Other brief." }, token, "repeat"));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, "idempotency_conflict");
  const changedReviewer = machineService({ ...settings, store: secondStore, reviewer: { ...reviewer, model: "next" } });
  assert.equal((await changedReviewer(request("/v1/reviews", input, token, "repeat"))).status, 409);
  assert.equal(calls(), 1);
});

test("partial fact results and withheld ratings remain distinct from the five writing decisions", async t => {
  const reply = structuredClone(libraryStory.reply);
  reply.profile[2].rating = "Insufficient evidence";
  reply.facts = { paragraph:2, quote:"brought twice as many people", kind:"supported" };
  const { service, token } = await localService(t, {generate: async () => JSON.stringify(reply)});
  const review = await (await service(request("/v1/reviews", input, token))).json();
  assert.equal(review.profile[2].position, null);
  assert.equal(review.profile.length, 5);
  assert.equal(review.factCheck.status, "partial");
  assert.ok(review.factCheck.claims.some(x => x.quote === "brought twice as many people" && x.kind === "fact-to-check"));
  const noSource = await (await service(request("/v1/reviews", {...input, source:null},token))).json();
  assert.equal(noSource.factCheck.status, "no-source");
  assert.equal(noSource.factCheck.incomplete, true);
});

test("a pending or indeterminate provider call cannot be charged a second time by a retry", async t => {
  let start;
  const entered = new Promise(resolve => { start = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let count = 0;
  const { service, token } = await localService(t, {generate: async () => { count++; start(); await gate; throw new Error("timeout"); }});
  const first = service(request("/v1/reviews", input, token, "interrupted"));
  await entered;
  assert.equal((await service(request("/v1/reviews", input, token, "interrupted"))).status, 409);
  release();
  assert.equal((await first).status, 502);
  const repeated = await service(request("/v1/reviews", input, token, "interrupted"));
  assert.equal((await repeated.json()).error.code, "provider_indeterminate");
  assert.equal(count, 1);
});

test("the installed HTTP service and official MCP client use one reviewer and receive identical validated results", async t => {
  const { createServer } = await import("node:http");
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { fileURLToPath } = await import("node:url");
  const { Client } = ownRequire("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = ownRequire("@modelcontextprotocol/sdk/client/stdio.js");
  const dir = await mkdtemp(join(tmpdir(), "slopcheck-api-wire-"));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const token = randomBytes(32).toString("hex");
  const received = [];
  const ollama = createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.writeHead(200, {"Content-Type":"application/json"});
    res.end(JSON.stringify({ message:{content:JSON.stringify(libraryStory.reply)} }));
  });
  ollama.listen(0,"127.0.0.1");
  await once(ollama,"listening");
  t.after(() => { ollama.closeAllConnections(); ollama.close(); });
  const app = spawn(process.execPath, [fileURLToPath(new URL("../hosting/server.mjs",import.meta.url))], {
    env:{PATH:process.env.PATH, PORT:"0", STORY_REVIEW_LOCAL_MODEL:"example-reader",
      STORY_REVIEW_OLLAMA_URL:"http://127.0.0.1:" + ollama.address().port,
      STORY_REVIEW_API_TOKEN:token, STORY_REVIEW_API_STATE_DIR:dir},
    stdio:["ignore","pipe","pipe"],
  });
  t.after(async () => {
    if (app.exitCode === null && !app.signalCode) { const stopped = once(app,"exit"); app.kill(); await stopped; }
  });
  const port = await new Promise((resolve,reject) => {
    let output = "", errors = "";
    const timer = setTimeout(() => reject(new Error("The test service did not become ready.")), 12000);
    app.stderr.on("data", chunk => { errors += chunk; });
    app.stdout.on("data", chunk => {
      output += chunk;
      const match = /listening on port (\d+)/.exec(output);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    app.once("exit", () => { clearTimeout(timer); reject(new Error("The test service exited: " + errors)); });
  });
  const base = "http://127.0.0.1:" + port;
  const headers = {Authorization:"Bearer " + token};
  assert.equal((await fetch(base + "/v1/reviews/meta")).status, 401);
  assert.equal((await fetch(base + "/v1/schema/openapi.json",{headers})).status, 200);
  const health = await (await fetch(base + "/healthz")).json();
  assert.equal(health.ready,true);
  const transport = new StdioClientTransport({
    command:process.execPath, args:[fileURLToPath(new URL("../hosting/mcp.mjs", import.meta.url))],
    env:{PATH:process.env.PATH, STORY_REVIEW_API_TOKEN:token, STORY_REVIEW_API_URL:base},
    stderr:"pipe",
  });
  const client = new Client({name:"slopcheck-integration-test",version:"1.0"});
  t.after(() => client.close());
  await client.connect(transport);
  const {tools} = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ["get_review_configuration","review_article"]);
  assert.ok(tools[1].outputSchema.properties.profile);
  const meta = (await client.callTool({name:"get_review_configuration",arguments:{}})).structuredContent;
  assert.deepEqual(meta, await (await fetch(base + "/v1/reviews/meta",{headers})).json());
  const key = "mcp-http-parity";
  const modelReview = await client.callTool({name:"review_article",
    arguments:{...input, idempotencyKey:key, expectedFingerprint:meta.fingerprint}});
  assert.ok(!modelReview.isError, JSON.stringify(modelReview.content));
  assert.deepEqual(modelReview.structuredContent.editorialRubric, meta.editorialRubric);
  const viaHttp = await fetch(base + "/v1/reviews", {method:"POST",body:JSON.stringify(input),
    headers:{...headers,"Content-Type":"application/json","Idempotency-Key":key}});
  assert.equal(viaHttp.status,200);
  assert.deepEqual(await viaHttp.json(), modelReview.structuredContent);
  assert.equal(received.length,1);
  const prompt = JSON.parse(received[0].messages.find(row => row.role === "user").content);
  assert.equal(prompt.assignment, input.assignment);
  assert.ok(!("draftId" in prompt));
  assert.equal(prompt.draft.length,9);
  const drift = await client.callTool({name:"review_article",arguments:{...input,expectedFingerprint:"0".repeat(64)}});
  assert.equal(drift.isError,true);
  assert.match(drift.content[0].text,/configuration_changed/);
  assert.equal(received.length,1);
});
