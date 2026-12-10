import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, devices, webkit } from "playwright-core";
import { axes } from "../../article-review.mjs";
import { libraryStory, libraryTrial } from "../../library-reading.mjs";

test("a normal browser tab starts personal sign-in in place and leaves the original story open", async t => {
  const {browser, url} = await openSite(t);
  const context = await browser.newContext();
  const draft = await context.newPage();
  let signInRequests = 0, reviewSubmissions = 0, connected = false;
  await context.route("**/api/review", route => {
    if (route.request().method() === "POST") reviewSubmissions++;
    return route.fulfill({json:{installation:"personal-chatgpt", provider:"OpenAI", maxCharacters:48000,
      account:{models:connected ? [{id:"fixture-model",label:"Fixture model"}] : [],
        registrations:[], sharing:connected, connected, label:"Fixture reader"}}});
  });
  await context.route("**/api/account/connect", route => {
    assert.equal(route.request().method(), "POST");
    signInRequests++;
    return route.fulfill({json:{url:"https://auth.openai.com/api/accounts/authorize?fixture=1",pendingUntil:Date.now()+120000}});
  });
  await context.route("https://auth.openai.com/**", route => route.fulfill({contentType:"text/html",body:"<h1>Provider account choice</h1>"}));
  await draft.goto(url);
  await draft.locator("#content").fill(libraryStory.input.draft);
  await draft.locator("#source-text").fill(libraryStory.input.source.text);
  const link = draft.getByRole("link",{name:"Connect ChatGPT",exact:true});
  await link.waitFor({timeout:3000});
  assert.equal(await draft.getByRole("button",{name:"Continue with ChatGPT"}).count(),0);
  const [signin] = await Promise.all([context.waitForEvent("page"),link.click()]);
  const start = signin.getByRole("button",{name:"Continue with ChatGPT",exact:true});
  await start.waitFor();
  assert.equal(await signin.getByRole("textbox",{name:"Your draft",exact:true}).count(),0);
  assert.equal(signInRequests,0);
  await start.click();
  await signin.getByRole("heading",{name:"Provider account choice"}).waitFor();
  assert.equal(context.pages().length,2);
  assert.equal(signInRequests,1);
  assert.equal(reviewSubmissions,0);
  connected = true;
  await draft.getByRole("button",{name:"Check connection"}).click();
  await draft.getByText("Using the ChatGPT plan for Fixture reader.").waitFor();
  assert.equal(await link.isVisible(),false);
  assert.equal(await draft.getByLabel("Review model").inputValue(),"fixture-model");
  assert.equal(await draft.locator("#content").inputValue(),libraryStory.input.draft);
  assert.equal(await draft.locator("#source-text").inputValue(),libraryStory.input.source.text);
});

test("a reporter can take the library story to a personal chat and return five ratings without a sponsored call", async t => {
  const {browser,url}=await openSite(t);
  const page=await browser.newPage();
  let reviews=0;
  await page.route("**/api/review", route=>{
    if(route.request().method()==="POST") reviews++;
    return route.fulfill({json:{installation:"public",provider:"OpenAI",reviewer:{provider:"openai",model:"fixture-public"},
      maxCharacters:48000,allowance:{limit:10,remaining:6}}});
  });
  await page.goto(url);
  await page.locator("#review-route").getByText(/fixture-public/).waitFor();
  await page.locator("#content").fill(libraryStory.input.draft);
  await page.getByLabel("Name of the record",{exact:true}).fill(libraryStory.input.source.name);
  await page.getByLabel("Passage from the record",{exact:true}).fill(libraryStory.input.source.text);
  await page.locator("#review-settings summary").first().click();
  await page.getByLabel("Use my own ChatGPT, Claude or Gemini chat").check();
  await page.locator("#chat-app").selectOption("claude");
  await page.locator("#analyze-button").click();
  await page.locator("#copy-chat-prompt").waitFor();
  assert.equal(await page.locator("#open-chat").getAttribute("href"),"https://claude.ai/new");
  const packet=await page.locator("#chat-prompt").inputValue();
  assert.match(packet,/brass key/);assert.match(packet,/Branch desk log and board trial notice/);
  const id=/reviewId exactly: ([0-9a-f]{64})/.exec(packet)[1];
  await page.locator("#chat-return").fill(JSON.stringify({reviewId:"older",review:libraryStory.reply}));
  await page.locator("#import-chat").click();await page.locator("#chat-status").getByText(/different draft/).waitFor();
  await page.locator("#chat-return").fill(JSON.stringify({reviewId:id,review:libraryStory.reply}));
  await page.locator("#import-chat").click();
  await page.locator("#result .component-scores").waitFor();
  assert.equal(await page.locator("#result .component-scores button").count(),5);
  assert.match(await page.locator("#reading-reviewer").innerText(),/model used is unverified/);
  assert.equal(reviews,0);
});

const guide = JSON.parse(await readFile(new URL("../footbridge-guide.json", import.meta.url), "utf8"));

test("a detailed reading uses one pinned editorial review and the reporter's own record", async t => {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage();
  const requests = [], thirdPartyGuides = [];
  await page.route("https://raw.githubusercontent.com/**", route => {
    thirdPartyGuides.push(route.request().url());
    return route.abort();
  });
  await page.route("https://api.openai.com/**", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({json:{choices:[{message:{content:JSON.stringify(libraryTrial.reply)}}]}});
  });
  await page.goto(url);
  await page.getByRole("textbox", {name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
  await page.getByLabel("Name of the record").fill(libraryTrial.input.source.name);
  await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
  await page.locator("#review-settings > summary").click();
  await page.getByLabel("Use my own provider key").check();
  await page.locator("#provider").selectOption("openai");
  await page.getByLabel("Your API key", {exact:true}).fill("example-key");
  await page.getByRole("button", {name:"Run detailed analysis"}).click();
  const result = page.locator("#result");
  await result.getByRole("heading", {name:"Reader value",exact:false}).waitFor({timeout:5000});
  assert.equal(requests.length, 1);
  assert.deepEqual(thirdPartyGuides, []);
  assert.match(requests[0].messages[1].content, /Branch desk log/iu);
  const report = await result.getAttribute("data-raw-markdown");
  assert.match(report, /brass key/iu);
  assert.match(report, /twice as many people/iu);
  assert.match(report, /Fact check/u);
  assert.match(report, /Editorial rubric 1\.0\.0/u);
  await page.close();
});

test("a first read shows change, keep and open reporting before a reporter chooses anything", async t => {
  const {browser,url} = await openSite(t);
  for (const viewport of [{width:1280,height:720},{width:390,height:844}]) {
    const page = await browser.newPage({viewport});
    await page.route("**/api/review", route => route.request().method() === "POST"
      ? route.fulfill({json:{text:JSON.stringify(libraryTrial.reply)}}) : route.continue());
    await page.goto(url);
    await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
    assert.ok(await page.getByLabel("Passage from the record").isVisible());
    await page.getByLabel("Name of the record").fill(libraryTrial.input.source.name);
    await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const desk = page.getByRole("region",{name:"Your editing plan"});
    await desk.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches(".draft-score-summary h3"));
    for (const [selector, pattern] of [[".review-change",/twice as many people/],
      [".review-keep",/brass key/],[".review-check",/distinct visitors/]]) {
      const section = desk.locator(selector);
      assert.ok(await section.isVisible());
      assert.match(await section.innerText(),pattern);
      assert.ok(await section.evaluate(node => !node.closest("details:not([open])")));
      const bottom = await section.evaluate(node => Array.from(node.querySelectorAll("blockquote,p"))
        .at(-1).getBoundingClientRect().bottom);
      assert.ok(bottom <= viewport.height, selector + " must be readable on the first library screen");
    }
    assert.ok(await desk.locator(".draft-edits").getByText("A reader who returned after dinner counted twice.",{exact:true}).isVisible());
    assert.ok(await page.locator(".review-profile").evaluate(node => node.open));
    if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
      await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"library-"+viewport.width+".png"),animations:"disabled"});
    }
    for (const row of libraryTrial.reply.profile) {
      const score = desk.locator(".component-scores button[data-axis='"+row.id+"']");
      await score.focus();
      await page.keyboard.press("Enter");
      assert.equal(await page.locator(".quality-evidence mark").innerText(), row.quote);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.close();
  }
});

test("a reporter can confirm trial staffing while the attendance and future decision stay open", async t => {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage();
  const {input, reply} = libraryTrial;
  const funding = "Money for a second staff member on those six evenings is approved.";
  const consideration = "At the end of the trial the board will consider whether to fund a second evening each week.";
  const facts = [reply.facts[0],
    {paragraph:6, quote:"The board has set aside money for the six Thursdays. That covers the second person", kind:"supported",
      reason:"The trial has funding for the additional worker.", evidence:{paragraph:2,quote:funding}},
    {paragraph:2, quote:"At the end of the trial the board will decide whether to pay for a second evening every week.", kind:"supported",
      reason:"The board will consider the extra evening.", evidence:{paragraph:2,quote:consideration}},
  ];
  await page.route("**/api/review", route => route.request().method() === "POST"
    ? route.fulfill({json:{text:JSON.stringify({...reply, facts})}}) : route.continue());
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(input.draft);
  await page.getByLabel("Name of the record").fill(input.source.name);
  await page.getByLabel("Passage from the record").fill(input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const panel = page.locator(".fact-panel");
  await panel.locator(":scope > summary").click();
  const staffing = panel.getByRole("button",{name:/set aside money/});
  await staffing.click();
  const card = page.locator(".writing-note:visible");
  const citation = card.locator(".note-passage").filter({hasText:input.source.name}).locator("mark");
  assert.equal(await citation.innerText(),funding);
  await card.getByRole("button",{name:"This source applies"}).click();
  assert.match(await staffing.innerText(),/Supported/);
  assert.match(await panel.getByRole("button",{name:/twice as many people/}).innerText(),/Insufficient evidence/);
  const board = panel.getByRole("button",{name:/will decide/});
  assert.match(await board.innerText(),/Insufficient evidence/);
  await board.click();
  assert.equal(await citation.innerText(),consideration);
  assert.equal(await card.getByRole("button",{name:"This source applies"}).count(),0);
  assert.equal(await card.getByRole("button",{name:"Reconsider source match"}).count(),0);
});

test("the first read keeps uncertain facts open and never invents a strength or a required edit", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let reply;
  await page.route("**/api/review", route => route.request().method() === "POST"
    ? route.fulfill({json:{text:JSON.stringify(reply)}}) : route.continue());
  async function submit(rating, facts, source) {
    reply = {...libraryTrial.reply, plan:[], findings:[], facts,
      profile:libraryTrial.reply.profile.map(row => ({...row, rating, points:rating === "Strong" ? 85 : 45,
        nextStep:rating === "Strong" ? "Keep these words." : "Explain the passage for a first-time reader."}))};
    await page.goto(url);
    await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
    if (source) {
      await page.getByLabel("Name of the record").fill("Test record");
      await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
    }
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    await page.locator(".review-check h4").waitFor();
  }
  await submit("Strong",[],false);
  assert.match(await page.locator(".review-change").innerText(), /no wording change/);
  assert.match(await page.locator(".review-check").innerText(), /No reporting record was supplied/);
  assert.equal(await page.locator(".draft-edits").count(),0);
  await submit("Developing",null,true);
  assert.match(await page.locator(".review-check").innerText(), /incomplete/);
  assert.match(await page.locator(".review-keep").innerText(), /did not single out/);
  assert.equal(await page.locator(".component-scores button").count(),5);
  await submit("Strong",[],true);
  assert.match(await page.locator(".review-change").innerText(), /Give the figures behind this comparison/);
  const reportingQuestion = "What did each figure measure, and over what period?";
  assert.match(await page.locator(".review-check").innerText(),/This record schedules discussion/);
  assert.ok((await page.locator(".more-open-claims").innerText()).includes(reportingQuestion));
  assert.equal((await page.locator(".review-change").innerText()).includes(reportingQuestion),false);
  const two = libraryTrial.reply.facts.slice(0,2).map(fact=>({...fact,kind:"unconfirmed"}));
  await submit("Developing",two,true);
  assert.match(await page.locator(".review-check").innerText(),/distinct visitors/);
  assert.match(await page.locator(".more-open-claims").innerText(),/24 entries/);
  assert.ok(await page.locator(".more-open-claims").isVisible());
});

test("a reporter can share one finding and their own comment without sending the rest of the story", async t => {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}, permissions:["clipboard-read","clipboard-write"]});
  const submissions = [];
  page.on("request", request => {
    if (request.method() !== "GET") submissions.push([request.method(), request.url()]);
  });
  await page.route("**/api/review", route => route.request().method() === "POST"
    ? route.fulfill({json:{text:JSON.stringify(libraryTrial.reply)}}) : route.continue());
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(libraryTrial.input.source.name);
  await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const desk = page.getByRole("region",{name:"Your editing plan"});
  await desk.getByText("Story quality · 78.8/100").waitFor();

  const first = desk.locator(".draft-edits > li").first();
  const share = root => root.getByText("Copy finding",{exact:true});
  const note = root => root.getByLabel("Text to copy",{exact:true});
  // Opening a note should leave the clipboard alone until the writer chooses Copy.
  await page.evaluate(() => navigator.clipboard.writeText("Clipboard before review"));
  await share(first).click({timeout:3000});
  const originalNote = await note(first).inputValue();
  assert.match(originalNote,/Paragraph 2/);
  assert.ok(originalNote.includes(libraryTrial.reply.plan[0].quote));
  assert.ok(originalNote.includes(libraryTrial.reply.plan[0].replacement));
  assert.ok(originalNote.includes(libraryTrial.reply.plan[0].reason));
  assert.doesNotMatch(originalNote,/brass key|Branch desk log|Story quality/);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),"Clipboard before review");
  const comment = "I would keep the two time windows so readers can compare the counts.";
  const edited = originalNote.replace(libraryTrial.reply.plan[0].reason, "Check the count and the hours.");
  await note(first).fill(edited);
  await first.getByLabel("Your comment (optional)",{exact:true}).fill(comment);
  await first.getByRole("button",{name:"Copy note",exact:true}).click();
  await first.getByText("Note copied.",{exact:true}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()),edited+"\n\n"+comment);
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await first.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"single-finding.png")});

  await desk.locator(".component-scores button[data-axis=clarity]").click();
  const evidence = page.getByRole("region",{name:"Passage behind the rating"});
  await share(evidence).click();
  const clarityNote = await note(evidence).inputValue();
  assert.match(clarityNote,/Clarity · Developing \(48\/100\)/);
  assert.ok(clarityNote.includes(libraryTrial.reply.profile.find(row => row.id === "clarity").reason));
  await note(evidence).fill(clarityNote + "\n\n" + comment);
  await page.locator(".quality-row[data-axis=engagement]").click();
  await share(evidence).click();
  assert.match(await note(evidence).inputValue(),/brass key/);
  assert.ok(!(await note(evidence).inputValue()).includes(comment));
  await page.locator(".quality-row[data-axis=clarity]").click();
  assert.equal(await note(evidence).inputValue(),clarityNote + "\n\n" + comment);

  await page.locator(".fact-panel > summary").click();
  await page.locator(".fact-panel").getByRole("button",{name:/24 entries on the first late Thursday/}).click();
  const fact = page.locator(".writing-note:visible");
  await share(fact).click();
  const cited = libraryTrial.reply.facts.find(claim => claim.quote === "24 entries on the first late Thursday").evidence.quote;
  assert.ok(!(await note(fact).inputValue()).includes(cited));
  await fact.getByRole("button",{name:"Add cited excerpt",exact:true}).click();
  assert.ok((await note(fact).inputValue()).includes(cited));
  assert.ok(!(await note(fact).inputValue()).includes(libraryTrial.input.source.text));
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {configurable:true, value:undefined}));
  await fact.getByRole("button",{name:"Copy note",exact:true}).click();
  await fact.getByText("Text selected. Use your device’s Copy command.",{exact:true}).waitFor();
  assert.ok(await fact.getByLabel("Selected note to copy").evaluate(field => field === document.activeElement &&
    field.selectionStart === 0 && field.selectionEnd === field.value.length));
  assert.deepEqual(submissions,[["POST",url+"/api/review"]]);
  await first.getByRole("button",{name:"Use",exact:true}).click();
  assert.ok(await desk.locator(".review-change").isVisible());
  assert.ok(await desk.getByRole("button",{name:"Undo this change"}).isVisible());
});

async function openSite(t, env={}, engine=chromium) {
  const server = spawn(process.execPath, [fileURLToPath(new URL("../../hosting/server.mjs", import.meta.url))], {
    env: { PORT: "0", STORY_REVIEW_LOCAL_MODEL: "fixture", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => server.kill());
  const output = createInterface({ input: server.stdout });
  const { value: ready } = await output[Symbol.asyncIterator]().next();
  output.close();
  const port = /^Synthesis Story Review is listening on port (\d+)$/.exec(ready)?.[1];
  assert.ok(port, "the application server started");
  const browser = await engine.launch();
  t.after(() => browser.close());
  return {browser, url: "http://127.0.0.1:" + port};
}

test("the first editor screen explains who receives the text and who sees the review", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const {browser,url} = await openSite(t,{},phone ? webkit : chromium);
  const page = await browser.newPage(phone ? devices["iPhone 13"] : {viewport:{width:1280,height:900}});
  const requests = [];
  await page.route("**/api/review", route => {
    requests.push(route.request().method());
    return route.fulfill({json:{provider:"OpenAI",installation:"public",maxCharacters:48000,allowance:{limit:1000,remaining:900}}});
  });
  await page.goto(url);
  const notice = page.locator("#provider-disclosure");
  await notice.getByText(/OpenAI/).waitFor();
  const visible = await notice.innerText();
  assert.match(visible,/draft.*(source|reporting).*OpenAI/);
  assert.match(visible,/this tab/i);
  assert.match(visible,/other visitors can’t open/i);
  assert.match(visible,/daily count/i);
  assert.match(visible,/without saving your draft, reporting or review/i);
  assert.match(visible,/provider and (?:site )?host/i);
  assert.doesNotMatch(visible,/save a private review|share a finding|signed-in account/i);
  assert.equal(await notice.evaluate(n=>!!n.closest("details:not([open])")),false);
  assert.ok((await page.locator("#analyze-button").getAttribute("aria-describedby")).split(/\s+/).includes("provider-disclosure"));
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    await notice.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,phone ? "phone.png" : "desktop.png")});
  }
  await page.locator("#review-settings > summary").click();
  await page.getByLabel("Use my own provider key").check();
  await page.locator("#provider").selectOption("anthropic");
  const direct = await notice.innerText();
  assert.match(direct,/directly to Anthropic/);
  assert.match(direct,/this tab/i);
  assert.doesNotMatch(direct,/daily count|share a finding|can save/i);
  assert.ok(requests.every(method=>method === "GET"));
});

