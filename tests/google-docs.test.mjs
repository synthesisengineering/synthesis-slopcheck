import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../integrations/google-docs/Code.gs", import.meta.url), "utf8");
function installation(settings = {}) {
  const requests = [];
  const context = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => settings[key] || null }) },
    UrlFetchApp: { fetch: (url, options) => {
      requests.push({ url, options });
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ text: "A saved reading." }) };
    } }
  };
  vm.runInNewContext(source, context);
  return { service: context, requests };
}

test("a Docs installation without an operator reviewer keeps the draft in Google Docs", () => {
  const { service, requests } = installation();
  assert.equal(service.hasHostedReviewer(), false);
  assert.throws(() => service.analyzeText("A fictional draft.", {}), /choose a provider/i);
  assert.equal(requests.length, 0);
});

test("a configured Docs review goes to the installation operator with its assigned credential", () => {
  const { service, requests } = installation({
    SLOPCHECK_HOSTED_URL: "https://review.example/api/hosted/analyze",
    SLOPCHECK_INTERNAL_KEY: "disposable-fixture"
  });
  assert.equal(service.hasHostedReviewer(), true);
  assert.equal(service.analyzeText("A fictional draft.", {}), "A saved reading.");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://review.example/api/hosted/analyze");
  assert.equal(requests[0].options.headers["X-Internal-Proxy-Key"], "disposable-fixture");
  assert.equal(requests[0].options.followRedirects, false);
  assert.equal(JSON.parse(requests[0].options.payload).userContent, "A fictional draft.");
});

test("a missing key for the selected provider cannot send a draft to the installation reviewer", () => {
  const { service, requests } = installation({
    SLOPCHECK_HOSTED_URL: "https://review.example/api/hosted/analyze", SLOPCHECK_INTERNAL_KEY: "disposable-fixture"
  });
  assert.throws(() => service.analyzeText("A fictional draft.", { useByok: true, byokProvider: "openai" }), /key/i);
  assert.equal(requests.length, 0);
});
