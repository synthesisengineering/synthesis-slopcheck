import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { libraryTrial } from "../../library-reading.mjs";
import { readArticle } from "../../article-review.mjs";
import { serializeReview } from "../../review-contract.mjs";

const origin = "https://editor.example.test/desk/openai/";
const sourceLink = "https://news.example.test/library/evening-hours";
const revision = "1069f71e-cf5c-4f36-9522-43b739f1758e";
const grantId = "245c5045-e0ad-4002-82e9-cbdb949ed8e0";
const input = libraryTrial.input;
const text = JSON.stringify(libraryTrial.reply);
const reviewer = {provider:"fixture",model:"editor",settings:{}};
const reading = await readArticle(input, async () => text);
const review = await serializeReview({...input,draftId:"library"},reading,reviewer);
const fixture = {id:revision,story:{source:"desk",parent:"features",id:"library",version:"2"},
  savedAt:"2026-04-14T10:00:00Z",expiresAt:"2026-04-28T10:00:00Z"};
const row = review.profile.find(item => item.id === "clarity");

async function exercise(t, options = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({viewport:{width:390,height:844}, permissions:["clipboard-read","clipboard-write"]});
  let saved = false;
  let grants = [];
  let available = true;
  const mutations = [];
  const posts = [];
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.href.startsWith(origin)) return route.abort();
    const path = url.pathname.slice(new URL(origin).pathname.length);
    if (path === "api/review") {
      if (request.method() === "POST") {
        posts.push(request.postDataJSON());
        return route.fulfill({json:{text,reviewer,...(options.off ? {} : {saveReceipt:"signed-test-receipt"})}});
      }
      return route.fulfill({json:{installation:options.off ? "public" : "self-hosted",
        provider:"Test reader",maxCharacters:48000,siteKey:null,...(options.off ? {} : {history:{enabled:true,retentionDays:14,allowFullSource:options.full===true}})}});
    }
    if (path.startsWith("api/saved-reviews")) {
      const tail = path.slice("api/saved-reviews".length);
      if (request.method() !== "GET") mutations.push({tail,method:request.method(),body:request.postData() ? request.postDataJSON() : null});
      if (tail === "" && request.method() === "POST") {
        saved = true;
        return route.fulfill({status:201,json:fixture});
      }
      if (tail === "" && request.method() === "GET") return route.fulfill({json:{items:saved ? [fixture] : [],nextCursor:null}});
      if (!saved || !available) return route.fulfill({status:404,json:{error:"unavailable"}});
      if (tail.endsWith("/grants") && request.method() === "POST") {
        const grant = {...request.postDataJSON(),id:grantId};
        grants = [grant];
        return route.fulfill({status:201,json:grant});
      }
      if (tail.endsWith("/grants/"+grantId) && request.method() === "DELETE") {
        grants = [];
        return route.fulfill({status:204});
      }
      if (tail === "/"+revision && request.method() === "DELETE") {saved=false;return route.fulfill({status:204});}
      if (tail === "/"+revision && url.searchParams.has("axis")) {
        if (!grants.some(grant => grant.axis === url.searchParams.get("axis"))) return route.fulfill({status:404});
        const finding = review.profile.find(item => item.id === url.searchParams.get("axis"));
        return route.fulfill({json:{role:"recipient",...fixture,finding}});
      }
      if (tail === "/"+revision) return route.fulfill({json:{role:"owner",...fixture,input,review,grants}});
      return route.fulfill({status:404});
    }
    const asset = path || "index.html";
    if (asset !== basename(asset) || !/\.(html|m?js|css|json)$/.test(asset)) return route.fulfill({status:404});
    try {
      const body = await readFile(new URL("../../"+asset,import.meta.url));
      const contentType = asset.endsWith(".html") ? "text/html" : asset.endsWith(".css") ? "text/css"
        : asset.endsWith(".json") ? "application/json" : "text/javascript";
      return route.fulfill({contentType, body});
    } catch { return route.fulfill({status:404}); }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  return {page,posts,mutations,deny(){available=false;},context};
}

async function readLibrary(page) {
  await page.goto(origin);
  await page.getByRole("textbox",{name:"Your draft",exact:true}).fill(input.draft);
  await page.getByLabel("Name of the record").fill(input.source.name);
  await page.getByLabel("Passage from the record").fill(input.source.text);
  await page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await page.getByRole("region",{name:"Your editing plan"}).waitFor();
}