test("the submission notice describes only the private history available for this review", async t => {
  const {browser,url} = await openSite(t);
  for (const mode of ["off","standalone","cms"]) {
    const page = await browser.newPage();
    const settings = {provider:"the local model",installation:"self-hosted",maxCharacters:48000,allowance:{limit:null}};
    if (mode !== "off") settings.history = {enabled:true,retentionDays:14,...(mode === "standalone" ? {mode} : {})};
    await page.route("**/api/review",route=>route.fulfill({json:settings}));
    await page.goto(url);
    const notice = page.locator("#provider-disclosure");
    await notice.getByText(/the local model/).waitFor();
    const visible = await notice.innerText();
    assert.match(visible,/this tab/i);
    assert.doesNotMatch(visible,/public site|daily count/i);
    if (mode === "off") {
      assert.match(visible,/other users can’t open/i);
      assert.doesNotMatch(visible,/choose to save|share a finding/i);
    } else {
      assert.match(visible,/choose to save/i);
      assert.match(visible,/14 days/i);
      if (mode === "cms") {
        assert.match(visible,/one finding.*colleague.*access to the story/i);
      } else {
        assert.match(visible,/only your signed-in account/i);
        assert.doesNotMatch(visible,/share a finding|colleague/i);
        await page.getByLabel("Name of the record",{exact:true}).fill("Field notes");
        await page.getByLabel("Passage from the record",{exact:true}).fill("The last ferry departed at six.");
        assert.match(await notice.innerText(),/reviews with attached reporting stay in this tab/i);
        assert.doesNotMatch(await notice.innerText(),/choose to save|14 days/i);
        await page.getByLabel("Passage from the record",{exact:true}).fill("");
        await page.getByLabel("Name of the record",{exact:true}).fill("");
        assert.match(await notice.innerText(),/only your signed-in account/i);
      }
    }
    await page.close();
  }
});

test("a reporter can see the real submit and worked example on the first editor screen", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const {browser,url} = await openSite(t,{},phone ? webkit : chromium);
  const page = await browser.newPage(phone ? devices["iPhone 13"] : {viewport:{width:1440,height:900}});
  t.after(() => page.close());
  await page.goto(url);
  const heading = page.getByRole("heading",{name:"Your draft",exact:true});
  await heading.waitFor();
  await page.waitForFunction(() => !document.getElementById("allowance-summary").textContent.includes("Checking"));
  const bounds = await page.evaluate(() => {
    const view = window.visualViewport;
    const rect = id => {
      const box = document.getElementById(id).getBoundingClientRect();
      return {top:box.top, bottom:box.bottom};
    };
    return {height:view?.height ?? window.innerHeight,submit:rect("analyze-button"),example:rect("example-button")};
  });
  for (const control of [bounds.submit,bounds.example]) {
    assert.ok(control.top >= 0 && control.bottom <= bounds.height,JSON.stringify(bounds));
  }
  assert.ok(await page.getByRole("link",{name:"Add reporting",exact:true}).isVisible());
  const assignment = page.getByLabel("Audience and publication (optional)");
  assert.ok(await assignment.isVisible());
  assert.equal(await assignment.evaluate(field=>field.closest("details")),null);
});

test("a reporter asks about the lead from the first editor screen and can inspect both quotations", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const {browser,url} = await openSite(t,{},phone ? webkit : chromium);
  const page = await browser.newPage(phone ? devices["iPhone 13"] : {viewport:{width:1440,height:900}});
  const {draft,source} = libraryTrial.input;
  const question = "Does the gate log support saying twice as many people came?";
  const quote = "brought twice as many people";
  const evidence = "24 entries from 5 p.m. to the 8 p.m. close.";
  const requests = [];
  let recordName = "Gate log";
  await page.route("**/api/review", route => {
    if (route.request().method() !== "POST") return route.continue();
    requests.push(route.request().postDataJSON());
    const writerAnswer = {kind:"needs-reporting",text:"The log counts entries. A returning visitor can count twice.",
      passage:{paragraph:2,quote},evidence:{name:recordName,paragraph:1,quote:evidence}};
    return route.fulfill({json:{text:JSON.stringify({...libraryTrial.reply,writerAnswer}),reviewer:{provider:"test",model:"library"}}});
  });
  await page.goto(url);
  const field = page.getByRole("textbox",{name:"Your draft",exact:true});
  const ask = page.getByRole("textbox",{name:"Your question for the reviewer (optional)"});
  assert.equal(await ask.isVisible(),false);
  await field.fill("https://example.org/published-story");
  assert.equal(await ask.isVisible(),false);
  await field.fill(draft);
  await ask.fill(question);
  await page.getByLabel("Name of the record",{exact:true}).fill("Gate log");
  await page.getByLabel("Passage from the record",{exact:true}).fill(source.text.split(/\n\s*\n/u)[0]);
  assert.equal(requests.length,0);
  const submit = page.getByRole("button",{name:"Review my draft",exact:true});
  await submit.click();
  const answer = page.getByRole("region",{name:"Your editorial question"});
  await answer.waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].question,question);
  assert.equal(requests[0].draft,draft);
  assert.equal(await answer.locator(".writer-question-text").textContent(),question);
  assert.deepEqual(await answer.locator("blockquote").allTextContents(),[quote,evidence]);
  assert.equal(await answer.getByRole("heading",{name:"Gate log · paragraph 1"}).count(),1);
  assert.equal(await page.locator(".component-scores button").count(),5);
  const facts = page.locator("details.fact-panel");
  await facts.locator(":scope > summary").click();
  assert.ok(await facts.locator(".fact-list li").first().isVisible());
  await answer.getByRole("button",{name:"Find this passage in my draft"}).click();
  assert.equal(await field.evaluate(node=>node.value.slice(node.selectionStart,node.selectionEnd)),quote);
  recordName = "A different record";
  await ask.fill("What does this count establish?");
  await submit.click();
  await answer.getByText("Question still open",{exact:true}).waitFor();
  assert.equal(await page.locator(".component-scores button").count(),5);
  assert.ok(!(await answer.innerText()).includes(evidence));
  assert.equal(requests.length,2);
  await ask.fill("");
  await submit.click();
  await page.getByRole("region",{name:"Your editing plan"}).waitFor();
  assert.equal(await answer.count(),0);
  assert.equal(requests.length,3);
  assert.ok(!Object.hasOwn(requests[2],"question"));
});

test("a reporter can file the full library story after two edits, a Keep and an independent Undo", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const {browser, url} = await openSite(t, {}, phone ? webkit : chromium);
  const page = await browser.newPage(phone ? devices["iPhone 13"] : {viewport:{width:1440,height:900}});
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  const activate = button => phone ? button.tap() : button.press("Enter");
  const actions = (area, name) => area.getByRole("button", {name, exact:true});
  const {draft, source} = libraryTrial.input;
  const [log, notice] = source.text.split("\n\n");
  const sources = [{name:"Branch gate log",text:log}, {name:"Library board trial notice",text:notice}];
  const [lead, dinner] = libraryTrial.reply.plan;
  const ending = libraryTrial.reply.profile.find(row => row.id === "engagement").quote;
  const adaptation = "Someone who came back after dinner went through the gate twice.";
  const reply = structuredClone(libraryTrial.reply);
  for (const fact of reply.facts) {
    if (!fact.evidence) continue;
    const record = sources.find(record => record.text.includes(fact.evidence.quote));
    fact.evidence = {...fact.evidence, name:record.name, paragraph:1};
  }
  const requests = [];
  await page.route("**/api/review", route => {
    if (route.request().method() !== "POST") return route.continue();
    requests.push(route.request().postDataJSON());
    return route.fulfill({json:{text:JSON.stringify(reply), reviewer:{provider:"test",model:"library"}}});
  });
  await page.goto(url);
  const field = page.getByRole("textbox",{name:"Your draft",exact:true});
  await field.fill(draft);
  await page.getByLabel("Name of the record",{exact:true}).fill(sources[0].name);
  await page.getByLabel("Passage from the record",{exact:true}).fill(log);
  await activate(actions(page, "Add another reporting record"));
  await page.getByLabel("Name of record 2",{exact:true}).fill(sources[1].name);
  await page.getByLabel("Passage from record 2",{exact:true}).fill(notice);
  await field.focus();
  const start = draft.indexOf(lead.quote);
  await field.evaluate((node,[start,end]) => node.setSelectionRange(start,end), [start,start+lead.quote.length]);
  await activate(page.getByRole("link",{name:"Review a draft",exact:true}));
  assert.ok(await field.evaluate(node => document.activeElement === node));
  assert.deepEqual(await field.evaluate(node => [node.selectionStart,node.selectionEnd]), [start,start+lead.quote.length]);
  assert.equal(await field.inputValue(),draft);
  assert.match(await page.locator("#char-count").innerText(),/553 words.*9 paragraphs/);
  assert.equal(requests.length,0);
  await activate(actions(page,"Review my draft"));
  const desk = page.getByRole("region",{name:"Your editing plan"});
  await desk.waitFor();
  assert.deepEqual(requests.map(request => request.sources), [sources]);
  const change = desk.locator(".review-change"), keep = desk.locator(".review-keep");
  assert.ok((await keep.innerText()).includes(ending));
  const second = desk.locator(".draft-edits > li").filter({hasText:dinner.direction});
  for (const passage of [change, keep, second]) {
    for (const label of ["Use","Adapt","Keep"]) assert.ok(await actions(passage,label).isVisible(),label);
  }
  const ledger = page.getByRole("region",{name:"Your editing decisions"});
  await activate(actions(keep,"Keep"));
  await activate(actions(change,"Use"));
  await activate(actions(second,"Adapt"));
  await second.getByLabel("Your version").fill(adaptation);
  await activate(actions(second,"Use my version"));
  assert.equal(await field.inputValue(),draft.replace(lead.quote,lead.replacement).replace(dinner.quote,adaptation));
  assert.equal(await actions(keep,"Keep").getAttribute("aria-pressed"),"true");
  await activate(actions(ledger,"Undo edit in paragraph 2"));
  const revised = draft.replace(dinner.quote,adaptation);
  assert.equal(await field.inputValue(),revised);
  assert.equal(await actions(keep,"Keep").getAttribute("aria-pressed"),"true");
  assert.ok((await ledger.innerText()).includes(ending));
  assert.equal(await actions(ledger,"Undo edit in paragraph 5").count(),1);
  assert.ok(await page.locator(".review-version").isVisible());
  assert.ok(await desk.locator(".review-check").isVisible());
  assert.equal(await page.getByLabel("Passage from the record",{exact:true}).inputValue(),log);
  assert.equal(await page.getByLabel("Passage from record 2",{exact:true}).inputValue(),notice);
  assert.equal(await page.getByLabel("Name of the record",{exact:true}).inputValue(),sources[0].name);
  assert.equal(await page.getByLabel("Name of record 2",{exact:true}).inputValue(),sources[1].name);

  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    const device = phone ? "phone" : "desktop";
    await ledger.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"decisions-"+device+".png")});
    await change.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"passages-"+device+".png")});
  }
  // The manual copy path is deterministic in both engines and exposes the exact outgoing text.
  await page.evaluate(() => Object.defineProperty(navigator,"clipboard",{configurable:true,value:undefined}));
  await activate(actions(ledger,"Copy revised story"));
  assert.equal(await ledger.getByLabel("Copy revised story manually").inputValue(),revised);
  await activate(ledger.locator(".selected-handoff summary"));
  const chosen = ledger.getByRole("checkbox",{name:/Kept in paragraph 9/});
  await chosen.check();
  await activate(actions(ledger,"Copy selected notes"));
  const handoff = await ledger.getByLabel("Copy selected notes manually").inputValue();
  assert.ok(handoff.includes(ending));
  for (const excluded of [lead.quote, adaptation, log, notice]) assert.ok(!handoff.includes(excluded));
  const popup = page.waitForEvent("popup");
  await activate(actions(page,"Compare the reviewed draft with a revision"));
  const comparison = await popup;
  await comparison.waitForFunction(text => [...document.querySelectorAll("#versions textarea")]
    .some(field => field.value === text),revised,{timeout:8000});
  assert.deepEqual(await comparison.locator("#versions textarea").evaluateAll(fields => fields.map(field=>field.value)),[draft,revised]);
  assert.equal(await comparison.getByText(/Review attached/).count(),1);
  await comparison.close();
  assert.equal(requests.length,1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("a phone tap shows both surrounding sentences without scrolling", async t => {
  const engine = process.env.STORY_REVIEW_TEST_BROWSER === "webkit" ? webkit : chromium;
  const {browser, url} = await openSite(t, {}, engine);
  const page = await browser.newPage(devices["iPhone 13"]);
  await page.goto(url + "/article-example.html");
  const move = page.locator(".draft-edits > li").filter({hasText:"Move before paragraph"}).getByRole("button",{name:"Use",exact:true});
  await move.waitFor();
  const draft = page.getByLabel("Practice draft");
  const original = await draft.inputValue();

  await move.tap();
  const placement = page.getByRole("group", {name:"Paragraph in its new position"});
  const bounds = await placement.locator("q").evaluateAll(sentences => {
    const {offsetTop, height} = window.visualViewport;
    return sentences.map(sentence => {
      const rect = sentence.getBoundingClientRect();
      return {top:rect.top - offsetTop, bottom:rect.bottom - offsetTop, height};
    });
  });
  assert.equal(bounds.length, 2);
  for (const {top, bottom, height} of bounds) {
    assert.ok(top >= -1 && bottom > top && bottom <= height + 1,
      `A surrounding sentence landed at ${top}–${bottom} in a ${height}-pixel viewport`);
  }
  await page.getByRole("button", {name:"Undo this change"}).tap();
  assert.equal(await draft.inputValue(), original);
});

test("public visitors see a shared balance before typing and can keep the article when the last slot goes", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let balance = 84, attempts = 0;
  await page.route("**/api/review", async route => {
    if (route.request().method() === "POST") {
      attempts++;
      balance = 0;
      return route.fulfill({status:429,json:{code:"daily_allowance_exhausted",error:"Today's sponsored reviews have been used."}});
    }
    return route.fulfill({json:{installation:"public",provider:"OpenAI",siteKey:null,maxCharacters:48000,
      allowance:{limit:100,remaining:balance,resetsAt:new Date(Date.now()+3600000).toISOString()}}});
  });
  await page.goto(url);
  const quota = page.locator("#review-availability");
  await quota.getByText("84 of 100 free reviews left today.").waitFor();
  assert.equal(await quota.locator("#allowance-options").isVisible(),false);
  assert.equal(attempts,0);
  await page.locator("#content").fill(guide.input.draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(guide.input.source.name);
  await page.getByLabel("Passage from the record").fill(guide.input.source.text);
  balance = 1;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await quota.getByText("1 of 100 free reviews left today.").waitFor();
  assert.match(await quota.innerText(),/pays the model provider/);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await quota.getByText("All 100 free reviews for today have been used.").waitFor();
  assert.equal(attempts,1);
  assert.equal(await page.locator("#retry-review").isVisible(),false);
  assert.match(await quota.innerText(),/midnight UTC/);
  assert.equal(await quota.getByRole("link",{name:"Try a saved review"}).getAttribute("href"),"tutorial.html#practice");
  assert.equal(await quota.getByRole("link",{name:"run the open-source editor yourself"}).getAttribute("href"),"developers.html#install");
  // A keyboard activation also goes through the admission check when marked unavailable.
  await page.locator("#analyze-button").evaluate(button => button.click());
  await page.waitForFunction(() => document.activeElement?.id === "allowance-summary");
  assert.equal(attempts,1);
  await quota.getByRole("button",{name:"use your own provider key"}).click();
  assert.equal(await page.locator("#content").inputValue(),guide.input.draft);
  assert.equal(await page.locator("#source-text").inputValue(),guide.input.source.text);
  assert.equal(await page.locator("#api-key").evaluate(input => input === document.activeElement),true);
  assert.equal(await quota.isVisible(),false);
  assert.equal(await page.locator("#analyze-button").isEnabled(),true);
});

test("a known sponsor funding pause appears on arrival, keeps the article, and offers the saved example", async t => {
  const {browser,url}=await openSite(t);
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const until=new Date(Date.now()+290000).toISOString();
  let attempts=0;
  await page.route("**/api/review", route=>{
    if (route.request().method()==="POST") attempts++;
    return route.fulfill({json:{installation:"public",provider:"OpenAI",siteKey:null,maxCharacters:48000,
      fundingPausedUntil:until,allowance:{limit:100,remaining:47,resetsAt:new Date(Date.now()+400000).toISOString()}}});
  });
  await page.goto(url);
  const panel=page.locator("#review-availability");
  await panel.getByText("Sponsored reviews are paused.",{exact:true}).waitFor({timeout:4000});
  assert.match(await panel.innerText(),/47 of 100 daily slots/);
  assert.ok(await panel.getByRole("link",{name:"Try a saved review"}).isVisible());
  assert.ok(await panel.getByRole("link",{name:"run the open-source editor yourself"}).isVisible());
  await page.locator("#content").fill(guide.input.draft);
  await page.locator("#analyze-button").evaluate(b=>b.click());
  await page.waitForFunction(()=>document.activeElement?.id==="allowance-summary");
  assert.equal(attempts,0);
  await panel.getByRole("button",{name:"use your own provider key"}).click();
  assert.equal(await page.locator("#content").inputValue(),guide.input.draft);
  assert.equal(await panel.isVisible(),false);
});

test("when funding stops during a review, the tab holds the draft and waits for the writer to resume",async t=>{
  const {browser,url}=await openSite(t);const page=await browser.newPage();
  const start=Date.parse("2027-02-04T10:00:00Z");await page.clock.install({time:new Date(start)});
  const until=new Date(start+300000).toISOString();let attempts=0;
  await page.route("**/api/review",route=>{
    if (route.request().method()==="POST") {
      attempts++;
      return attempts===1?route.fulfill({status:429,json:{code:"sponsor_funding_paused",fundingPausedUntil:until}}):route.fulfill({json:{text:JSON.stringify(guide.reply)}});
    }
    return route.fulfill({json:{installation:"public",provider:"OpenAI",siteKey:null,maxCharacters:48000,
      allowance:{limit:100,remaining:76,resetsAt:new Date(start+3600000).toISOString()}}});
  });
  await page.goto(url);await page.getByText("76 of 100 free reviews left today.").waitFor();
  await page.locator("#content").fill(guide.input.draft);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const panel=page.locator("#review-availability");await panel.getByText("Sponsored reviews are paused.",{exact:true}).waitFor({timeout:4000});
  assert.equal(await page.locator("#retry-review").isVisible(),false);
  const focusAfterClick = await page.locator("#analyze-button").evaluate(button => {
    button.focus();
    button.click();
    return document.activeElement.id;
  });
  assert.equal(focusAfterClick,"allowance-summary");
  assert.equal(attempts,1);
  await page.clock.fastForward(301000);await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await panel.getByText("76 of 100 free reviews left today.",{exact:true}).waitFor();
  assert.equal(attempts,1);assert.equal(await page.locator("#content").inputValue(),guide.input.draft);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("heading",{name:"Your article review"}).waitFor();assert.equal(attempts,2);
});

test("temporary capacity on an uncapped host keeps the draft and offers a retry", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let attempts = 0;
  await page.route("**/api/review", async route => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    return attempts === 1 ? route.fulfill({status:429,contentType:"text/plain",body:"Try again shortly."})
      : route.fulfill({json:{text:JSON.stringify(guide.reply)}});
  });
  await page.goto(url);
  await page.getByText("This installation has no daily review cap.").waitFor();
  await page.locator("#content").fill(guide.input.draft);
  const submit = page.getByRole("button",{name:"Review my draft",exact:true});
  await submit.click();
  await page.waitForFunction(() => !document.querySelector("#analyze-button").disabled);
  assert.match(await page.locator("#review-summary").innerText(),/busy/);
  assert.doesNotMatch(await page.locator("#status").innerText(),/midnight|daily|used/);
  assert.equal(await page.locator("#content").inputValue(),guide.input.draft);
  await page.getByRole("button",{name:"Try review again"}).click();
  await page.getByRole("heading",{name:"Your article review"}).waitFor();
  assert.equal(attempts,2);
});

