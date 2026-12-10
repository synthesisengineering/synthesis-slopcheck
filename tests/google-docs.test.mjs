import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../integrations/google-docs/Code.gs", import.meta.url), "utf8");
const companion = readFileSync(new URL("../integrations/google-docs/EditorialReview.gs", import.meta.url), "utf8");
const example = JSON.parse(readFileSync(new URL("./integration-passage.json", import.meta.url)));
const defaultReading = JSON.stringify({change: null, keep: {quote: "A fictional draft.", advice: "A saved reading."}, checks: []});
function installation(settings = {}, reading = defaultReading) {
  const requests = [];
  const context = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => settings[key] ?? null }) },
    UrlFetchApp: { fetch: (url, options) => {
      requests.push({ url, options });
      const result = url.includes("openai.com") ? {choices: [{message: {content: reading}}]} : {text: reading};
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(result) };
    } }
  };
  vm.runInNewContext(companion + "\n" + source, context);
  return { service: context, requests };
}

test("the Docs action returns a passage edit and a separate reporting question with either funding route", () => {
  for (const options of [{}, {useByok: true, byokProvider: "openai", byokKey: "fixture"}]) {
    const {service, requests} = installation({STORY_REVIEW_HOSTED_URL: "https://review.example/api/hosted/analyze",
      STORY_REVIEW_INTERNAL_KEY: "fixture"}, JSON.stringify(example.response));
    const report = service.analyzeText(example.draft, options);
    const payload = JSON.parse(requests[0].options.payload);
    const system = options.useByok ? payload.messages[0].content : payload.systemPrompt;
    assert.match(system, /synthesis-editorial-rubric\/1/);
    assert.match(report, /What to change[\s\S]*What to keep[\s\S]*What still needs checking/);
    assert.ok(report.includes(example.response.keep.quote));
    assert.ok(report.includes(example.response.checks[0].question));
    assert.match(report, /No separate reporting record/i);
  }
});

test("a Docs installation without an operator reviewer keeps the draft in Google Docs", () => {
  const { service, requests } = installation();
  assert.equal(service.hasHostedReviewer(), false);
  assert.throws(() => service.analyzeText("A fictional draft.", {}), /choose a provider/i);
  assert.equal(requests.length, 0);
});

test("a configured Docs review goes to the installation operator with its assigned credential", () => {
  const { service, requests } = installation({
    STORY_REVIEW_HOSTED_URL: "https://review.example/api/hosted/analyze",
    STORY_REVIEW_INTERNAL_KEY: "disposable-fixture"
  });
  assert.equal(service.hasHostedReviewer(), true);
  assert.match(service.analyzeText("A fictional draft.", {}), /What to keep\n“A fictional draft\.”\nA saved reading\./);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://review.example/api/hosted/analyze");
  assert.equal(requests[0].options.headers["X-Internal-Proxy-Key"], "disposable-fixture");
  assert.equal(requests[0].options.followRedirects, false);
  assert.equal(JSON.parse(requests[0].options.payload).userContent, "A fictional draft.");
});

test("the Docs sidebar preserves valid findings when a different quoted passage is absent", () => {
  const missing = {quote: "invented wording", advice: "Insert a fabricated detail."};
  const reading = {...example.response, keep: missing, checks: [{quote: missing.quote, question: "Where is it?"}]};
  const {service} = installation({STORY_REVIEW_HOSTED_URL: "https://review.example/review",
    STORY_REVIEW_INTERNAL_KEY: "fixture"}, JSON.stringify(reading));
  const report = service.analyzeText(example.draft, {});
  assert.ok(report.includes(example.response.change.advice));
  assert.match(report, /No passage-backed detail to keep/);
  assert.match(report, /could not be linked/);
  assert.doesNotMatch(report, /invented wording|fabricated detail|Where is it/);
});

test("a missing key for the selected provider cannot send a draft to the installation reviewer", () => {
  const { service, requests } = installation({
    STORY_REVIEW_HOSTED_URL: "https://review.example/api/hosted/analyze", STORY_REVIEW_INTERNAL_KEY: "disposable-fixture"
  });
  assert.throws(() => service.analyzeText("A fictional draft.", { useByok: true, byokProvider: "openai" }), /key/i);
  assert.equal(requests.length, 0);
});

test("both generations of operator properties resolve before a draft can leave Docs", () => {
  for (const prefix of ["STORY_REVIEW_", "SLOPCHECK_"]) {
    const {service, requests} = installation({
      [prefix + "HOSTED_URL"]: "https://editor.example/review",
      [prefix + "INTERNAL_KEY"]: "disposable-fixture"
    });
    assert.equal(service.hasHostedReviewer(), true);
    service.analyzeText("A fictional draft.", {});
    assert.equal(requests[0].url, "https://editor.example/review");
  }
  const {service, requests} = installation({STORY_REVIEW_HOSTED_URL: "https://new.example/review",
    SLOPCHECK_HOSTED_URL: "https://other.example/review", STORY_REVIEW_INTERNAL_KEY: "private-fixture"});
  assert.throws(() => service.analyzeText("A fictional draft.", {}), /STORY_REVIEW_HOSTED_URL/);
  assert.equal(requests.length, 0);
});
