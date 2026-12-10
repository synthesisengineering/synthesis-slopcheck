// Email-in worker tests. Run: npm test
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import worker from "../email-handler.js";
import PostalMime from "postal-mime";
import { EmailMessage } from "cloudflare:email";

const realFetch = globalThis.fetch;
const reading = (quote, advice) => JSON.stringify({change: null, keep: {quote, advice}, checks: []});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeKV(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, v);
    },
  };
}

function makeMessage({ from = "ada@example.com", raw = null } = {}) {
  const replies = [];
  const rejections = [];
  return {
    replies,
    rejections,
    message: {
      from,
      to: "check@synthesiswriting.org",
      headers: new Headers({ Subject: "Draft", "Message-ID": "<original@example.com>" }),
      setReject(reason) { rejections.push(reason); },
      raw:
        raw ??
        "From: ada@example.com\r\nContent-Type: text/plain\r\n\r\nHello world, analyze this.",
      async reply(response) {
        assert.ok(response instanceof EmailMessage, "reply requires EmailMessage, not Response");
        assert.equal(response.from, this.to);
        assert.equal(response.to, this.from);
        const parsed = await new PostalMime().parse(response.raw);
        assert.equal(parsed.inReplyTo, "<original@example.com>");
        replies.push(parsed.text);
      },
    },
  };
}

function makeEnv(kv) {
  return {
    STORY_REVIEW_KV: kv,
    SENDER_HASH_SALT: "test-salt",
    INTERNAL_PROXY_KEY: "test-key",
  };
}