test("an unknown balance, UTC rollover and a successful review update without discarding the draft", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  await page.clock.install({time:new Date("2027-01-01T23:59:58Z")});
  let balance = null, afterReset = false, attempts = 0;
  await page.route("**/api/review", async route => {
    if (route.request().method() === "POST") {
      attempts++;
      balance--;
      return route.fulfill({json:{text:JSON.stringify(guide.reply)}});
    }
    return route.fulfill({json:{installation:"public",provider:"OpenAI",siteKey:null,maxCharacters:48000,
      allowance:{limit:100,remaining:balance,resetsAt:afterReset ? "2027-01-03T00:00:00Z" : "2027-01-02T00:00:00Z"}}});
  });
  await page.goto(url);
  await page.getByText("We couldn’t check how many hosted reviews remain.").waitFor();
  const draft = page.locator("#content");
  await draft.fill(guide.input.draft);
  balance = 0;
  await page.getByRole("button",{name:"Check availability again"}).click();
  await page.getByText("All 100 free reviews for today have been used.").waitFor();
  await draft.fill("https://example.org/news");
  assert.equal(await page.getByRole("button",{name:"Preview article"}).isEnabled(),true);
  await draft.fill(guide.input.draft);
  assert.equal(await page.getByRole("button",{name:"Review my draft",exact:true}).isEnabled(),false);
  balance = 100;
  afterReset = true;
  await page.clock.fastForward(3000);
  await page.getByText("100 of 100 free reviews left today.").waitFor();
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByText("99 of 100 free reviews left today.").waitFor();
  await page.getByRole("heading",{name:"Your article review"}).waitFor();
  assert.equal(attempts,1);
  assert.equal(await draft.inputValue(),guide.input.draft);
});

test("a newsroom can identify its uncapped host and upstream project on a direct visit", async t => {
  const dir = await mkdtemp(join(tmpdir(),"slopcheck-identity-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const config = join(dir,"desk.json");
  // A single transparent pixel is sufficient to verify the real image route and decoder.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jrgoAAAAASUVORK5CYII=","base64");
  await writeFile(join(dir,"desk.png"),png);
  await writeFile(config,JSON.stringify({displayName:"Harbor Copy Desk",organization:"Harbor & Field",logo:"desk.png"}));
  const {browser,url} = await openSite(t,{STORY_REVIEW_INSTALLATION_CONFIG:config});
  const page = await browser.newPage({viewport:{width:375,height:800}});
  await page.goto(url + "/faq.html#quality");
  const banner = page.getByRole("banner");
  assert.match(await banner.innerText(),/Harbor Copy Desk/);
  assert.match(await banner.innerText(),/Operated by Harbor & Field/);
  assert.equal(await banner.getByRole("link",{name:"MIT license"}).getAttribute("href"),"LICENSE");
  assert.equal(await banner.locator("img").evaluate(async img => {await img.decode(); return img.naturalWidth;}),1);
  assert.equal((await page.request.get(url+"/desk.json")).status(),404);
  assert.equal((await page.request.get(url+"/desk.png")).status(),404);
  await banner.getByRole("link",{name:"Review a draft"}).click();
  await page.getByText("This installation has no daily review cap.").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

async function openGuide(t, getReply) {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage();
  await page.route("**/api/review", async route => {
    if (route.request().method() !== "POST") return route.continue();
    assert.deepEqual(route.request().postDataJSON(), guide.input);
    await route.fulfill({ json: { text: JSON.stringify(getReply()) } });
  });
  await page.goto(url);
  const draft = page.getByRole("textbox", { name: "Your draft" });
  await draft.fill(guide.input.draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(guide.input.source.name);
  await page.getByLabel("Passage from the record").fill(guide.input.source.text);
  await page.locator("#review-settings > summary").click();
  await page.getByLabel("Article type").selectOption(guide.input.genre);
  await page.locator("#review-settings > summary").click();
  const submit = page.getByRole("button", { name: "Review my draft", exact: true });
  return {page,draft,submit};
}

test("an editor can give the reviewer private audience context and change it after a reading", async t => {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage();
  t.after(() => page.close());
  const inputs = [];
  await page.route("**/api/review", async route => {
    if (route.request().method() !== "POST") return route.continue();
    inputs.push(route.request().postDataJSON());
    await route.fulfill({json:{text:JSON.stringify(guide.reply)}});
  });
  await page.goto(url);
  await page.getByRole("textbox", {name:"Your draft"}).fill(guide.input.draft);
  await page.locator("#review-settings > summary").click();
  const audience = page.getByLabel("Audience and publication (optional)");
  assert.equal(await audience.count(), 1);
  await audience.fill("A pedestrian opening the notice from a bus stop.");
  await page.getByRole("button", {name:"Review my draft",exact:true}).click();
  await page.getByRole("button", {name:"Compare a revision",exact:true}).waitFor();
  assert.equal(inputs[0].assignment, "A pedestrian opening the notice from a bus stop.");
  assert.equal(inputs[0].source, null);
  await audience.fill("");
  assert.equal(await page.locator("#result-section").isVisible(), false);
  await page.getByRole("button", {name:"Review my draft",exact:true}).click();
  await page.getByRole("button", {name:"Compare a revision",exact:true}).waitFor();
  assert.ok(!Object.hasOwn(inputs[1],"assignment"));
});

test("clarity opens the missing reference without opening the source decision", async t => {
  const cases=JSON.parse(await readFile(new URL("../reader-context-cases.json",import.meta.url),"utf8"));
  const {input}=cases.find(row=>row.id==="forwarded-email");
  const {browser,url}=await openSite(t);
  const page=await browser.newPage();
  const quote="the second window";
  const citation={paragraph:1,quote};
  const reason="A desk receiving this email cannot tell when to file.";
  const repair="Give the filing time, 2–3 p.m., beside the instruction.";
  const reply={genre:"Other",structure:null,findings:[],
    profile:guide.reply.profile.map(row=>({...row,...citation})),
    readerContext:{...citation,reason,repair},
    facts:[{...citation,kind:"supported",reason:"The notebook lists the filing windows.",
      evidence:{paragraph:1,quote:"10–11 a.m. and 2–3 p.m."}}]};
  await page.route("**/api/review", async route => {
    if (route.request().method()!=="POST") return route.continue();
    return route.fulfill({json:{text:JSON.stringify(reply)}});
  });
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft"}).fill(input.draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(input.source.name);
  await page.getByLabel("Passage from the record").fill(input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.locator('.quality-row[data-axis="clarity"]').click();
  const facts=page.locator("details").filter({has:page.locator("summary").filter({hasText:/^Fact check/})}).first();
  await page.getByRole("button",{name:"Review missing reader context"}).click();
  const card=page.locator(".writing-note").filter({has:page.getByRole("heading",{name:"Context the reader needs"})});
  assert.ok(await card.isVisible());
  assert.match(await card.innerText(),/when to file/);
  assert.match(await card.innerText(),/2–3 p.m./);
  assert.equal(await facts.getAttribute("open"),null);
  await card.getByRole("button",{name:"Keep",exact:true}).click();
  assert.equal(await facts.getAttribute("open"),null);
  await facts.locator("summary").first().click();
  assert.match(await facts.innerText(),/source match/i);
});

test("an editor can compare the stadium and confirm the network for a different game", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const draft = "The weekend games\nHarbor vs. Forest\nVenue: East Park\nKickoff: 7 p.m. ET\nTV: Channel One\nValley vs. Lake\nVenue: North Park\nKickoff: 7 p.m. ET\nTV: Channel Two";
  const source = "Lake at Valley\nSite: North Park\nTime: 6 p.m. CT\nTV: Channel Two\nForest at Harbor\nSite: West Field\nTime: 6 p.m. CT\nTV: Channel One";
  const reply = {genre:"Report",facts:[],findings:[],
    profile:guide.reply.profile.map(row=>({...row,paragraph:1,quote:"The weekend games"}))};
  await page.route("**/api/review", route => route.request().method()==="POST"
    ? route.fulfill({json:{text:JSON.stringify(reply)}}) : route.continue());
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft"}).fill(draft);
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill("Game notes");
  await page.getByLabel("Passage from the record").fill(source);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const summary = page.locator("summary").filter({hasText:/^Fact check/});
  await summary.click();
  assert.match(await summary.innerText(),/1 possible game listing difference/);
  const first = page.locator("details[data-game]").filter({hasText:"Harbor vs. Forest"});
  const second = page.locator("details[data-game]").filter({hasText:"Valley vs. Lake"});
  assert.equal(await first.getAttribute("open"),"");
  assert.equal(await second.getAttribute("open"),null);
  await first.getByRole("button",{name:/Venue · East Park/}).click();
  const card = page.locator(".writing-note:visible");
  assert.match(await card.innerText(),/Harbor vs. Forest · Venue/);
  assert.match(await card.innerText(),/Game notes · Forest at Harbor · Paragraph 6/);
  assert.deepEqual(await card.locator("mark").allTextContents(),["East Park","West Field"]);
  await card.getByRole("button",{name:"This source applies"}).click();
  assert.match(await summary.innerText(),/1 contradiction/);
  await second.locator("summary").click();
  await second.getByRole("button",{name:/TV network · Channel Two/}).click();
  assert.deepEqual(await card.locator("mark").allTextContents(),["Channel Two","Channel Two"]);
  await card.getByRole("button",{name:"This source applies"}).click();
  assert.match(await second.getByRole("button",{name:/TV network · Channel Two/}).innerText(),/supported/i);
  assert.match(await summary.innerText(),/1 contradiction/);
});

test("the direct quality question defines the rubric and leads to the illustrated radar chart", async t => {
  const { browser, url } = await openSite(t);
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  await page.goto(url + "/faq.html#quality");
  const answer = page.getByRole("region", { name: "What does Synthesis Story Review mean by quality?" });
  const opening = await answer.locator("p").first().innerText();
  assert.match(opening.split(/[.!?]/, 1)[0], /quality.*readers/i);
  const explanation = await answer.innerText();
  for (const { label } of axes) assert.ok(explanation.toLowerCase().includes(label.toLowerCase()), label);
  assert.match(explanation, /how long they stayed.*audience data/i);
  assert.match(explanation, /passage/i);
  assert.match(explanation, /fact check/i);
  assert.match(explanation, /center.*farther|farther.*center/is);
  assert.doesNotMatch(explanation, /the librarian|atlases|library door/i);
  await answer.getByRole("link", { name: /radar chart/i }).click();
  assert.equal(new URL(page.url()).hash, "#radar-chart");
  const chart = page.locator("figure:target");
  assert.match(await chart.locator("figcaption").innerText(), /fictional.*footbridge/i);
  assert.ok(await chart.getByRole("img").isVisible());
  await page.getByRole("heading", { name: "The five dimensions" }).waitFor();
  for (const { id, label } of axes) {
    const dimension = page.locator("article#" + id);
    assert.equal(await dimension.getByRole("heading").innerText(), label);
    assert.match(await dimension.locator(".axis-question").innerText(), /\?$/);
  }
  assert.match(await page.locator("article#engagement").innerText(), /page views.*audience analytics/i);
});

test("a reader can follow a direct textGrain link and understand what Synthesis Story Review checks", async t => {
  const { browser, url } = await openSite(t);
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  t.after(() => page.close());
  await page.goto(url + "/faq.html#textgrain");
  const answer = page.getByRole("region", { name: /what is OpenAI’s textGrain/i });
  assert.equal(await answer.count(), 1, "the question is accessible without expanding another answer");
  const copy = await answer.innerText();
  assert.match(copy, /word choices/i);
  assert.match(copy, /European Union/);
  assert.match(copy, /worldwide/i);
  assert.match(copy, /Synthesis Story Review does not run/i);
  assert.match(copy, /without a match|no match/i);
  assert.ok(await answer.getByRole("link", { name: /OpenAI’s text watermark policy/i }).isVisible());
  assert.equal(await page.locator("h2:target").textContent(), await answer.getByRole("heading").textContent());
});

test("a reader can open the scoring answer directly and understand the separate ratings before an example", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(url+"/faq.html#overall-score");
  const answer = page.locator('section[aria-labelledby="overall-score"]');
  const opening = await answer.locator("p").first().innerText();
  assert.match(opening, /five dimensions/i);
  assert.match(opening, /divides by five/i);
  assert.match(opening, /average needs all five/i);
  assert.doesNotMatch(opening, /our library feature|brass key/i);
  assert.match(await answer.innerText(), /clarity is 48/i);
  assert.match(await answer.innerText(), /passage/i);
  await page.goto(url+"/quality-profile.html#rings");
  const levels = page.locator('section[aria-labelledby="rings"]');
  assert.doesNotMatch(await levels.innerText(), /the library feature/i);
});

test("a story or reporting record linked directly opens the matching readable material", async t => {
  const {browser,url}=await openSite(t);
  const page=await browser.newPage();
  await page.goto(url+"/article-example.html#original-record");
  await page.locator("#practice-source").waitFor({state:"visible",timeout:5000});
  assert.match(await page.locator("#practice-source").innerText(),/24 entries/);
  await page.goto(url+"/article-example.html#original-story");
  assert.ok(await page.getByLabel("Practice draft").isVisible());
  assert.match(await page.getByLabel("Practice draft").inputValue(),/brass key/);
});

test("the editor's full-article example opens a usable offline reading without replacing a reporter's draft", async t => {
  const {browser, url} = await openSite(t);
  const context = await browser.newContext({viewport:{width:360,height:800}});
  const requests = [];
  context.on("request", request => { if (request.method() === "POST") requests.push(request.url()); });
  const editor = await context.newPage();
  await editor.goto(url);
  const original = editor.getByRole("textbox", {name:"Your draft"});
  await original.fill("Copy still being reported.");
  const popup = context.waitForEvent("page");
  await editor.getByRole("link", {name:"Explore a full article review"}).click();
  const page = await popup;
  const selection = () => page.getByLabel("Practice draft").evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd));
  await page.getByRole("button", {name:"Find paragraph 2", exact:true}).click();
  assert.match(await selection(), /twice as many people/);
  await page.getByRole("button", {name:"Find paragraph 5", exact:true}).click();
  assert.match(await selection(), /made two entries/);
  const evidence = page.getByRole("region", {name:"Passage behind the rating"});
  const chart = page.getByRole("img", {name:"Writing quality profile"});
  assert.ok(await chart.isVisible());
  assert.equal(await page.getByRole("checkbox", {name:"Show scale positions"}).count(), 0);
  assert.equal(await chart.locator("polygon.radar-grid").count(), 5);
  assert.deepEqual(await chart.locator(".radar-rating").allTextContents(), ["Strong (82/100)","Strong (84/100)","Strong (86/100)","Developing (48/100)","Standout (94/100)"]);
  assert.match(await evidence.innerText(), /twice as many people/);
  assert.match(await evidence.locator(".quality-action").innerText(), /entries/);
  const point = chart.locator('.radar-dot[data-axis="reader-value"]');
  await point.click();
  assert.match(await evidence.locator("h4").innerText(), /Reader value/);
  const engagement = page.getByRole("button", {name:"Engaging writing Standout (94/100)"});
  await engagement.focus();
  await page.keyboard.press("Enter");
  assert.equal(await engagement.getAttribute("aria-pressed"), "true");
  assert.match(await evidence.innerText(), /page views and time spent come from audience analytics/i);
  assert.match(await evidence.locator(".quality-action").innerText(), /key/);
  await evidence.getByRole("button",{name:"Edit in draft"}).click();
  assert.match(await selection(), /brass key/);
  await page.locator(".fact-panel > summary").click();
  const unsupported = page.locator(".fact-link").filter({hasText:"twice as many people"});
  await unsupported.click();
  const card = page.locator(".writing-note:visible");
  await card.getByRole("button",{name:"Keep",exact:true}).click();
  assert.match(await unsupported.innerText(), /Insufficient evidence/);
  await card.getByRole("button",{name:"Adapt",exact:true}).click();
  await card.getByLabel("Your version").fill("coincided with twice as many gate entries");
  await card.getByRole("button",{name:"Use my version",exact:true}).click();
  assert.match(await page.getByLabel("Practice draft").inputValue(), /coincided with twice as many gate entries/);
  assert.equal(await page.locator(".structure-note").count(),1);
  assert.equal(await page.locator(".quality-row").count(),5);
  assert.ok(await page.locator(".review-version").isVisible());
  await page.getByRole("button",{name:"Restart practice review"}).click();
  await page.getByText("Original draft and review restored.",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("Practice draft").inputValue(), libraryStory.input.draft);
  assert.equal(await page.locator(".quality-row").count(),5);
  await page.locator(".draft-edits > li").filter({hasText:"Move before paragraph"}).getByRole("button",{name:"Use",exact:true}).click();
  const placement=page.getByRole("group",{name:"Paragraph in its new position"});
  assert.ok(await placement.isVisible());
  assert.equal(await placement.locator("q").last().textContent(),"The man at the scanner had come straight from work.");
  await page.getByRole("button",{name:"Undo this change"}).click();
  assert.equal(await page.getByLabel("Practice draft").inputValue(), libraryStory.input.draft);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await original.inputValue(),"Copy still being reported.");
  assert.deepEqual(requests,[]);
});

test("a writer can inspect the selected criterion and challenge a reading while keeping their draft", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  await page.goto(url + "/article-example.html");
  const evidence = page.getByRole("region",{name:"Passage behind the rating"});
  const original = await page.getByLabel("Practice draft").inputValue();
  assert.match(await page.locator(".profile-intro-copy").innerText(), /serve its readers/i);
  for (const {label,id} of axes) {
    await page.locator(".quality-row[data-axis='"+id+"']").click();
    const link = evidence.getByRole("link",{name:new RegExp(label+" criterion")});
    assert.equal(await link.count(),1);
    const popup = page.waitForEvent("popup");
    await link.click();
    const guide = await popup;
    await guide.waitForURL("**/quality-profile.html#"+id);
    assert.equal(await guide.locator("#"+id+" h3").innerText(),label);
    await guide.close();
  }
  await evidence.getByRole("button",{name:"Keep",exact:true}).click();
  assert.equal(await page.getByLabel("Practice draft").inputValue(),original);
  await page.goto(url+"/faq.html#challenge-reading");
  const answer = page.locator('[aria-labelledby="challenge-reading"]');
  assert.match(await answer.innerText(),/ten minutes/);
  assert.equal(await answer.getByRole("link",{name:"Report a mistaken reading"}).getAttribute("href"),"https://github.com/synthesisengineering/synthesis-story-review/issues/new?template=editorial-feedback.md");
});