test("a writer saves one reviewed revision, shares one rated passage, then revokes and deletes it", async t => {
  const {page,posts,mutations,context} = await exercise(t);
  await readLibrary(page);
  assert.equal(mutations.length,0);
  await page.getByRole("button",{name:"Save a private review"}).click();
  assert.match(await page.locator("#private-review").innerText(),/14 days/);
  await page.getByLabel("Newsroom story link").fill(sourceLink);
  await page.getByRole("button",{name:"Save this reviewed revision"}).click();
  await page.getByRole("link",{name:"Open saved review"}).click();
  assert.equal(mutations.length,1);
  assert.equal(mutations[0].body.input.draft,input.draft);
  assert.equal(mutations[0].body.receipt,"signed-test-receipt");
  assert.equal(mutations[0].body.text,text);
  assert.deepEqual(mutations[0].body.story,{url:sourceLink});
  assert.deepEqual(mutations[0].body.sourceRetention,{mode:"none"});
  const editor = page.getByRole("region",{name:"Saved findings"});
  await editor.getByRole("link",{name:/Clarity/}).waitFor();
  const decisions = page.getByRole("region",{name:"Editing and reporting decisions"});
  assert.ok((await decisions.innerText()).includes(review.editing.suggestions[0].direction));
  assert.ok((await decisions.innerText()).includes(review.factCheck.claims[0].quote));
  await page.getByLabel("Choose a finding").selectOption("clarity");
  await page.getByLabel("Colleague’s work email").fill("reporter@example.org");
  await page.getByRole("button",{name:"Give access to this finding"}).click();
  await page.getByRole("button",{name:"Copy finding link"}).click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const deep = new URL(link);
  assert.equal(deep.pathname,"/desk/openai/saved-view.html");
  assert.equal(deep.searchParams.get("axis"),"clarity");
  assert.equal(deep.searchParams.get("review"),revision);
  assert.deepEqual(mutations.at(-1).body,{email:"reporter@example.org",axis:"clarity"});
  const colleague = await context.newPage();
  await colleague.goto(link);
  await colleague.getByRole("heading",{name:"Clarity"}).waitFor();
  assert.equal(await colleague.locator("blockquote").innerText(),row.quote);
  assert.match(await colleague.locator("main").innerText(),new RegExp(row.points+"/100"));
  assert.ok(!(await colleague.locator("main").innerText()).includes(input.source.text));
  assert.equal(await colleague.getByRole("button",{name:"Delete saved review"}).count(),0);
  assert.equal(await colleague.getByRole("region",{name:"Editing and reporting decisions"}).count(),0);
  assert.equal(await colleague.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  await page.getByRole("button",{name:/Revoke access/}).click();
  assert.equal(mutations.at(-1).tail,"/"+revision+"/grants/"+grantId);
  await colleague.reload();
  await colleague.getByText(/can’t open this saved/).waitFor();
  assert.equal(await colleague.locator("blockquote").count(),0);
  await page.getByRole("button",{name:"Delete saved review"}).click();
  assert.ok(!mutations.some(item=>item.tail==="/"+revision && item.method==="DELETE"));
  await page.getByRole("button",{name:"Permanently delete this review"}).click();
  await page.getByText(/no saved reviews available/).waitFor();
  assert.equal(mutations.at(-1).method,"DELETE");
  assert.equal(mutations.at(-1).tail,"/"+revision);
  assert.equal(posts.length,1);
});

test("a writer chooses exactly which cited excerpts to keep and full source retention starts off", async t => {
  const {page,mutations} = await exercise(t,{full:true});
  await readLibrary(page);
  await page.getByRole("button",{name:"Save a private review"}).click();
  const field = page.getByRole("group",{name:"Reporting to save"});
  const none = field.getByRole("radio",{name:"Save no reporting attachment"});
  const complete = field.getByRole("radio",{name:"Save the full reporting attachment"});
  assert.equal(await none.isChecked(),true);
  assert.equal(await complete.isChecked(),false);
  await field.getByRole("radio",{name:"Choose quoted excerpts"}).check();
  const passage = "Money for a second staff member on those six evenings is approved.";
  const checkbox = field.getByRole("checkbox",{name:new RegExp(passage)});
  await checkbox.check();
  assert.match(await field.getByRole("status").innerText(),/1 excerpt/);
  await page.getByLabel("Newsroom story link").fill(sourceLink);
  await page.getByRole("button",{name:"Save this reviewed revision"}).click();
  await page.getByRole("link",{name:"Open saved review"}).waitFor();
  assert.deepEqual(mutations[0].body.sourceRetention,{mode:"excerpts",excerpts:[{paragraph:2,quote:passage}]});
});

test("a host can exclude full attachments while showing what a saved reading may still say", async t => {
  const {page} = await exercise(t);
  await readLibrary(page);
  await page.getByRole("button",{name:"Save a private review"}).click();
  const field = page.getByRole("group",{name:"Reporting to save"});
  assert.equal(await field.getByRole("radio",{name:"Save the full reporting attachment"}).count(),0);
  assert.match(await field.innerText(),/draft and editorial notes may repeat/i);
});

test("the public editor has no private save path and sends no history traffic", async t => {
  const {page,mutations,posts} = await exercise(t,{off:true});
  const historyRequests=[];
  page.on("request",r=>{if(r.url().includes("saved-") || r.url().includes("saved-review")) historyRequests.push(r.url());});
  await readLibrary(page);
  assert.equal(await page.getByRole("button",{name:"Save a private review"}).count(),0);
  assert.equal(await page.getByRole("link",{name:"Saved reviews"}).count(),0);
  assert.deepEqual(historyRequests,[]);assert.deepEqual(mutations,[]);assert.equal(posts.length,1);
});
