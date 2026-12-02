import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const guide = JSON.parse(await readFile(new URL("../footbridge-guide.json", import.meta.url), "utf8"));

test("a journalist can inspect all five ratings and both outstanding claims after a partial fact check", async t => {
  const server = spawn(process.execPath, [fileURLToPath(new URL("../../hosting/server.mjs", import.meta.url))], {
    env: { PORT: "0", SLOPCHECK_LOCAL_MODEL: "fixture" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => server.kill());
  const output = createInterface({ input: server.stdout });
  const { value: ready } = await output[Symbol.asyncIterator]().next();
  output.close();
  const port = /^SlopCheck is listening on port (\d+)$/.exec(ready)?.[1];
  assert.ok(port, "the application server started");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  let reply = guide.reply;
  let calls = 0;
  await page.route("**/api/review", async route => {
    if (route.request().method() !== "POST") return route.continue();
    calls++;
    assert.deepEqual(route.request().postDataJSON(), guide.input);
    await route.fulfill({ json: { text: JSON.stringify(reply) } });
  });
  await page.goto("http://127.0.0.1:" + port);
  const draft = page.getByRole("textbox", { name: "Your draft" });
  await draft.fill(guide.input.draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(guide.input.source.name);
  await page.getByLabel("Passage from the record").fill(guide.input.source.text);
  await page.locator("#review-settings > summary").click();
  await page.getByLabel("Article type").selectOption(guide.input.genre);
  await page.locator("#review-settings > summary").click();
  const submit = page.getByRole("button", { name: "Review my draft", exact: true });
  await submit.click();
  await page.getByRole("heading", { name: "Your article review" }).waitFor();
  const rows = page.locator(".quality-row");
  assert.equal(await rows.count(), 5);
  for (const [i, item] of guide.reply.profile.entries()) {
    const row = rows.nth(i);
    await row.locator("summary").click();
    assert.equal(await row.locator(".quality-word").innerText(), item.rating);
    assert.equal(await row.locator("mark").innerText(), item.quote);
    assert.equal(await row.locator("p").innerText(), item.reason);
    await row.getByRole("button", { name: "Find in draft" }).click();
    assert.equal(await draft.evaluate(box => box.value.slice(box.selectionStart, box.selectionEnd)), item.quote);
    await row.locator("summary").click();
  }
  await page.getByRole("button", { name: "Radar chart" }).click();
  assert.ok(await page.getByRole("img", { name: "Writing quality profile" }).isVisible());
  const facts = page.locator(".fact-panel");
  const factSummary = facts.locator(":scope > summary");
  assert.match(await factSummary.innerText(), /Incomplete.*2 claims to check/s);
  await factSummary.click();
  for (const fact of guide.reply.facts) {
    const claim = facts.getByRole("button", { name: fact.quote + " Needs checking" });
    await claim.click();
    assert.equal(await page.locator(".writing-note:visible mark").first().innerText(), fact.quote);
    assert.ok(await page.getByRole("button", { name: "Keep as written" }).isVisible());
  }
  await page.getByRole("button", { name: "Keep as written" }).click();
  assert.match(await factSummary.innerText(), /2 claims to check/);
  assert.equal(calls, 1);
  assert.equal(await draft.inputValue(), guide.input.draft);

  // A missing list needs a manual reading. An explicit empty list has different meaning.
  for (const factsValue of [null, []]) {
    reply = { ...guide.reply, facts: factsValue };
    const response = page.waitForResponse(r => r.url().endsWith("/api/review") && r.request().method() === "POST");
    await submit.click();
    await response;
    const status = factsValue ? "No claims identified" : "Incomplete";
    await factSummary.filter({ hasText: status }).waitFor();
    assert.equal(await rows.count(), 5);
    await factSummary.click();
    if (factsValue === null) {
      await facts.getByText("Compare the draft and record yourself").click();
      await facts.getByRole("button", { name: "Find paragraph 1 in draft" }).click();
      assert.equal(await draft.evaluate(box => box.value.slice(box.selectionStart, box.selectionEnd)), guide.input.draft);
      assert.ok(await facts.getByText("Reporting record", { exact: true }).isVisible());
      assert.doesNotMatch(await facts.innerText(), /no checkable claims/i);
    } else {
      assert.match(await facts.innerText(), /identified no checkable claims/i);
    }
  }
  assert.equal(calls, 3);
});