test("a writer can keep a chart passage or edit its exact words without confirming a source", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(url + "/article-example.html");
  const evidence = page.getByRole("region",{name:"Passage behind the rating"});
  const factStatus = page.locator(".fact-panel > summary");
  const before = await factStatus.innerText();
  assert.equal(await evidence.getByRole("button",{name:"Keep",exact:true}).count(),1);
  await evidence.getByRole("button",{name:"Keep",exact:true}).click();
  await page.getByRole("button",{name:"Engaging writing Standout (94/100)"}).click();
  await page.getByRole("button",{name:"Clarity Developing (48/100)"}).click();
  assert.equal(await evidence.getByRole("button",{name:"Keep",exact:true}).getAttribute("aria-pressed"),"true");
  assert.equal(await factStatus.innerText(),before);
  await evidence.getByRole("button",{name:"Edit in draft"}).click();
  const draft = page.getByLabel("Practice draft");
  assert.equal(await draft.evaluate(box=>box.value.slice(box.selectionStart,box.selectionEnd)), libraryStory.reply.profile[3].quote);
  await page.keyboard.insertText("The gate logged 12 entries in one hour and 24 in three.");
  assert.ok((await draft.inputValue()).includes("The gate logged 12 entries in one hour and 24 in three."));
  assert.equal(await page.locator(".quality-row, .fact-panel").count(),0);
  await page.getByRole("button",{name:"Restart practice review"}).click();
  await page.getByText("Original draft and review restored.",{exact:true}).waitFor();
  assert.equal(await draft.inputValue(),libraryStory.input.draft);
  assert.ok(await evidence.getByRole("button",{name:"Keep",exact:true}).isVisible());
});

test("a reporter's own complete story reaches sponsored review, with genre, record and ending intact", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let posted;
  await page.route("**/api/review", async route => {
    if (route.request().method() !== "POST") return route.continue();
    posted = route.request().postDataJSON();
    await route.fulfill({json:{text:JSON.stringify(libraryStory.reply)}});
  });
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft"}).fill(libraryStory.input.draft);
  assert.match(await page.locator("#char-count").innerText(), /9 paragraphs/);
  await page.getByLabel("Article type").selectOption("Feature or review");
  await page.locator("#source-summary").click();
  await page.getByLabel("Name of the record").fill(libraryStory.input.source.name);
  await page.getByLabel("Passage from the record").fill(libraryStory.input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByText("9 paragraphs submitted. The ratings describe this draft and cite selected passages.",{exact:true}).waitFor();
  assert.deepEqual(posted,libraryStory.input);
  assert.equal(await page.locator(".quality-row").count(),5);
  await page.getByText("Across the article",{exact:true}).click();
  await page.getByRole("button",{name:"Find paragraph 5",exact:true}).click();
  assert.ok(await page.getByRole("textbox",{name:"Your draft"}).evaluate(field => field.value.slice(field.selectionStart,field.selectionEnd).includes("made two entries")));
  await page.locator(".fact-panel > summary").click();
  assert.equal(await page.locator(".fact-link").count(),4);
  assert.ok(await page.locator(".fact-panel").getByText(/At the end of the trial the board will decide/).first().isVisible());
  await page.getByText("Compare the draft and record yourself",{exact:true}).click();
  await page.getByRole("button",{name:"Find paragraph 8 in draft",exact:true}).click();
  assert.match(await page.getByRole("textbox",{name:"Your draft"}).evaluate(field=>field.value.slice(field.selectionStart,field.selectionEnd)), /clipboard/);
});

test("fresh reviews explain word ratings and missing points beside the story score", async t => {
  const {browser, url} = await openSite(t);
  const complete = libraryTrial.reply.profile;
  const cases = [
    {profile: complete, mean: "78.8/100", dots: 5},
    {profile: libraryStory.reply.profile, explanation: /word ratings.*fourth of five.*average/s, dots: 5},
    {profile: complete.map(row => row.id === "clarity" ? {...row, points: 99} : row),
      explanation: /4 of 5 dimensions.*100.*average/s, dots: 4},
    {profile: complete.map(row => ({...row, rating: "Insufficient evidence", points: null})),
      explanation: /couldn’t rate any of the five dimensions.*average/s, dots: 0},
  ];
  for (const item of cases) {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    try {
      await page.route("**/api/review", route => {
        if (route.request().method() !== "POST") return route.continue();
        assert.deepEqual(route.request().postDataJSON(), {draft: libraryStory.input.draft, genre: "Report", source: null});
        return route.fulfill({json: {text: JSON.stringify({...libraryTrial.reply, profile: item.profile})}});
      });
      await page.goto(url);
      await page.getByRole("textbox", {name: "Your draft", exact: true}).fill(libraryStory.input.draft);
      await page.getByLabel("Article type").selectOption("Report");
      await page.getByRole("button", {name: "Review my draft", exact: true}).click();
      const desk = page.locator(".draft-score-summary");
      await desk.waitFor();
      if (item.mean) {
        assert.match(await desk.locator(".story-average").innerText(), /78\.8\/100/);
      } else {
        assert.equal(await desk.locator(".story-average").count(), 0);
        assert.match(await desk.innerText(), item.explanation);
      }
      assert.equal(await page.locator(".radar-dot").count(), item.dots);
      const clarity = page.locator(".quality-row[data-axis=clarity]");
      await clarity.click();
      assert.equal(await page.locator(".quality-evidence mark").innerText(),
        libraryStory.reply.profile.find(row => row.id === "clarity").quote);
      if (item.dots === 4) {
        assert.equal(await clarity.locator(".quality-word").innerText(), "Developing (2/5)");
        assert.equal(await page.locator(".radar-dot[data-axis=clarity]").count(), 0);
      }
    } finally {
      await page.close();
    }
  }
});

test("a word-rated review opens the editorial passages and keeps its five-axis chart readable on narrow screens", async t => {
  const {browser, url} = await openSite(t);
  for (const viewport of [{width:320,height:568}, {width:320,height:740}, {width:360,height:800}, {width:390,height:844},
    {width:621,height:854}, {width:768,height:1024}, {width:1280,height:720}, {width:1440,height:900}]) {
    const page = await browser.newPage({viewport});
    await page.route("**/api/review", async route => {
      if (route.request().method() !== "POST") return route.continue();
      assert.deepEqual(route.request().postDataJSON(), {draft:libraryStory.input.draft, genre:"Auto", source:null});
      await route.fulfill({json:{text:JSON.stringify(libraryStory.reply)}});
    });
    await page.goto(url);
    await page.getByRole("textbox",{name:"Your draft"}).fill(libraryStory.input.draft);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const heading = page.getByRole("heading",{name:"Your article review",exact:true});
    await heading.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches(".draft-score-summary h3"));
    const chart = page.getByRole("img",{name:"Writing quality profile"});
    const ratings = await page.locator(".quality-row").all();
    const quote = page.getByRole("region",{name:"Passage behind the rating"}).locator("blockquote");
    assert.equal(ratings.length, 5);
    assert.equal(await quote.innerText(), libraryStory.reply.profile.find(row => row.id === "clarity").quote);
    assert.ok(await page.locator(".review-profile").evaluate(details => details.open));
    assert.ok(await page.locator(".review-change blockquote").isVisible());
    for (const element of [chart, ...ratings, quote]) {
      await element.scrollIntoViewIfNeeded();
      const bounds = await element.boundingBox();
      // Scrolling snaps to a pixel while layout coordinates can be fractional.
      assert.ok(bounds && Math.round(bounds.y) >= 0 && Math.round(bounds.y + bounds.height) <= viewport.height,
        `The initial ${viewport.width}×${viewport.height} view must show ${await element.getAttribute("role") || await element.innerText()} (${JSON.stringify(bounds)}).`);
    }
    for (const row of libraryStory.reply.profile) {
      await page.locator(`.quality-row[data-axis="${row.id}"]`).click();
      assert.equal(await quote.innerText(), row.quote);
    }
    assert.equal(await chart.getByText("Engaging writing", {exact:true}).evaluate(label => {
      const bounds = label.getBBox();
      return bounds.x >= 0 && bounds.x + bounds.width <= label.ownerSVGElement.viewBox.baseVal.width;
    }), true, "The whole engagement label fits the radar");
    await page.close();
  }
});

test("the full article and original record remain readable without scripts", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({javaScriptEnabled:false});
  await page.goto(url + "/article-example.html");
  await page.getByText("Read the complete practice article",{exact:true}).click();
  const paragraphs = await page.locator("#original-story p").allTextContents();
  assert.equal(paragraphs.join("\n\n"),libraryStory.input.draft);
  await page.getByText("Read the original reporting record",{exact:true}).click();
  assert.equal((await page.locator("#original-record p").allTextContents()).join("\n\n"),libraryStory.input.source.text);
});

test("unassessed dimensions keep their words and their gap on the first view", async t => {
  const {page,submit} = await openGuide(t, () => ({
    ...guide.reply, profile:guide.reply.profile.map(row => row.id === "contribution" ? {...row,rating:"Insufficient evidence"} : row),
  }));
  await submit.click();
  const row = page.locator(".quality-row").filter({hasText:"Contribution"});
  assert.equal(await row.locator(".quality-word").innerText(),"Insufficient evidence");
  assert.ok(await page.getByRole("img", {name:"Writing quality profile"}).isVisible());
  assert.equal(await page.locator(".radar-profile").count(),0);
  assert.equal(await page.locator(".radar-dot").count(),4);
  assert.ok(await page.getByText(/Contribution — Insufficient evidence/).last().isVisible());
});