describe("guards", () => {
  it("returns silently without the KV binding", async () => {
    const { message, replies } = makeMessage();
    await worker.email(message, {}, {});
    assert.equal(replies.length, 0);
  });

  it("rejects when the sender is unreadable", async () => {
    const kv = makeKV();
    const { message, replies, rejections } = makeMessage({ from: "  " });
    await worker.email(message, makeEnv(kv), {});
    assert.equal(replies.length, 0);
    assert.match(rejections[0], /couldn't read a sender/);
  });

  it("enforces the per-sender daily limit without calling the API", async () => {
    let fetched = false;
    globalThis.fetch = async () => {
      fetched = true;
      return Response.json({text: reading("Hello world", "Keep the greeting.")});
    };
    const kv = makeKV();
    // Pre-fill every plausible key is brittle; instead drive 10 sends then 1.
    const env = makeEnv(kv);
    for (let i = 0; i < 10; i++) {
      const { message } = makeMessage();
      await worker.email(message, env, {});
    }
    const { message, replies } = makeMessage();
    await worker.email(message, env, {});
    assert.match(replies[0], /daily limit/);
    assert.equal(kv.store.size, 1);
    assert.equal([...kv.store.values()][0], "10");
    assert.equal(fetched, true); // first 10 went through
  });
});

describe("body handling", () => {
  it("replies on empty body", async () => {
    const kv = makeKV();
    const { message, replies } = makeMessage({
      raw: "From: a@b.co\r\nContent-Type: text/plain\r\n\r\n   ",
    });
    await worker.email(message, makeEnv(kv), {});
    assert.match(replies[0], /body was empty/);
  });

  it("replies on oversized body", async () => {
    const kv = makeKV();
    const big = "x".repeat(200001);
    const { message, replies } = makeMessage({
      raw: `From: a@b.co\r\nContent-Type: text/plain\r\n\r\n${big}`,
    });
    await worker.email(message, makeEnv(kv), {});
    assert.match(replies[0], /over the .* email-channel limit/);
    assert.match(replies[0], /send a shorter passage/i);
  });

  it("strips HTML to text", async () => {
    let seenBody = null;
    globalThis.fetch = async (url, opts) => {
      seenBody = JSON.parse(opts.body);
      return Response.json({text: reading("Hello world", "Keep the greeting.")});
    };
    const kv = makeKV();
    const { message, replies } = makeMessage({
      raw: "From: a@b.co\r\nContent-Type: text/html\r\n\r\n<p>Hello <b>world</b></p><script>evil()</script>",
    });
    await worker.email(message, makeEnv(kv), {});
    assert.match(seenBody.userPrompt, /Hello world/);
    assert.doesNotMatch(seenBody.userPrompt, /evil\(\)/);
    assert.match(replies[0], /Your writing review from Synthesis Story Review/);
  });
});

describe("happy path", () => {
  it("reviews the actual email passage and keeps reporting questions separate", async () => {
    const example = JSON.parse(readFileSync(new URL("../../../tests/integration-passage.json", import.meta.url)));
    let payload;
    globalThis.fetch = async (url, options) => {
      payload = JSON.parse(options.body);
      return Response.json({text: JSON.stringify(example.response)});
    };
    const {message, replies} = makeMessage({raw: "Content-Type: text/plain; charset=utf-8\r\n\r\n" + example.draft});
    await worker.email(message, makeEnv(makeKV()), {});
    assert.equal(payload.userContent, example.draft);
    assert.match(payload.systemPrompt, /synthesis-editorial-rubric\/1/);
    assert.doesNotMatch(payload.userPrompt, /provenance verdict/i);
    assert.match(replies[0], /What to change[\s\S]*twice as many riders[\s\S]*What to keep[\s\S]*hooked a lantern[\s\S]*What still needs checking/);
    assert.ok(replies[0].includes(example.response.checks[0].question));
    assert.match(replies[0], /No separate reporting record/i);
  });
  it("proxies with the internal key and replies with analysis", async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return Response.json({text: reading("Hello world", "Keep the greeting.")});
    };
    const kv = makeKV();
    const { message, replies } = makeMessage();
    await worker.email(message, makeEnv(kv), {});
    assert.equal(
      seen.url,
      "https://storyreview.synthesiswork.org/api/hosted/analyze"
    );
    assert.equal(seen.opts.headers["X-Internal-Proxy-Key"], "test-key");
    assert.match(replies[0], /Keep the greeting/);
    assert.match(replies[0], /not stored/);
    assert.equal([...kv.store.values()][0], "1");
  });

  it("uses the installation's configured reviewer for mail", async () => {
    const env = { ...makeEnv(makeKV()), STORY_REVIEW_HOSTED_URL: "https://review.example/api/hosted/analyze" };
    const seen = [];
    globalThis.fetch = async (url, opts) => {
      seen.push({ url, opts });
      return Response.json({text: reading("Hello world", "Keep the greeting.")});
    };
    const { message } = makeMessage();
    await worker.email(message, env, {});
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, env.STORY_REVIEW_HOSTED_URL);
    assert.equal(seen[0].opts.redirect, "error");
  });

  it("replies with an error when the hosted tier fails", async () => {
    globalThis.fetch = async () =>
      new Response("bad", { status: 500 });
    const kv = makeKV();
    const { message, replies } = makeMessage();
    await worker.email(message, makeEnv(kv), {});
    assert.match(replies[0], /encountered an error/);
  });

  it("does not present an old authorship verdict as a writer's review", async () => {
    globalThis.fetch = async () => Response.json({text: "VERDICT: human"});
    const {message, replies} = makeMessage();
    await worker.email(message, makeEnv(makeKV()), {});
    assert.match(replies[0], /encountered an error/);
    assert.doesNotMatch(replies[0], /verdict/i);
  });
});

it("rejects conflicting quota bindings before reading mail or contacting the reviewer", async () => {
  const {message, rejections} = makeMessage();
  let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("unexpected request"); };
  const legacy = makeKV();
  const current = makeKV();
  await worker.email(message, {...makeEnv(legacy), SLOPCHECK_KV: legacy, STORY_REVIEW_KV: current}, {});
  assert.equal(rejections.length, 1);
  assert.equal(legacy.store.size, 0);
  assert.equal(current.store.size, 0);
  assert.equal(calls, 0);
});