test("a narrow screen keeps every unscored quality selectable without inventing a zero", async t => {
  const {page,submit} = await openGuide(t, () => ({
    ...guide.reply, profile:guide.reply.profile.map((row,i) => ({
      ...row, rating:i % 2 ? "Insufficient evidence" : "Not applicable"
    })),
  }));
  await page.setViewportSize({width:320,height:740});
  await submit.click();
  const chart = page.getByRole("img", {name:"Writing quality profile"});
  await chart.waitFor();
  assert.equal(await chart.locator(".radar-dot, .radar-profile, .radar-edge").count(),0);
  const rows = page.locator(".quality-row");
  const evidence = page.getByRole("region", {name:"Passage behind the rating"});
  for (const [i,item] of guide.reply.profile.entries()) {
    const row = rows.nth(i);
    await row.click();
    assert.doesNotMatch(await row.innerText(), /\/5/);
    assert.equal(await evidence.locator("mark").innerText(), item.quote);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("a reporter can learn, rehearse a review and return to an untouched draft", async t => {
  const {browser, url} = await openSite(t);
  const context = await browser.newContext({viewport: {width: 360, height: 800}});
  const posts = [];
  context.on("request", request => { if (request.method() === "POST") posts.push(request.url()); });
  const editor = await context.newPage();
  await editor.goto(url);
  await editor.getByRole("textbox", {name:"Your draft", exact:true}).fill("My unfinished story.");
  const popup = context.waitForEvent("page");
  await editor.getByRole("navigation", {name:"Synthesis Story Review"}).getByRole("link", {name:/Tutorial/}).click();
  const page = await popup;
  await page.waitForURL("**/tutorial.html");
  await page.getByRole("button", {name:"Start practice review"}).click();
  const draft = page.getByLabel("Practice draft");
  assert.equal(await draft.inputValue(), guide.input.draft);
  const clarity = page.getByRole("button", {name:"Clarity Mixed (3/5)"});
  assert.equal(await clarity.getAttribute("aria-pressed"), "true");
  const evidence = page.getByRole("region", {name:"Passage behind the rating"});
  await evidence.getByRole("button", {name:"Edit in draft"}).click();
  assert.equal(await draft.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), "Walking across Mill Street on Tuesday morning?");
  const chart = page.getByRole("img", {name:"Writing quality profile"});
  assert.ok(await chart.isVisible());
  const shape = await chart.locator(".radar-profile").getAttribute("points");
  const ratings = await chart.locator(".radar-rating").allTextContents();
  await page.locator(".fact-panel > summary").click();
  const advice = page.locator(".fact-link").filter({hasText:"Leave ten minutes earlier"});
  await advice.click();
  const card = page.locator(".writing-note:visible");
  assert.deepEqual(await card.locator("mark").allTextContents(), ["Leave ten minutes earlier than usual.", "Allow ten extra minutes on foot."]);
  await card.getByRole("button", {name:"Keep",exact:true}).click();
  assert.match(await advice.innerText(), /Advice kept/);
  const hours = page.locator(".fact-link").filter({hasText:"Between 7 a.m. and noon"});
  await hours.click();
  await card.getByRole("button", {name:/^(This source applies|Supports this claim)$/}).click();
  const route = page.locator(".fact-link").filter({hasText:"take the signed route"});
  assert.match(await route.innerText(), /Check source match/);
  await route.click();
  await card.getByRole("button", {name:"Different or unclear"}).click();
  assert.match(await route.innerText(), /Insufficient evidence/);
  assert.match(await hours.innerText(), /Supported/);
  await advice.click();
  await card.getByRole("button", {name:"Adapt",exact:true}).click();
  await card.getByLabel("Your version").fill("Allow ten extra minutes on foot.");
  await card.getByRole("button", {name:"Use my version",exact:true}).click();
  assert.match(await draft.inputValue(), /Allow ten extra minutes on foot\.$/);
  await page.getByRole("button", {name:"Restart practice review"}).click();
  assert.equal(await draft.inputValue(), guide.input.draft);
  assert.equal(await page.locator(".quality-row").count(), 5);
  await page.getByRole("navigation", {name:"Synthesis Story Review"}).getByRole("link", {name:"Quality profile"}).click();
  const diagram = page.getByRole("img", {name:"Footbridge quality profile"});
  assert.equal(await diagram.locator(".radar-profile").getAttribute("points"), shape);
  assert.deepEqual(await diagram.locator(".radar-rating").allTextContents(), ratings);
  assert.equal(await editor.getByRole("textbox", {name:"Your draft", exact:true}).inputValue(), "My unfinished story.");
  assert.deepEqual(posts, []);
});

test("the introduction, walkthrough, rubric and FAQ are readable without scripts on a narrow screen", async t => {
  const {browser, url} = await openSite(t);
  const page = await browser.newPage({javaScriptEnabled:false, viewport:{width:320,height:750}});
  for (const file of ["about.html", "tutorial.html", "quality-profile.html", "faq.html"]) {
    assert.equal((await page.goto(url + "/" + file)).status(), 200, file);
    assert.ok(await page.locator("h1").isVisible());
    assert.equal(await page.locator('nav[aria-label="Synthesis Story Review"] [aria-current=page]').count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), file);
  }
  await page.getByRole("navigation", {name:"Synthesis Story Review"}).getByRole("link", {name:"Quality profile"}).click();
  for (const label of ["Reader value","Contribution","Specificity","Clarity","Engaging writing"]) {
    assert.ok(await page.getByRole("heading", {name:label, exact:true}).isVisible(), label);
  }
  await page.getByRole("navigation", {name:"Synthesis Story Review"}).getByRole("link", {name:"Tutorial"}).click();
  assert.ok(await page.getByText(guide.input.draft, {exact:true}).isVisible());
  assert.equal(await page.locator("#record-label").innerText(), guide.input.source.name);
  assert.equal((await page.locator("#example-record p").allTextContents()).join("\n\n"), guide.input.source.text);
  await page.getByText("Compare the ten-minute advice", {exact:true}).click();
  assert.ok(await page.getByText("Allow ten extra minutes on foot.", {exact:true}).isVisible());
  await page.getByRole("navigation", {name:"Synthesis Story Review"}).getByRole("link", {name:"About"}).click();
  assert.equal(await page.getByRole("link", {name:"Suggest an improvement"}).getAttribute("href"), "https://github.com/synthesisengineering/synthesis-story-review/issues/new");
});

test("a journalist can inspect all five ratings and both outstanding claims after a partial fact check", async t => {
  let calls = 0;
  let reply = guide.reply;
  const {page, draft, submit} = await openGuide(t, () => { calls++; return reply; });
  await submit.click();
  await page.getByRole("heading", { name: "Your article review" }).waitFor();
  const rows = page.locator(".quality-row");
  assert.equal(await rows.count(), 5);
  for (const [i, item] of guide.reply.profile.entries()) {
    const row = rows.nth(i);
    await row.click();
    const evidence = page.getByRole("region", {name:"Passage behind the rating"});
    const position = ["Limited","Developing","Mixed","Strong","Standout"].indexOf(item.rating) + 1;
    assert.equal(await row.locator(".quality-word").innerText(), item.rating + " (" + position + "/5)");
    assert.equal(await evidence.locator("mark").innerText(), item.quote);
    assert.equal(await evidence.locator(".quality-reason").innerText(), item.reason);
    await evidence.getByRole("button", {name:"Edit in draft"}).click();
    assert.equal(await draft.evaluate(box => box.value.slice(box.selectionStart, box.selectionEnd)), item.quote);
  }
  assert.ok(await page.getByRole("img", { name: "Writing quality profile" }).isVisible());
  const facts = page.locator(".fact-panel");
  const factSummary = facts.locator(":scope > summary");
  assert.match(await factSummary.innerText(), /Incomplete.*2 claims to check/s);
  await factSummary.click();
  for (const fact of guide.reply.facts) {
    const claim = facts.getByRole("button", { name: fact.quote + " Needs checking" });
    await claim.click();
    assert.equal(await page.locator(".writing-note:visible mark").first().innerText(), fact.quote);
    assert.ok(await page.locator(".writing-note:visible").getByRole("button",{name:"Keep",exact:true}).isVisible());
  }
  await page.locator(".writing-note:visible").getByRole("button",{name:"Keep",exact:true}).click();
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

test("a journalist can verify the hours and route independently and compare the advice with its source", async t => {
  const variants = JSON.parse(await readFile(new URL("../footbridge-facts.json", import.meta.url), "utf8"));
  let facts;
  const {page, draft, submit} = await openGuide(t, () => ({...guide.reply,facts}));
  for (const [index, variant] of variants.entries()) {
    facts = variant;
    const received = page.waitForResponse(r => r.url().endsWith("/api/review") && r.request().method() === "POST");
    await submit.click();
    await received;
    await page.getByRole("heading", {name:"Your article review"}).waitFor();
    const panel = page.locator(".fact-panel");
    await panel.locator("summary").first().click();
    const card = page.locator(".writing-note:visible");
    const check = words => panel.locator(".fact-link").filter({hasText:words});
    const time = check("Between 7 a.m. and noon");
    const route = check("take the signed route along Dock Street");
    assert.doesNotMatch(await time.innerText(), /Dock Street/);
    await time.click();
    assert.equal(await card.locator("mark").last().innerText(),"The Mill Street footbridge will close on Tuesday from 7 a.m. until noon.");
    await card.getByRole("button",{name:/^(This source applies|Supports this claim)$/}).click();
    assert.match(await time.innerText(),/Supported/);
    assert.match(await route.innerText(),/Check source match/);
    await route.click();
    assert.equal(await card.locator("mark").last().innerText(),"The signed route along Dock Street is step-free.");
    await card.getByRole("button",{name:"Different or unclear"}).click();
    assert.match(await time.innerText(),/Supported/);
    assert.match(await route.innerText(),/Insufficient evidence/);
    const advice = check("Leave ten minutes earlier than usual.");
    await advice.click();
    assert.deepEqual(await card.locator("mark").allTextContents(), ["Leave ten minutes earlier than usual.", "Allow ten extra minutes on foot."]);
    assert.ok(await card.getByRole("button",{name:"Adapt",exact:true}).isVisible());
    const keepAdvice = card.getByRole("button", {name:"Keep", exact:true});
    if (index === 0) {
      assert.equal(await keepAdvice.getAttribute("aria-pressed"), "false");
      await keepAdvice.click();
    }
    assert.equal(await keepAdvice.getAttribute("aria-pressed"), "true");
    assert.match(await advice.innerText(), /Advice kept/);
    assert.match(await time.innerText(), /Supported/);
    assert.match(await route.innerText(), /Insufficient evidence/);
    assert.equal(await draft.inputValue(), guide.input.draft);
    assert.equal(await page.locator(".quality-row").count(),5);
  }
});

test("library article shows distinct ratings and a single decision for the opening claim", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.goto(url + "/article-example.html");
  const evidence = page.getByRole("region",{name:"Passage behind the rating"});
  await evidence.waitFor();
  const clarity = page.getByRole("button",{name:"Clarity Developing (48/100)"});
  const strength = page.getByRole("button",{name:"Engaging writing Standout (94/100)"});
  assert.equal(await clarity.getAttribute("data-band"),"developing");
  assert.equal(await strength.getAttribute("data-band"),"strong");
  const color = row => row.locator(".quality-word").evaluate(el=>getComputedStyle(el).color);
  assert.notEqual(await color(clarity),await color(strength));
  assert.match(await evidence.innerText(),/twice as many people/);
  assert.equal(await page.locator(".structure-note blockquote:visible").filter({hasText:"Longer Thursday hours brought twice as many people"}).count(),0);
  await strength.focus();
  await strength.press("Enter");
  assert.match(await evidence.innerText(),/brass key/);
  assert.equal(await strength.getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator(".radar-selection[data-axis=engagement]").isVisible(),true);
});

test("pasting a URL previews its editable text and never sends a model review on import", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let imports=0,reviews=0;
  await page.route("**/api/import",async route=>{
    imports++;
    assert.equal(route.request().postDataJSON().url,"https://news.example.org/library");
    await route.fulfill({json:{title:"Thursday after six",site:"Example Gazette",url:"https://news.example.org/library",text:libraryStory.input.draft,warning:""}});
  });
  await page.route("**/api/review",async route=>{
    if (route.request().method() === "POST") reviews++;
    await route.continue();
  });
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill("https://news.example.org/library");
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  await page.getByText("Example Gazette",{exact:true}).waitFor();
  assert.match(await draft.inputValue(),/^Thursday after six\n\nAt six on Thursday/);
  assert.match(await draft.inputValue(),/nobody was still standing at the copier\.$/);
  assert.equal(await page.locator("#source-text").inputValue(),"");
  assert.ok(await page.getByRole("button",{name:"Review my draft",exact:true}).isVisible());
  assert.equal(imports,1); assert.equal(reviews,0);
  await draft.fill("My unpublished revision.");
  assert.equal(await draft.inputValue(),"My unpublished revision.");
});

test("a shared public link shows a partial article explicitly until the reporter confirms the ending", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const link = "https://news.example.org/library";
  const posted = [];
  page.on("request",r=>{ if (r.method()==="POST") posted.push(new URL(r.url()).pathname); });
  await page.route("**/api/import",route=>route.fulfill({json:{url:link,title:"Thursday after six",site:"Example Gazette",
    text:"The library opened for its first evening shift.",warning:"This article continues on another page. Check the ending."}}));
  await page.goto(url + "/#url=" + encodeURIComponent(link));
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  const excerpt = page.getByRole("button",{name:"Review this excerpt",exact:true});
  await excerpt.waitFor();
  assert.equal(new URL(page.url()).hash,"");
  const draft=page.getByRole("textbox",{name:"Your draft"});
  await draft.press("ControlOrMeta+End");
  await draft.press("End");
  await draft.press("Enter");
  await draft.pressSequentially("At eight, the librarian turned the brass key.");
  assert.equal(await excerpt.isVisible(),true);
  await page.getByRole("button",{name:"I’ve checked the whole article"}).click();
  assert.equal(await page.getByRole("button",{name:"Review my draft",exact:true}).isVisible(),true);
  assert.deepEqual(posted,["/api/import"]);
});

test("an imported excerpt keeps its scope and a replacement draft gets a fresh scope", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const link = "https://news.example.org/walking-guide";
  await page.route("**/api/import", route => route.fulfill({json:{
    url:link, text:guide.input.draft, warning:"This article continues on another page."
  }}));
  const scopes = [];
  await page.route("**/api/review", route => {
    if (route.request().method() !== "POST") return route.continue();
    scopes.push(route.request().postDataJSON().excerpt ?? false);
    return route.fulfill({json:{text:JSON.stringify(guide.reply)}});
  });
  await page.goto(url);
  const field = page.getByRole("textbox",{name:"Your draft"});
  await field.fill(link);
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  await page.getByRole("button",{name:"Review this excerpt",exact:true}).click();
  await page.getByRole("heading",{name:"Your excerpt review",exact:true}).waitFor({timeout:5000});
  assert.match(await page.locator(".reading-scope").innerText(),/1 paragraph submitted.*this excerpt/);
  assert.equal(await page.locator(".quality-row").count(),5);
  await field.fill("");
  await field.fill(guide.input.draft);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.match(await page.locator(".reading-scope").innerText(),/this draft/);
  assert.deepEqual(scopes,[true,false]);
});

test("a stopped link preview keeps the address and offers the next editorial step", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const submissions = [];
  page.on("request", request => {
    if (request.method() === "POST") submissions.push(new URL(request.url()).pathname);
  });
  await page.route("**/api/review", route => route.fulfill({json:{
    provider:"Example reviewer", siteKey:"test-site", maxCharacters:48000
  }}));
  await page.route("https://challenges.cloudflare.com/**", route => route.abort("failed"));
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  const address = "https://news.example.org/evening-library";
  await draft.fill(address);
  const preview = page.getByRole("button",{name:"Preview article",exact:true});
  await preview.click();
  const notice = page.locator("#status.error");
  await notice.waitFor();
  assert.match(await notice.innerText(), /browser check.*before Synthesis Story Review requested the article/i);
  assert.match(await notice.innerText(), /Preview article.*again.*replace the link with the article text/i);
  assert.equal(await draft.inputValue(), address);
  assert.equal(await preview.isEnabled(), true);
  await draft.fill(guide.input.draft);
  assert.ok(await page.getByRole("button",{name:"Review my draft",exact:true}).isEnabled());
  assert.deepEqual(submissions, []);
});

test("a reporter can use a source from a formatted paste after a publisher declines an article", async t => {
  const [matchedFacts] = JSON.parse(await readFile(new URL("../footbridge-facts.json",import.meta.url),"utf8"));
  const {browser,url} = await openSite(t);
  const context = await browser.newContext({permissions:["clipboard-read","clipboard-write"],viewport:{width:390,height:844}});
  const page = await context.newPage();
  const articleUrl = "https://news.example.org/footbridge";
  const sourceUrl = "https://records.example.org/works-notice-14";
  const imports = [], submissions = [];
  await page.route("**/api/import", route => {
    const requested = route.request().postDataJSON().url;
    imports.push(requested);
    if (requested === articleUrl) return route.fulfill({status:403,json:{code:"refused"}});
    assert.equal(requested,sourceUrl);
    return route.fulfill({json:{title:guide.input.source.name,text:guide.input.source.text,url:sourceUrl}});
  });
  await page.route("**/api/review", route => {
    if (route.request().method() === "GET") return route.continue();
    submissions.push(route.request().postDataJSON());
    return route.fulfill({json:{text:JSON.stringify({...guide.reply,facts:matchedFacts})}});
  });
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  await draft.fill(articleUrl);
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  const recovery = page.getByRole("region",{name:"The publisher declined the request"});
  await recovery.waitFor();
  assert.equal(await recovery.getByRole("link",{name:"Open the publisher’s page"}).getAttribute("href",{timeout:2000}),articleUrl);
  await recovery.getByRole("button",{name:"Paste article text"}).click();
  const plain = guide.input.draft;
  const html = '<p>' + plain.replace('signed route','<a href="' + sourceUrl + '">signed route</a>') + '</p>';
  await page.evaluate(async ({plain,html}) => navigator.clipboard.write([new ClipboardItem({
    'text/plain':new Blob([plain],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})
  })]),{plain,html});
  await draft.press('ControlOrMeta+v');
  await page.waitForFunction(expected => document.getElementById('content').value===expected,plain,{timeout:3000});
  const links = page.getByRole("region",{name:"Links in your draft"});
  assert.equal(await links.getByRole("link",{name:/signed route/}).getAttribute("href",{timeout:2000}),sourceUrl);
  assert.deepEqual(imports,[articleUrl]);
  assert.deepEqual(submissions,[]);
  await links.getByRole("button",{name:"Add as reporting"}).click();
  await page.waitForFunction(text => document.getElementById('source-text').value===text,guide.input.source.text);
  assert.deepEqual(imports,[articleUrl,sourceUrl]);
  assert.deepEqual(submissions,[]);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("heading",{name:"Your second read"}).waitFor();
  assert.equal(submissions.length,1);
  assert.equal(submissions[0].draft,plain);
  assert.deepEqual(submissions[0].source,{...guide.input.source,url:sourceUrl});
  await page.locator(".fact-panel > summary").click();
  await page.locator(".fact-panel").getByRole("button",{name:/step-free|Dock Street/i}).first().click();
  const evidence = page.locator(".writing-note:visible .note-passage");
  assert.equal(await evidence.locator("mark").last().innerText(),"The signed route along Dock Street is step-free.");
  assert.equal(await evidence.getByRole("link",{name:/Open source/}).getAttribute("href",{timeout:3000}),sourceUrl);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await context.close();
});

test("a linked record can be pasted after a public refusal while a managed edition keeps its access policy",async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const article = "https://news.example.org/mill-street";
  const notice = "https://works.example.org/notice";
  const edition = "https://edition.example.org/briefing";
  const requests = [];
  await page.route("**/api/import",route => {
    const link = route.request().postDataJSON().url;
    requests.push(link);
    if (link === article) return route.fulfill({json:{url:article,title:"Mill Street",text:guide.input.draft,
      links:[{label:"signed route",url:notice},{label:"Dock Street",url:edition}]}});
    return route.fulfill({status:403,json:{code:link===notice ? "subscriber_only" : "publisher_access"}});
  });
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  await draft.fill(article);
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  const links = page.getByRole("region",{name:"Links in your draft"});
  const managed = links.getByRole("listitem").filter({hasText:"Dock Street"});
  await managed.getByRole("button",{name:"Add as reporting"}).click();
  await managed.getByText(/installation manages access/).waitFor();
  assert.equal(await managed.getByRole("button",{name:"Paste a source passage"}).count(),0);
  const published = links.getByRole("listitem").filter({hasText:"signed route"});
  await published.getByRole("button",{name:"Add as reporting"}).click();
  await published.getByRole("button",{name:"Paste a source passage"}).click();
  const passage = page.getByLabel("Passage from the record");
  assert.equal(await passage.inputValue(),"");
  assert.equal(await passage.evaluate(node=>node===document.activeElement),true);
  await passage.fill(guide.input.source.text);
  await published.getByRole("button",{name:"Show reporting passage"}).click();
  assert.deepEqual(requests,[article,edition,notice]);
  assert.equal(await page.locator("[data-record-origin] a").getAttribute("href"),notice);
  await draft.fill("A different story.");
  await links.waitFor({state:"hidden"});
  assert.equal(await passage.inputValue(),guide.input.source.text);
  await page.getByRole("button",{name:"Remove source link"}).click();
  assert.equal(await page.locator("[data-record-origin] a").getAttribute("href"),null);
  assert.equal(await passage.inputValue(),guide.input.source.text);
});

test("link recovery preserves the reporter's work and can review a selected passage on a phone", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const submissions = [];
  await page.route("**/api/review", route => {
    if (route.request().method() === "GET") {
      return route.fulfill({json:{installation:"public",provider:"Test reviewer",maxCharacters:48000,
        allowance:{limit:100,remaining:84,resetsAt:new Date(Date.now()+3600000).toISOString()}}});
    }
    submissions.push(route.request().postDataJSON());
    return route.fulfill({json:{text:JSON.stringify(guide.reply)}});
  });
  await page.route("**/api/import", route => route.fulfill({status:403,json:{
    code:"subscriber_only",error:"The publisher marked this story as subscriber-only."
  }}));
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  const address = "https://news.example.org/walking-guide";
  await page.getByLabel("Name of the record").fill(guide.input.source.name);
  await page.getByLabel("Passage from the record").fill(guide.input.source.text);
  await draft.fill(address);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const feedback = page.getByRole("region",{name:"The publisher marks this story as subscriber-only"});
  await feedback.waitFor({timeout:4000});
  assert.ok(await feedback.getByRole("heading").evaluate(node => node === document.activeElement));
  assert.match(await feedback.innerText(),/public editor/i);
  assert.match(await feedback.innerText(),/internal tools directory/i);
  assert.equal(await draft.inputValue(),address);
  assert.equal(await page.getByLabel("Passage from the record").inputValue(),guide.input.source.text);
  assert.equal(submissions.length,0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"link-recovery-phone.png"),animations:"disabled"});
  }
  await feedback.getByRole("button",{name:"Paste a passage",exact:true}).press("Enter");
  assert.deepEqual(await draft.evaluate(node => [document.activeElement === node,node.selectionStart,node.selectionEnd]),
    [true,0,address.length]);
  await page.keyboard.insertText(guide.input.draft);
  const review = page.getByRole("button",{name:"Review this excerpt",exact:true});
  assert.equal(submissions.length,0);
  await review.press("Enter");
  await page.getByRole("heading",{name:"Your excerpt review",exact:true}).waitFor();
  assert.equal(submissions.length,1);
  assert.equal(submissions[0].excerpt,true);
  assert.equal(await page.locator(".quality-row").count(),5);
});

test("link recovery explains the failure and retries into an explicitly incomplete preview", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  let cause = "refused";
  let imports = 0;
  let scores = 0;
  const address = "https://news.example.org/bridge";
  const failures = [
    ["refused","The publisher declined the request"],
    ["missing","Check the article address"],
    ["unsupported","This page could not be imported"],
    ["temporary","The page did not finish loading"]
  ];
  await page.route("**/api/import", route => {
    imports++;
    return cause ? route.fulfill({status:422,json:{code:cause}})
      : route.fulfill({json:{url:address,title:"Footbridge update",text:guide.input.draft,
        excerpt:true,warning:"The ending could not be verified."}});
  });
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/api/review")) scores++; });
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(address);
  for (const [code,title] of failures) {
    cause = code;
    await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
    const feedback = page.getByRole("region",{name:title,exact:true});
    await feedback.waitFor({timeout:4000});
    assert.match(await feedback.innerText(),/this installation/i);
    assert.equal(await draft.inputValue(),address);
    assert.equal(await feedback.getByRole("link",{name:"Help with article links"}).getAttribute("href"),"faq.html#link-preview-help");
    if (code === "refused") {
      assert.match(await feedback.innerText(),/may.*automated/i);
      assert.doesNotMatch(await feedback.innerText(),/subscriber.only/i);
    }
  }
  const last = page.getByRole("region",{name:failures.at(-1)[1]});
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"link-recovery-desktop.png"),animations:"disabled"});
  }
  cause = null;
  await last.getByRole("button",{name:"Retry link",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Review this excerpt",exact:true}).waitFor();
  assert.match(await page.locator("#import-preview").innerText(),/excerpt/i);
  assert.ok((await draft.inputValue()).includes(guide.input.draft));
  assert.equal(imports,5);
  assert.equal(scores,0);
});

const publisherLink = "https://news.example.org/walking-guide";
const siteReviewer = {provider:"ollama",model:"fixture"};

function publisherPreview(changes = {}) {
  return {url:publisherLink,site:"Example Gazette",text:guide.input.draft,title:"",warning:"",
    publisher:{id:"gazette",version:"1.0.0",sourceId:"walk-14",publication:"Example Gazette",
      edition:"River edition",revision:"r1",byline:"Casey Lane",completeness:"complete",
      notice:"Cleared for the installation reviewer.",reviewers:[siteReviewer],receipt:"signed-preview-1",
      editionFingerprint:changes.revision || "r1",...changes}};
}

async function installedPreview(page, imported, reviewResponse) {
  const imports = [],reviews = [];
  await page.route("**/api/import", route => {
    imports.push(route.request().postDataJSON());
    return route.fulfill(imported(imports.length));
  });
  await page.route("**/api/review", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({json:{installation:"self-hosted",provider:"Site reviewer",
      reviewer:siteReviewer,maxCharacters:48000,allowance:{limit:null},publisherSources:{configured:true},
      history:{enabled:true,mode:"standalone",retentionDays:3}}});
    reviews.push({body:req.postDataJSON(),headers:req.headers()});
    return route.fulfill(reviewResponse ? reviewResponse(reviews.length)
      : {json:{text:JSON.stringify(guide.reply),saveReceipt:"must-not-be-offered",reviewer:siteReviewer}});
  });
  return {imports,reviews};
}

test("a reporter chooses which links from a publisher edition to attach as reporting", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const minutes = {url:"https://example.org/minutes",label:"board minutes"};
  const restricted = {url:"https://news.example.org/staff",label:"staff edition"};
  const text = guide.input.draft+"\n\nThe board minutes describe the detour. The staff edition covers the repairs.";
  const preview = {...publisherPreview(),text,links:[minutes,restricted]};
  const record = {url:minutes.url,title:"Works board minutes",text:"The signed route along Dock Street is step-free."};
  const {imports,reviews} = await installedPreview(page,count => {
    if (count === 1) return {json:preview};
    if (count === 2) return {json:record};
    return {json:{...publisherPreview({reviewers:[]}),url:restricted.url}};
  });
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  const links = page.getByRole("region",{name:"Links in your draft"});
  const minutesRow = links.getByRole("listitem").filter({hasText:minutes.label});
  assert.equal(await minutesRow.getByRole("link").getAttribute("href",{timeout:3000}),minutes.url);
  assert.equal(await draft.inputValue(),text);
  assert.equal(await page.getByLabel("Passage from the record").inputValue(),"");
  assert.deepEqual(imports.map(item=>item.url),[publisherLink]);
  assert.equal(reviews.length,0);
  await minutesRow.getByRole("button",{name:"Add as reporting"}).click();
  await minutesRow.getByText(/Source attached/).waitFor();
  const restrictedRow = links.getByRole("listitem").filter({hasText:restricted.label});
  await restrictedRow.getByRole("button",{name:"Add as reporting"}).click();
  await restrictedRow.getByText(/installation manages access/).waitFor();
  assert.deepEqual(imports.map(item=>item.url),[publisherLink,minutes.url,restricted.url]);
  assert.equal(await page.getByLabel("Passage from the record").inputValue(),record.text);
  assert.equal(reviews.length,0);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(reviews.length,1);
  assert.equal(reviews[0].headers["x-slopcheck-article-source"],preview.publisher.receipt);
  assert.deepEqual(reviews[0].body.source,{name:record.title,text:record.text,url:minutes.url});
});

test("a publisher edition keeps its source and sends an edited passage only to the installation reviewer", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.addInitScript(() => localStorage.setItem("slopcheck.tier","byok"));
  const {imports,reviews} = await installedPreview(page,() => ({json:publisherPreview()}));
  await page.goto(url);
  await page.getByLabel("Name of the record").fill(guide.input.source.name);
  await page.getByLabel("Passage from the record").fill(guide.input.source.text);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const source = page.getByRole("region",{name:"Publisher edition",exact:true});
  await source.waitFor({timeout:3500});
  for (const detail of ["Example Gazette","River edition","r1","Casey Lane","Complete","Cleared for the installation reviewer."]) {
    assert.ok((await source.innerText()).includes(detail),detail);
  }
  assert.equal(await page.locator("body").innerText().then(text=>text.includes("signed-preview-1")),false);
  assert.equal(await source.getByRole("button",{name:"Use installation reviewer",exact:true}).isVisible(),true);
  assert.equal(reviews.length,0);
  await source.getByRole("button",{name:"Use installation reviewer",exact:true}).press("Enter");
  await page.locator("#review-settings > summary").click();
  assert.ok(await page.getByLabel("Use my own provider key").isDisabled());
  assert.ok(await page.locator("#detailed-button").isDisabled());
  await page.locator("#review-settings > summary").click();
  await draft.fill(guide.input.draft+"\n\nThe footpath reopens at noon.");
  assert.ok(await source.isVisible());
  assert.equal(imports.length,1);
  assert.equal(reviews.length,0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    await source.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"publisher-phone.png"),animations:"disabled"});
  }
  await page.getByRole("button",{name:"Review my draft",exact:true}).press("Enter");
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(await page.locator(".quality-row").count(),5);
  assert.deepEqual(reviews[0].body,{draft:await draft.inputValue(),genre:"Auto",source:guide.input.source});
  assert.equal(reviews[0].headers["x-slopcheck-article-source"],"signed-preview-1");
  assert.equal(await page.locator("#compare-reviewed").isVisible(),false);
  assert.equal(await page.locator("#private-review").isVisible(),false);
  assert.equal(await page.locator("#reading-record").isVisible(),false);
});

test("a refreshed publisher edition lets the reporter keep their draft before choosing the new text", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  function imported(n) {
    return {json:n === 1 ? publisherPreview() : {...publisherPreview({revision:"r2",receipt:"signed-preview-2"}),
      text:guide.input.draft+"\n\nCrews have reopened the footpath."}};
  }
  const {imports,reviews} = await installedPreview(page,imported);
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const source = page.getByRole("region",{name:"Publisher edition",exact:true});
  await source.waitFor({timeout:3500});
  const myWords = guide.input.draft+"\n\nThe editor wants to verify the last update.";
  await draft.fill(myWords);
  await source.getByRole("button",{name:"Refresh from publisher",exact:true}).press("Enter");
  const fresh = page.getByRole("region",{name:"Refreshed publisher edition",exact:true});
  await fresh.waitFor();
  assert.match(await fresh.innerText(),/r2/);
  assert.match(await fresh.getByRole("textbox").inputValue(),/Crews have reopened/);
  assert.equal(await draft.inputValue(),myWords);
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    await fresh.scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"publisher-desktop.png"),animations:"disabled"});
  }
  await fresh.getByRole("button",{name:"Keep my draft",exact:true}).press("Enter");
  assert.equal(await draft.inputValue(),myWords);
  assert.match(await source.innerText(),/r1/);
  assert.equal(reviews.length,0);
  await source.getByRole("button",{name:"Refresh from publisher",exact:true}).press("Enter");
  await fresh.getByRole("button",{name:"Use refreshed edition",exact:true}).press("Enter");
  assert.match(await draft.inputValue(),/Crews have reopened/);
  assert.match(await source.innerText(),/r2/);
  assert.equal(imports.length,3);
  assert.equal(reviews.length,0);
  await page.getByRole("button",{name:"Review my draft",exact:true}).press("Enter");
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(reviews[0].headers["x-slopcheck-article-source"],"signed-preview-2");
});

test("a publisher refusal and an incomplete edition give the reporter different next steps", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const partial = publisherPreview({completeness:"partial",missing:["The ending was unavailable."]});
  const {reviews} = await installedPreview(page, n => n === 1
    ? {status:403,json:{code:"publisher_access",error:"private internal details"}}
    : {json:{...partial,excerpt:true,knownIncomplete:true,warning:"The ending was unavailable."}},
    () => ({status:409,json:{code:"publisher_changed"}}));
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const recovery = page.locator("#link-recovery");
  await recovery.waitFor();
  assert.match(await recovery.innerText(),/installation.*operator/i);
  assert.doesNotMatch(await recovery.innerText(),/private internal details|Paste article text|Paste a passage/);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const source = page.getByRole("region",{name:"Publisher edition",exact:true});
  await source.waitFor({timeout:3500});
  assert.match(await source.innerText(),/ending was unavailable/);
  assert.equal(await page.locator("#import-complete").isVisible(),false);
  assert.equal(reviews.length,0);
  await page.getByRole("button",{name:"Review this excerpt",exact:true}).press("Enter");
  await source.getByText(/changed since.*preview/i).waitFor();
  assert.equal(reviews.length,1);
  assert.equal(reviews[0].body.excerpt,true);
  assert.equal(await page.locator("#retry-review").isVisible(),false);
  assert.equal(await draft.inputValue(),guide.input.draft);
});

test("an expired publisher permission can be renewed for the same edition without losing the reporter’s edits", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const {imports,reviews} = await installedPreview(page,n => n === 1
    ? {status:503,json:{code:"publisher_unavailable"}} : {json:publisherPreview({receipt:"renewal-"+n,
      reviewers:[{provider:siteReviewer.provider,model:"*"}]})},
    n => n === 1 ? {status:403,json:{code:"publisher_receipt_expired"}}
      : {json:{text:JSON.stringify(guide.reply),reviewer:siteReviewer}});
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const recovery = page.locator("#link-recovery");
  await recovery.waitFor();
  assert.equal(await recovery.getByRole("button",{name:"Paste article text"}).count(),0);
  const [help] = await Promise.all([page.waitForEvent("popup"),recovery.getByRole("link",{name:"Help with publisher editions"}).press("Enter")]);
  await help.getByRole("heading",{name:/Why can I read a publisher edition/}).waitFor();
  await help.close();
  await recovery.getByRole("button",{name:"Retry link",exact:true}).press("Enter");
  const source = page.getByRole("region",{name:"Publisher edition",exact:true});
  await source.waitFor();
  assert.equal(reviews.length,0);
  assert.equal(imports.length,2);
  const edited = guide.input.draft+"\n\nThe editor will check the final sentence.";
  await draft.fill(edited);
  await page.getByRole("button",{name:"Review my draft",exact:true}).press("Enter");
  await source.getByText(/permission has expired/i).waitFor();
  assert.equal(reviews.length,1);
  await source.getByRole("button",{name:"Refresh from publisher",exact:true}).press("Enter");
  const fresh = page.getByRole("region",{name:"Refreshed publisher edition",exact:true});
  await fresh.getByRole("button",{name:"Keep my draft",exact:true}).press("Enter");
  assert.equal(await draft.inputValue(),edited);
  assert.equal(reviews.length,1);
  await page.getByRole("button",{name:"Review my draft",exact:true}).press("Enter");
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(reviews[1].headers["x-slopcheck-article-source"],"renewal-3");
  assert.equal(reviews[1].body.draft,edited);
});

test("a publisher can allow reading without clearing the site reviewer; the reporter can start a separate draft", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const {reviews} = await installedPreview(page,() => ({json:publisherPreview({reviewers:[],notice:"For staff reading only."})}));
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const source = page.getByRole("region",{name:"Publisher edition",exact:true});
  await source.waitFor();
  assert.match(await source.innerText(),/preview only/);
  const review = page.getByRole("button",{name:"Review my draft",exact:true});
  assert.equal(await review.getAttribute("aria-disabled"),"true");
  await draft.fill("I rewrote the story after the meeting.");
  await review.focus();
  await page.keyboard.press("Enter");
  assert.equal(reviews.length,0);
  await source.getByRole("button",{name:"Start a different draft",exact:true}).press("Enter");
  await page.locator("#publisher-cancel").press("Enter");
  assert.equal(await draft.inputValue(),"I rewrote the story after the meeting.");
  await source.getByRole("button",{name:"Start a different draft",exact:true}).press("Enter");
  await page.locator("#publisher-clear").press("Enter");
  assert.equal(await source.isVisible(),false);
  assert.equal(await draft.inputValue(),"");
  await draft.fill(guide.input.draft);
  await review.press("Enter");
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(reviews.length,1);
  assert.equal(reviews[0].headers["x-slopcheck-article-source"],undefined);
  assert.equal(await page.locator("#compare-reviewed").isVisible(),true);
});

test("a known missing ending cannot be confirmed on an untouched public preview", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const {reviews} = await installedPreview(page,() => ({json:{url:publisherLink,text:"The bridge will close at six.",
    knownIncomplete:true,excerpt:true,warning:"This article continues on another page."}}));
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  await page.getByRole("button",{name:"Review this excerpt",exact:true}).waitFor();
  const confirm = page.locator("#import-complete");
  assert.equal(await confirm.isVisible(),false);
  await draft.press("ControlOrMeta+End");
  await draft.press("Enter");
  await draft.pressSequentially("The detour follows Dock Street.");
  await confirm.press("Enter");
  assert.equal(await page.getByRole("button",{name:"Review my draft",exact:true}).isVisible(),true);
  assert.equal(reviews.length,0);
});

test("a missing article link can be corrected or replaced with a whole draft", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  const posted = [];
  await page.route("**/api/import", route => route.fulfill({status:404,json:{code:"missing"}}));
  await page.route("**/api/review", route => {
    if (route.request().method() !== "POST") return route.continue();
    posted.push(route.request().postDataJSON());
    return route.fulfill({json:{text:JSON.stringify(guide.reply)}});
  });
  await page.goto(url+"/faq.html#link-preview-help");
  const answer = page.getByRole("region",{name:/Why did my article link/});
  assert.match(await answer.innerText(),/nine paragraphs.*two/s);
  assert.match(await answer.innerText(),/Previewing and retrying use no sponsored reviews/);
  await page.goto(url);
  const draft = page.getByRole("textbox",{name:"Your draft"});
  await draft.fill("https://news.example.org/old-address");
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  const feedback = page.getByRole("region",{name:"Check the article address"});
  await feedback.getByRole("button",{name:"Check link",exact:true}).press("Enter");
  await page.keyboard.insertText("https://news.example.org/new-address");
  assert.equal(await feedback.isVisible(),false);
  await page.getByRole("button",{name:"Preview article",exact:true}).press("Enter");
  await feedback.getByRole("button",{name:"Paste article text",exact:true}).press("Enter");
  assert.equal(await draft.inputValue(),"https://news.example.org/new-address");
  await page.keyboard.insertText(guide.input.draft);
  assert.equal(posted.length,0);
  await page.getByRole("button",{name:"Review my draft",exact:true}).press("Enter");
  await page.getByRole("heading",{name:"Your article review",exact:true}).waitFor();
  assert.equal(posted.length,1);
  assert.ok(!posted[0].excerpt);
  assert.equal(await page.locator(".quality-row").count(),5);
});

test("an unavailable browser check explains that the article was never sent", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage();
  let reviews = 0;
  await page.route("**/api/review", route => {
    if (route.request().method() === "POST") reviews++;
    return route.fulfill({json:{provider:"Example reviewer",siteKey:"test-site",maxCharacters:48000}});
  });
  await page.route("https://challenges.cloudflare.com/**", route => route.abort("failed"));
  await page.goto(url);
  const field = page.getByRole("textbox",{name:"Your draft"});
  await field.fill(guide.input.draft);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("heading",{name:"Your review couldn’t finish"}).waitFor();
  assert.match(await page.locator("#review-summary").innerText(),/browser check.*before your draft was sent/i);
  assert.equal(reviews,0);
  assert.equal(await field.inputValue(),guide.input.draft);
});

test("a reporter sees the story score and first change, owns the wording, and can compare a revision", async t => {
  const {browser,url}=await openSite(t);
  for (const viewport of [{width:1280,height:720},{width:390,height:844}]) {
    const page=await browser.newPage({viewport});
    const requests=[];
    await page.route("**/api/review",async route=>{
      if (route.request().method() !== "POST") return route.continue();
      requests.push(route.request().postDataJSON());
      const reply=structuredClone(libraryTrial.reply);
      if (requests.length===2) {
        const clarity=reply.profile.find(row=>row.id==="clarity");
        clarity.points=68;
        clarity.rating="Mixed";
        clarity.quote="The gate counted entries, including repeat visits.";
        const engagement=reply.profile.find(row=>row.id==="engagement");
        engagement.points=90;
        reply.structure=undefined;
      }
      return route.fulfill({json:{text:JSON.stringify(reply),reviewer:{provider:"local",model:"recorded",settings:{temperature:0}}}});
    });
    const draft=libraryTrial.input.draft;
    await page.goto(url);
    const field=page.getByRole("textbox",{name:"Your draft",exact:true});
    await field.fill(draft);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const desk=page.getByRole("region",{name:"Your editing plan"});
    await desk.getByText("Story quality · 78.8/100").waitFor();
    assert.equal(await desk.locator(".component-scores li").count(),5);
    const first=desk.locator(".draft-edits > li").first();
    assert.match(await desk.locator(".review-change").innerText(),/twice as many people/);
    assert.match(await first.innerText(),/12 entries in one hour/);
    await page.waitForFunction(()=>document.activeElement?.id==="review-heading" || document.querySelector(".editor-desk")?.getBoundingClientRect().top < innerHeight);
    const originalBox=await desk.locator(".review-change blockquote").boundingBox();
    assert.ok(originalBox.y>=-1 && originalBox.y+originalBox.height<=viewport.height,JSON.stringify({viewport,originalBox}));
    if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"editor-"+viewport.width+".png")});
    await first.getByRole("button",{name:"Keep",exact:true}).click();
    assert.equal(await field.inputValue(),draft);
    await first.getByRole("button",{name:"Use",exact:true}).click();
    assert.ok((await field.inputValue()).includes(libraryTrial.reply.plan[0].replacement));
    await page.getByRole("button",{name:"Undo this change"}).click();
    assert.equal(await field.inputValue(),draft);
    const move=desk.locator(".draft-edits > li").last();
    await move.getByRole("button",{name:"Use",exact:true}).click();
    const revisedParagraphs=(await field.inputValue()).split(/\n\s*\n/);
    assert.equal(revisedParagraphs[2],draft.split(/\n\s*\n/)[4]);
    const placement=page.getByRole("group",{name:"Paragraph in its new position"});
    assert.ok(await placement.isVisible(),"the new paragraph order is visible before another review");
    assert.match(await placement.innerText(),/from paragraph 5 to paragraph 3/);
    assert.match(await placement.innerText(),/End of paragraph 2/);
    assert.match(await placement.innerText(),/Start of paragraph 4/);
    const neighbors=await placement.locator("q").allTextContents();
    assert.equal(neighbors[0],"What it knows about the first Thursday depends on which side of the front door you were standing.");
    assert.equal(neighbors[1],"The man at the scanner had come straight from work.");
    assert.ok(revisedParagraphs[1].endsWith(neighbors[0].replace(/^…/u,"")));
    assert.ok(revisedParagraphs[3].startsWith(neighbors[1].replace(/…$/u,"")));
    assert.equal(await placement.locator("blockquote").textContent(),revisedParagraphs[2]);
    assert.equal(requests.length,1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.STORY_REVIEW_TEST_SCREENSHOTS) await placement.screenshot({
      path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"move-preview-"+viewport.width+".png")
    });
    await page.getByRole("button",{name:"Undo this change"}).click();
    assert.equal(await field.inputValue(),draft);
    await first.getByRole("button",{name:"Adapt",exact:true}).click();
    await first.getByLabel("Your version").fill("The gate counted entries, including repeat visits.");
    await first.getByRole("button",{name:"Use my version"}).click();
    assert.equal(requests.length,1);
    await page.getByRole("button",{name:"Review this revision"}).click();
    await desk.getByText("Previous draft 78.8/100").waitFor();
    assert.match(await desk.innerText(),/82\/100/);
    assert.match(await desk.locator(".component-scores").innerText(),/Clarity 68\/100\s*was 48/);
    assert.match(await desk.locator(".component-scores").innerText(),/Engaging writing 90\/100\s*was 94/);
    const comparison=desk.getByRole("region",{name:"Your revision comparison"});
    assert.deepEqual(await comparison.locator(".revision-pair blockquote").allTextContents(),[
      libraryTrial.reply.plan[0].quote,"The gate counted entries, including repeat visits."]);
    assert.match(await comparison.innerText(),/Clarity rose\. Engaging writing fell/);
    assert.equal(await desk.locator(".component-scores").getByText("unchanged",{exact:true}).count(),3);
    if(process.env.STORY_REVIEW_TEST_SCREENSHOTS) await comparison.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"revision-tradeoffs-"+viewport.width+".png")});
    assert.equal(requests.length,2);
    await page.close();
  }
});

test("the full library revision shows the actual repair with flat scores and requires the reporter to confirm its source",async t=>{
  const {browser,url}=await openSite(t);
  const {draft,source}=libraryTrial.input, edit=libraryTrial.reply.plan[0];
  const newClaim=edit.replacement.split(". ")[0]+".", record=source.text.split("\n\n")[0];
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]) {
    const page=await browser.newPage({viewport}), requests=[];
    await page.route("**/api/review",async route=>{
      if(route.request().method()!=="POST") return route.continue();
      const submitted=route.request().postDataJSON();requests.push(submitted);
      const reply=structuredClone(libraryTrial.reply);
      if(submitted.draft!==draft) {
        const clarity=reply.profile.find(row=>row.id==="clarity");
        Object.assign(clarity,{quote:edit.replacement,reason:"The new lead reports entries, the length of each counting period and repeat visits.",
          nextStep:"Keep the unit of the count beside both totals."});
        reply.plan=[];reply.structure=undefined;
        reply.facts=[{kind:"supported",paragraph:2,quote:newClaim,evidence:{paragraph:1,quote:record},reason:"The gate counts each return."}];
      }
      return route.fulfill({json:{reviewer:{provider:"fixture",model:"same",settings:{}},text:JSON.stringify(reply)}});
    });
    await page.goto(url);
    const field=page.getByRole("textbox",{name:"Your draft",exact:true});
    await field.fill(draft);
    await page.getByLabel("Name of the record").fill(source.name);
    await page.getByLabel("Passage from the record").fill(source.text);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const first=page.locator(".draft-edits > li").filter({has:page.getByText(edit.direction,{exact:true})});
    await first.getByRole("button",{name:"Use",exact:true}).click();
    const revised=draft.replace(edit.quote,edit.replacement);
    assert.equal(await field.inputValue(),revised);
    await page.getByRole("button",{name:"Review this revision"}).click();
    const change=page.getByRole("region",{name:"Your revision comparison"});
    await change.getByText(/All five scores stayed the same/).waitFor();
    assert.deepEqual(await change.locator(".revision-pair blockquote").allTextContents(),[edit.quote,edit.replacement]);
    assert.deepEqual(requests.map(i=>i.draft),[draft,revised]);assert.deepEqual(requests.map(i=>i.source),[source,source]);
    assert.equal(await page.locator(".component-scores small").allTextContents().then(values=>values.filter(x=>x==="unchanged").length),5);
    assert.equal(await change.locator(".source-citation").textContent(),record);
    assert.doesNotMatch(await change.innerText(),/You confirmed support/);
    await change.getByRole("button",{name:"Review this source match"}).click();
    await page.getByRole("button",{name:"This source applies",exact:true}).filter({visible:true}).click();
    await change.getByText("You confirmed support for this claim").waitFor();
    assert.equal(await change.locator(".revision-citation blockquote").first().textContent(),newClaim);
    await change.getByRole("button",{name:"Keep this wording"}).click();
    assert.equal(await field.inputValue(),revised);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
      await change.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"revision-passage-"+viewport.width+".png")});
      await page.locator(".draft-score-summary").evaluate(node=>node.scrollIntoView({block:"start"}));
      await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"revision-screen-"+viewport.width+".png")});
    }
    await change.getByRole("button",{name:"Restore earlier wording"}).click();
    assert.equal(await field.inputValue(),draft);assert.equal(await change.count(),0);assert.equal(requests.length,2);
    await page.close();
  }
});

test("revision retry preserves the text pair, while changed reporting withholds score changes and protects newer typing",async t=>{
  const {browser,url}=await openSite(t);const page=await browser.newPage();
  const {draft,source}=libraryTrial.input, edit=libraryTrial.reply.plan[0];
  const laterRecord={...source,text:source.text+"\n\nAn editor checked a new page of the log."},requests=[];
  await page.route("**/api/review",async route=>{
    if(route.request().method()!=="POST") return route.continue();
    requests.push(route.request().postDataJSON());
    if(requests.length===2) return route.fulfill({status:503,body:"Unavailable"});
    const reply=structuredClone(libraryTrial.reply);
    if(requests.length>1) {
      reply.profile.find(row=>row.id==="clarity").quote=edit.replacement;reply.plan=[];reply.facts=[];
    }
    return route.fulfill({json:{reviewer:{provider:"test",model:"same"},text:JSON.stringify(reply)}});
  });
  await page.goto(url);
  const field=page.getByRole("textbox",{name:"Your draft",exact:true});
  await field.fill(draft);await page.getByLabel("Name of the record").fill(source.name);
  await page.getByLabel("Passage from the record").fill(source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.locator(".draft-edits > li").filter({has:page.getByText(edit.direction,{exact:true})}).getByRole("button",{name:"Use",exact:true}).click();
  await page.getByRole("button",{name:"Review this revision"}).click();
  const change=page.getByRole("region",{name:"Your revision comparison"});
  await change.getByText(/revised review did not finish/).waitFor();
  assert.equal(await field.inputValue(),draft.replace(edit.quote,edit.replacement));
  await page.getByLabel("Passage from the record").fill(laterRecord.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await change.getByText(/cannot be compared.*reporting record/).waitFor();
  assert.deepEqual(requests.map(r=>r.source),[source,source,laterRecord]);
  assert.equal(await page.locator(".component-scores small").count(),0);
  assert.match(await change.innerText(),/no source match/);
  assert.doesNotMatch(await change.innerText(),/confirmed support|scores stayed the same/i);
  if(process.env.STORY_REVIEW_TEST_SCREENSHOTS) await change.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"revision-changed-source.png")});
  const revised=await field.inputValue();
  await field.fill(revised+"\n\nA new closing sentence.");
  assert.equal(await change.count(),0);assert.ok((await field.inputValue()).endsWith("A new closing sentence."));
  await page.close();
});

test("a funding pause before a revision preserves both wordings without sending a second article",async t=>{
  const {browser,url}=await openSite(t), page=await browser.newPage();
  const {draft}=libraryTrial.input, edit=libraryTrial.reply.plan[0];
  let attempts=0,paused=false;
  await page.route("**/api/review",route=>{
    if(route.request().method()==="POST") {
      attempts++;
      return route.fulfill({json:{text:JSON.stringify(libraryTrial.reply),reviewer:{provider:"fixture",model:"same"}}});
    }
    return route.fulfill({json:{installation:"public",provider:"fixture",siteKey:null,maxCharacters:48000,
      fundingPausedUntil:paused?new Date(Date.now()+300000).toISOString():null,
      allowance:{limit:100,remaining:72,resetsAt:new Date(Date.now()+3600000).toISOString()}}});
  });
  await page.goto(url);
  const field=page.getByRole("textbox",{name:"Your draft",exact:true});
  await field.fill(draft);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.locator(".draft-edits > li").filter({has:page.getByText(edit.direction,{exact:true})}).getByRole("button",{name:"Use",exact:true}).click();
  paused=true;
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await page.locator("#review-availability").getByText("Sponsored reviews are paused.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Review this revision"}).click();
  const change=page.getByRole("region",{name:"Your revision comparison"});
  await change.getByText(/revised review did not finish/).waitFor({timeout:4000});
  assert.equal(attempts,1);
  assert.deepEqual(await change.locator(".revision-pair blockquote").allTextContents(),[edit.quote,edit.replacement]);
  assert.equal(await page.getByRole("button",{name:"Try review again"}).isVisible(),false);
  await change.getByRole("button",{name:"Restore earlier wording"}).click();
  assert.equal(await field.inputValue(),draft);
  await page.close();
});

test("a reporter retries a paragraph move, compares the available dimensions and restores the original order",async t=>{
  const {browser,url}=await openSite(t),page=await browser.newPage();
  const {draft,source}=libraryTrial.input,requests=[];
  await page.route("**/api/review",async route=>{
    if(route.request().method()!=="POST") return route.continue();
    const input=route.request().postDataJSON();requests.push(input);
    if(requests.length===2) return route.fulfill({status:503,body:"Temporarily unavailable"});
    const reply=structuredClone(libraryTrial.reply);
    if(requests.length===3) {
      const lines=input.draft.split(/\n\s*\n/u);
      for(const row of reply.profile) row.paragraph=lines.findIndex(line=>line.includes(row.quote))+1;
      delete reply.profile.find(row=>row.id==="engagement").points;
      reply.facts=[];reply.plan=[];reply.structure=undefined;
    }
    return route.fulfill({json:{text:JSON.stringify(reply),reviewer:{provider:"fixture",model:"same"}}});
  });
  await page.goto(url);
  const input=page.getByRole("textbox",{name:"Your draft",exact:true});
  await input.fill(draft);await page.getByLabel("Name of the record").fill(source.name);
  await page.getByLabel("Passage from the record").fill(source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.locator(".draft-edits > li").filter({hasText:"Move before paragraph"}).getByRole("button",{name:"Use",exact:true}).click();
  const moved=await input.inputValue();
  await page.getByRole("button",{name:"Review this revision"}).click();
  const change=page.getByRole("region",{name:"Your revision comparison"});
  await change.getByText(/revised review did not finish/).waitFor();
  assert.match(await change.innerText(),/Start of paragraph 4/);
  await page.getByRole("button",{name:"Try review again"}).click();
  await change.getByText(/4 of five dimensions have point scores/).waitFor();
  assert.match(await change.innerText(),/moved from paragraph 5 to paragraph 3/);
  assert.match(await change.innerText(),/End of paragraph 2/);
  assert.match(await change.innerText(),/no source match for the moved passage/);
  assert.equal(await change.locator("blockquote").first().textContent(),draft.split(/\n\s*\n/u)[4]);
  assert.equal(await page.locator(".component-scores li").filter({hasText:"Engaging writing"}).locator("small").textContent(),"no paired point score");
  assert.equal(await page.locator(".story-average").count(),0);
  await change.getByRole("button",{name:"Keep this order"}).click();
  assert.equal(await input.inputValue(),moved);
  await change.getByRole("button",{name:"Restore earlier order"}).click();
  assert.equal(await input.inputValue(),draft);assert.deepEqual(requests.map(item=>item.draft),[draft,moved,moved]);
  await page.close();
});

test("the optional drafting check runs inside its own page and leaves the writing editor alone", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"slopcheck-origin-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const counts=[{human:90,model:10},{human:80,model:20},{human:50,model:50},{human:20,model:80},{human:10,model:90}];
  const config={method:"draft-origin/1",id:"fixture",description:"Invented reference counts for a browser test.",source:"Test fixture",
    language:"English",genre:"Report",linear:{center:Array(8).fill(0),weights:Array(8).fill(0),cuts:[-4,-3,-2,-1]},calibration:counts,test:counts};
  const path=join(dir,"reference.json");
  await writeFile(path,JSON.stringify(config));
  const {browser,url}=await openSite(t,{STORY_REVIEW_INVOLVEMENT_PROFILE:path});
  const page=await browser.newPage();
  const article="The reporter waited at the door until it opened. ".repeat(21);
  let referenceRequests=0;
  const posts=[];
  page.on("request",r=>{
    if (r.url().endsWith("involvement-profile.json")) referenceRequests++;
    if (r.method()==="POST") posts.push(r.url());
  });
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(article);
  await page.getByRole("button",{name:"Review my draft",exact:true}).waitFor();
  assert.equal(referenceRequests,0);
  await page.getByText("Check possible AI drafting separately",{exact:true}).click();
  await page.getByRole("link",{name:"optional AI-drafting estimate"}).click();
  await page.getByText(/Reference set · Invented/).waitFor();
  assert.equal(await page.getByLabel("Draft to compare").inputValue(),"");
  await page.getByLabel("Draft to compare").fill(article);
  await page.getByLabel("Which description fits the draft?").selectOption("match");
  await page.getByRole("button",{name:"Estimate drafting origin"}).click();
  assert.match(await page.locator("#origin-result").innerText(),/90\/100/);
  await page.getByLabel("Which description fits the draft?").selectOption("mixed");
  assert.equal(await page.locator("#origin-result").isVisible(),false);
  await page.getByRole("button",{name:"Estimate drafting origin"}).click();
  assert.match(await page.locator("#origin-result").innerText(),/cannot measure mixed drafting/);
  assert.deepEqual(posts,[]);
  await page.route("**/involvement-profile.json",r=>r.fulfill({contentType:"application/json",body:"null"}));
  await page.reload();
  await page.getByText(/This installation has no validated reference set/).waitFor();
  assert.equal(await page.locator("#origin-form").isVisible(),false);
});
test("a reporter can volunteer an editorial correction without including private reporting or contacting a service", async t => {
  const {browser,url}=await openSite(t);
  const context=await browser.newContext({permissions:["clipboard-read","clipboard-write"]});
  const page=await context.newPage();
  await page.route("**/api/review",r=>r.request().method()==="POST" ?
    r.fulfill({json:{text:JSON.stringify(libraryTrial.reply)}}) : r.fulfill({json:{installation:"public",siteKey:null,provider:"Test",maxCharacters:48000}}));
  await page.goto(url);
  await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
  await page.getByLabel("Name of the record").fill("Private desk notebook");
  await page.getByLabel("Passage from the record").fill(libraryTrial.input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const panel=page.locator("#editor-feedback");
  await panel.locator("summary").click({timeout:2500});
  const requests=[];page.on("request",r=>requests.push(r.url()));
  const preview=panel.getByLabel("Feedback to copy");
  assert.equal(await preview.inputValue(),"");
  assert.equal(await panel.getByRole("button",{name:"Copy feedback",exact:true}).isEnabled(),false);
  await panel.getByLabel("How did the advice work?").selectOption("miss");
  await panel.getByLabel("What should the reviewer do here?").fill("Ask what the gate counted before calling the entries people.");
  await panel.getByLabel("Example you can share (optional)").fill("A gate counted a returning visitor twice.");
  const report=await preview.inputValue();
  assert.match(report,/missed/i);assert.match(report,/returning visitor twice/);
  assert.doesNotMatch(report,/Private desk notebook|brass key|The extra.*hours/i);
  assert.ok(!report.includes(libraryTrial.input.source.text));
  const link=await panel.getByRole("link",{name:/public issue/}).getAttribute("href");
  assert.ok(link.endsWith("?template=editorial-feedback.md"));
  await panel.getByRole("button",{name:"Copy feedback",exact:true}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),report);
  assert.deepEqual(requests,[]);
  await page.reload();
  assert.equal(await page.locator("#editor-feedback").count(),0);
});
test("self-hosted feedback uses the operator's destination and defaults to private handoff", async t => {
  for(const feedbackUrl of ["","https://feedback.example.org/editor"]) {
    const {browser,url}=await openSite(t,{STORY_REVIEW_FEEDBACK_URL:feedbackUrl});
    const page=await browser.newPage();
    await page.route("**/api/review",route=>route.request().method()==="POST" ?
      route.fulfill({json:{text:JSON.stringify(libraryTrial.reply)}}) : route.continue());
    await page.goto(url);
    await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(libraryTrial.input.draft);
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const panel=page.locator("#editor-feedback");await panel.locator("summary").click();
    assert.equal(await panel.getByRole("link").count(),feedbackUrl?1:0);
    if(feedbackUrl) assert.equal(await panel.getByRole("link").getAttribute("href"),feedbackUrl);
    await page.close();
  }
});
test("a reporter can read a source table in a sidebar and see what to do when its rows are missing", async t => {
  const {browser,url} = await openSite(t);
  const {sidebarPage,sidebarIntro} = await import("../interactive-feature.mjs");
  const {extractArticle} = await import("../../article-input/extract.mjs");
  for (const width of [1152,390]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    let reviews = 0;
    await page.route("**/api/import",route=>{
      const address = route.request().postDataJSON().url;
      const placement = new URL(address).pathname.slice(1);
      return route.fulfill({json:extractArticle(sidebarPage(placement,placement!=="empty"),address)});
    });
    await page.route("**/api/review",route=>{
      if (route.request().method()==="POST") reviews++;
      return route.continue();
    });
    await page.goto(url);
    const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
    const inventory = page.locator("#import-material");
    for (const placement of ["aside","empty","absent"]) {
      await draft.fill("https://news.example.org/"+placement);
      await page.getByRole("button",{name:"Preview article",exact:true}).click();
      await page.waitForFunction(words=>document.querySelector("#content").value.includes(words),sidebarIntro);
      const text = await inventory.innerText();
      if (placement === "aside") {
        assert.match(text,/Saturday \(columns 1–2\) \| Sunday \(column 3\)/);
        assert.match(await draft.inputValue(),/7 a\.m\. \| 8 a\.m\. \| 9 a\.m\./);
      } else {
        assert.match(text,/could not read.*rows/i);
        assert.match(text,/headings/i);
        assert.match(text,/Reporting source/);
        assert.doesNotMatch(text,/8 a\.m\.|45 credits/);
      }
      assert.equal(reviews,0);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await inventory.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"sidebar-"+placement+"-"+width+".png")});
    }
    await page.close();
  }
});

test("a reporter can read the middle departure under the right day when a timetable has a merged header", async t => {
  const {browser,url} = await openSite(t);
  const {timetablePage} = await import("../interactive-feature.mjs");
  const {extractArticle} = await import("../../article-input/extract.mjs");
  const editions = [
    ['<th colspan="2">Saturday</th><th>Sunday</th>',"Saturday (columns 1–2) | Sunday (column 3)"],
    ['<th>Saturday</th><th colspan="2">Sunday</th>',"Saturday (column 1) | Sunday (columns 2–3)"]
  ];
  for (const width of [1152,390]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    let requests = 0;
    await page.route("**/api/import",route=>{
      const submitted = route.request().postDataJSON().url;
      const article = extractArticle(timetablePage(editions[requests++][0]),submitted);
      return route.fulfill({json:article});
    });
    await page.goto(url);
    const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
    for (const [index,[,heading]] of editions.entries()) {
      await draft.fill("https://news.example.org/timetable/"+index);
      await page.getByRole("button",{name:"Preview article",exact:true}).click();
      const inventory = page.locator("#import-material");
      await inventory.getByText(heading,{exact:false}).waitFor();
      for (const text of [await draft.inputValue(),await inventory.innerText()]) {
        assert.ok(text.includes(heading),text);
        assert.match(text,/7 a\.m\. \| 8 a\.m\. \| 9 a\.m\./);
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await inventory.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"timetable-"+index+"-"+width+".png")});
    }
    assert.equal(requests,2);
    await page.close();
  }
});

test("the reporter sees which words came through from an embedded post and can check the original", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const {browser,url} = await openSite(t,{},phone ? webkit : chromium);
  const {postCredit,postFrame,postWording,quotedPost,socialPostPage} = await import("../interactive-feature.mjs");
  const {extractArticle} = await import("../../article-input/extract.mjs");
  const examples = [quotedPost(postWording),quotedPost(""),postFrame];
  const page = await browser.newPage(phone ? devices["iPhone 13"] : {viewport:{width:1152,height:820}});
  const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
  let imports = 0;
  await page.route("**/api/import",route=>{
    const preview = extractArticle(socialPostPage(examples[imports++]),route.request().postDataJSON().url);
    return route.fulfill({json:preview});
  });
  for (const [index,example] of examples.entries()) {
    await page.goto(url);
    await draft.fill("https://news.example.org/river/"+index);
    await page.getByRole("button",{name:"Preview article",exact:true}).click();
    const entry = page.locator("#import-material li").filter({hasText:"Embedded post"});
    await entry.getByText(/Open the original post/).waitFor();
    const words = await entry.innerText();
    assert.match(words,/wording, attribution and any attached media/);
    if (index < 2) assert.ok(words.includes(postCredit));
    if (index === 0) {
      assert.ok(words.includes(postWording));
      assert.ok((await draft.inputValue()).includes(postWording));
    } else {
      assert.match(words,/No post text/);
      assert.ok(!words.includes(postWording));
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await entry.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,
      "post-"+(phone?"phone":"desktop")+"-"+index+".png")});
  }
  assert.equal(imports,examples.length);
  await page.close();
});

test("a reader's ballot invitation stays visible from a link preview to the passage on desktop and phone", async t => {
  const {browser,url} = await openSite(t);
  const {boardVote,choiceNote,ferryInvitation,ferryPage} = await import("../interactive-feature.mjs");
  const {extractArticle} = await import("../../article-input/extract.mjs");
  const address = "https://news.example.org/ferry";
  const preview = extractArticle(ferryPage,address);
  for (const width of [1152,390]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    let reviews = 0;
    await page.route("**/api/import",route=>route.fulfill({json:preview}));
    await page.route("**/api/review",route=>{
      if (route.request().method() !== "POST") return route.continue();
      const article = route.request().postDataJSON();
      assert.equal(article.source.name,choiceNote.name);
      assert.equal(article.coverage,undefined);
      reviews++;
      const paragraph = article.draft.split(/\n+/).findIndex(line=>line.includes(boardVote))+1;
      const profile = axes.map(({id})=>({id,rating:"Strong",paragraph,quote:boardVote,reason:"The sentence dates the meeting."}));
      return route.fulfill({json:{text:JSON.stringify({genre:"Report",profile,findings:[],facts:[]})}});
    });
    await page.goto(url);
    const draft = page.getByRole("textbox",{name:"Your draft",exact:true});
    await draft.fill(address);
    await page.getByRole("button",{name:"Preview article",exact:true}).click();
    await page.getByText("Article preview ready.",{exact:true}).waitFor();
    const panel = page.locator("#import-material");
    assert.match(await panel.innerText(),/ballot choices/i);
    assert.match(await panel.innerText(),/tally|vote totals/i);
    assert.equal(reviews,0);
    await page.getByLabel("Name of the record").fill(choiceNote.name);
    await page.getByLabel("Passage from the record").fill(choiceNote.text);
    assert.match(await panel.innerText(),/Reporter’s ballot observation/);
    if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await panel.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"poll-preview-"+width+".png")});
    await page.getByRole("button",{name:"Review my draft",exact:true}).click();
    const passages = page.locator("#article-passages");
    await passages.locator(".writing-note").waitFor();
    assert.match(await passages.innerText(),new RegExp(ferryInvitation,"i"));
    assert.match(await passages.innerText(),/ballot choices/i);
    assert.match(await passages.innerText(),/tally|vote totals/i);
    assert.equal(reviews,1);
    assert.equal(await page.locator(".component-scores button").count(),5);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await passages.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"poll-finding-"+width+".png")});
    await draft.fill(boardVote);
    await draft.press("Tab");
    assert.equal(await panel.innerText(),"");
    await page.close();
  }
});

test("a bookmark returns to its installation and carries a poll from preview to a copied finding", async t => {
  const {browser,url} = await openSite(t);
  const {pollStory,pollReport,pollClaim} = await import("../interactive-feature.mjs");
  const {extractArticle} = await import("../../article-input/extract.mjs");
  const {sponsoredReview} = await import("../../hosting/sponsored-review.mjs");
  const publisher="https://news.example.org/last-bus", install="https://desk.example.org/editor/openai/";
  const context=await browser.newContext({permissions:["clipboard-read","clipboard-write"]});
  const preview=extractArticle(pollStory,publisher);
  let reviews=0,imports=0;
  await context.route(install+"**",async route=>{
    const dest=new URL(route.request().url());
    const path=dest.pathname.slice(new URL(install).pathname.length);
    if (path==="api/import") {
      imports++; assert.equal(route.request().postDataJSON().url,publisher);
      return route.fulfill({json:preview});
    }
    if (path==="api/review" && route.request().method()==="POST") {
      reviews++;
      const input=route.request().postDataJSON();
      assert.equal(input.source.name,pollReport.name);
      const response=await sponsoredReview(new Request("https://desk.example/api/review",{method:"POST",
        headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}),{reserve:async()=>true,generate:async job=>{
        const data=JSON.parse(job.userPrompt);
        assert.doesNotMatch(data.publishedPage.components[0].text,/30 of 50/);
        assert.equal(data.source.paragraphs[0].text,pollReport.text);
        return JSON.stringify({genre:"Report",profile:axes.map(({id})=>({id,rating:"Strong",paragraph:3,
          quote:pollClaim,reason:"The passage names the winning service."})),findings:[],facts:[{kind:"supported",
          paragraph:3,quote:pollClaim,reason:"The recorded count supports the proportion.",
          evidence:{paragraph:1,quote:"30 of 50 votes (60 percent)"}}]});
      }});
      return route.fulfill({status:response.status,json:await response.json()});
    }
    const upstream=await fetch(new URL(path+dest.search,url+"/"));
    return route.fulfill({status:upstream.status,contentType:upstream.headers.get("content-type")||"text/plain",body:Buffer.from(await upstream.arrayBuffer())});
  });
  await context.route(publisher,route=>route.fulfill({contentType:"text/html",body:pollStory}));
  const original=await context.newPage();
  await original.goto(install+"?from=compare");
  const saved=await original.locator(".bookmarklet").getAttribute("href");
  assert.ok(saved.startsWith("javascript:"));
  const page=await context.newPage();
  await page.goto(publisher);
  await page.evaluate(href=>{const link=document.createElement("a");link.textContent="My saved bookmark";link.href=href;document.body.append(link);},saved);
  const opened=page.waitForEvent("popup");
  await page.getByRole("link",{name:"My saved bookmark"}).click();
  const editor=await opened;
  const draft=editor.getByRole("textbox",{name:"Your draft",exact:true});
  await editor.waitForFunction(expected=>document.querySelector("#content")?.value===expected,publisher);
  assert.equal(editor.url(),install);
  assert.equal(imports,0); assert.equal(reviews,0);
  await editor.getByRole("button",{name:"Preview article",exact:true}).click();
  const inventory = editor.locator("#import-material");
  await inventory.getByText(/Which service would you use/).first().waitFor();
  assert.match(await inventory.innerText(),/Near paragraph 3/);
  assert.equal(imports,1); assert.equal(reviews,0);
  await editor.getByLabel("Passage from the record").fill(pollReport.text);
  await editor.getByLabel("Name of the record").fill(pollReport.name);
  assert.match(await inventory.innerText(),/Separate reporting record: April 13 results sheet/);
  await editor.getByRole("button",{name:"Review my draft",exact:true}).click();
  const desk=editor.getByRole("region",{name:"Your editing plan"});
  await desk.locator(".page-material").waitFor();
  assert.equal(reviews,1);
  const finding=desk.locator(".review-check .finding-note").first();
  await finding.locator("summary").click();
  await finding.getByLabel("Your comment (optional)").fill("Check the closing count with the desk.");
  await finding.getByRole("button",{name:"Copy note",exact:true}).click();
  const copied=await editor.evaluate(()=>navigator.clipboard.readText());
  assert.match(copied,/Voting and live results/);assert.match(copied,/closing count with the desk/);
  await draft.fill("A different article with its own reporting.");
  assert.equal(await inventory.innerText(),"");
  await context.close();
});

test("a reporter can revise the library lead within its authorized publisher edition", async t => {
  const {browser,url} = await openSite(t);
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const {draft,source} = libraryTrial.input;
  const edit = libraryTrial.reply.plan[0];
  const initial = {...publisherPreview(),title:"Thursday after six",text:draft};
  const {reviews} = await installedPreview(page,()=>({json:initial}),number=>{
    const reply=structuredClone(libraryTrial.reply);
    // The actual preview includes the headline as its own paragraph.
    for (const row of [...reply.profile,...reply.findings,...reply.facts,...reply.plan]) {
      if (Number.isInteger(row.paragraph)) row.paragraph++;
    }
    delete reply.structure;
    if (number > 1) {
      Object.assign(reply.profile.find(row=>row.id==="clarity"),{quote:edit.replacement,paragraph:3});
      reply.plan=[];
      reply.facts=[];
    }
    return {json:{reviewer:siteReviewer,text:JSON.stringify(reply)}};
  });
  await page.goto(url);
  const field=page.getByRole("textbox",{name:"Your draft",exact:true});
  await field.fill(publisherLink);
  await page.getByRole("button",{name:"Preview article",exact:true}).click();
  await page.getByRole("region",{name:"Publisher edition",exact:true}).waitFor();
  assert.equal(await field.inputValue(),initial.title+"\n\n"+draft);
  await page.getByLabel("Name of the record").fill(source.name);
  await page.getByLabel("Passage from the record").fill(source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  const initialEdit=page.locator(".draft-edits > li").filter({has:page.getByText(edit.direction,{exact:true})});
  await initialEdit.getByRole("button",{name:"Use",exact:true}).click();
  await page.getByRole("button",{name:"Review this revision"}).click();
  const comparison=page.getByRole("region",{name:"Your revision comparison"});
  await comparison.getByText(/All five scores stayed the same/u).waitFor();
  assert.deepEqual(await comparison.locator(".revision-pair blockquote").allTextContents(),[edit.quote,edit.replacement]);
  assert.deepEqual(reviews.map(row=>row.headers["x-slopcheck-article-source"]),[initial.publisher.receipt,initial.publisher.receipt]);
  assert.equal(reviews[1].body.draft,reviews[0].body.draft.replace(edit.quote,edit.replacement));
  assert.equal(await page.locator("#compare-reviewed").isVisible(),false);
  assert.equal(await page.locator("#private-review").isVisible(),false);
  assert.equal(await page.locator(".quality-row").count(),5);
  await page.close();
});
