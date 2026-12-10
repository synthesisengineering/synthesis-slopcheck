import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright-core";

async function editorVisitors({t,serverUrl,origin}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const prefix = "/desk/reader/";
  const start = origin + prefix;

  // Model an installation mounted behind its own ingress. Each context has its own
  // disposable signed session from the integration fixture. Every UI and API response
  // comes from the actual app server, including current story checks and PostgreSQL.
  async function visit(cookie, viewport) {
    const context = await browser.newContext({viewport,permissions:["clipboard-read","clipboard-write"]});
    const reviews = [];
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || !url.pathname.startsWith(prefix)) return route.abort();
      const routePath = "/" + url.pathname.slice(prefix.length);
      const headers = {cookie};
      if (request.headers()["content-type"]) headers["Content-Type"] = request.headers()["content-type"];
      if (request.headers().origin) headers.Origin = request.headers().origin;
      const response = await fetch(new URL(routePath+url.search,serverUrl),{method:request.method(),headers,
        redirect:"manual",body:request.postDataBuffer() ?? undefined});
      if (routePath === "/api/review" && request.method() === "POST") reviews.push(response.status);
      const responseHeaders = Object.fromEntries(response.headers);
      delete responseHeaders["transfer-encoding"];
      delete responseHeaders["content-length"];
      delete responseHeaders["content-encoding"];
      await route.fulfill({status:response.status,headers:responseHeaders,body:Buffer.from(await response.arrayBuffer())});
    });
    const page = await context.newPage(); page.setDefaultTimeout(9000);
    return {page,reviews};
  }
  return {visit,prefix,start};
}

export async function runSavedBrowserTrial({t,serverUrl,origin,author,colleague,input,storyLink}) {
  const {visit,prefix,start}=await editorVisitors({t,serverUrl,origin});
  const writer = await visit(author,{width:1280,height:800});
  await writer.page.goto(start);
  await writer.page.getByRole("textbox",{name:"Your draft",exact:true}).fill(input.draft);
  await writer.page.getByLabel("Name of the record").fill(input.source.name);
  await writer.page.getByLabel("Passage from the record").fill(input.source.text);
  await writer.page.getByRole("button",{name:"Review my draft",exact:true}).click();
  await writer.page.getByRole("button",{name:"Save a private review"}).click();
  await writer.page.getByLabel("Newsroom story link").fill(storyLink);
  const privacy = writer.page.getByRole("group",{name:"Reporting to save"});
  assert.equal(await privacy.getByRole("radio",{name:"Save no reporting attachment"}).isChecked(),true);
  await privacy.getByRole("radio",{name:"Choose quoted excerpts"}).check();
  const chosen = "Money for a second staff member on those six evenings is approved.";
  await privacy.getByRole("checkbox",{name:new RegExp(chosen)}).check();
  if (process.env.STORY_REVIEW_TEST_SCREENSHOTS) await writer.page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"source-selection.png"),fullPage:true,animations:"disabled"});
  await writer.page.getByRole("button",{name:"Save this reviewed revision"}).click();
  await writer.page.getByRole("link",{name:"Open saved review"}).click();
  await writer.page.getByRole("region",{name:"Saved findings"}).waitFor();
  assert.equal(await writer.page.locator(".saved-findings a").count(),5);
  assert.match(await writer.page.locator("main").textContent(),/You saved selected quotations/);
  assert.ok((await writer.page.locator("main").textContent()).includes(chosen));
  assert.ok(!(await writer.page.locator("main").textContent()).includes(input.source.text));
  await writer.page.getByLabel("Choose a finding").selectOption("clarity");
  await writer.page.getByLabel("Colleague’s work email").fill("editor@news.example");
  await writer.page.getByRole("button",{name:"Give access to this finding"}).click();
  await writer.page.getByRole("button",{name:"Copy finding link"}).click();
  const copied = await writer.page.evaluate(()=>navigator.clipboard.readText());
  assert.equal(new URL(copied).origin,origin);
  assert.equal(new URL(copied).pathname,prefix+"saved-view.html");
  assert.equal(new URL(copied).searchParams.get("axis"),"clarity");
  const reader = await visit(colleague,{width:390,height:844});
  await reader.page.goto(copied);
  await reader.page.getByRole("heading",{name:"Clarity",exact:true}).waitFor();
  const quotation = await reader.page.locator("blockquote").innerText();
  assert.ok(quotation.length>0 && input.draft.includes(quotation));
  assert.ok(!(await reader.page.locator("main").innerText()).includes(input.source.text));
  assert.equal(await reader.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  const screenshots = process.env.STORY_REVIEW_TEST_SCREENSHOTS;
  if (screenshots) {
    await writer.page.screenshot({path:join(screenshots,"private-saved-owner.png"),fullPage:true,animations:"disabled"});
    await reader.page.screenshot({path:join(screenshots,"private-shared-finding.png"),fullPage:true,animations:"disabled"});
  }
  await writer.page.getByRole("button",{name:/Revoke access/}).click();
  await writer.page.getByText(/Access revoked for/).waitFor();
  await reader.page.reload();
  await reader.page.getByText(/can’t open this saved/).waitFor();
  assert.equal(await reader.page.locator("blockquote").count(),0);
  await writer.page.getByRole("button",{name:"Delete saved review"}).click();
  await writer.page.getByRole("button",{name:"Permanently delete this review"}).click();
  await writer.page.getByText(/no saved reviews available/).waitFor();
  assert.deepEqual(writer.reviews,[200]);
  assert.deepEqual(reader.reviews,[]);
}

export async function runStandaloneBrowserTrial({t,serverUrl,origin,author,colleague,input}) {
  const {visit,start}=await editorVisitors({t,serverUrl,origin});
  const writer=await visit(author,{width:1280,height:800});
  const visitor=await visit(colleague,{width:390,height:844});
  const phone=await visit(author,{width:390,height:844});
  const screenshots=process.env.STORY_REVIEW_TEST_SCREENSHOTS;
  await writer.page.goto(start);
  await writer.page.getByText(/save a private review before you have a newsroom story link/i).waitFor();
  await writer.page.getByRole("textbox",{name:"Your draft",exact:true}).fill(input.draft);
  await writer.page.getByRole("button",{name:"Review my draft"}).click();
  await writer.page.getByRole("button",{name:"Save a private review"}).click();
  const save=writer.page.getByRole("button",{name:"Save this reviewed revision"});
  await save.scrollIntoViewIfNeeded();
  assert.equal(await writer.page.getByLabel("Newsroom story link").count(),0);
  assert.equal(await writer.page.getByRole("group",{name:"Reporting to save"}).count(),0);
  await writer.page.getByText(/only your signed-in account can open the review/i).waitFor();
  if (screenshots) await writer.page.screenshot({path:join(screenshots,"standalone-draft-save.png"),animations:"disabled"});
  await save.click();
  await writer.page.getByRole("link",{name:"Open saved review"}).click();
  const ownUrl=writer.page.url();
  await writer.page.getByRole("region",{name:"Saved findings"}).waitFor();
  assert.equal(await writer.page.locator(".saved-findings a").count(),5);
  assert.equal(await writer.page.getByRole("link",{name:"Share one finding"}).count(),0);
  assert.equal(await writer.page.getByLabel("Colleague’s work email").count(),0);
  await phone.page.goto(ownUrl);
  await phone.page.getByRole("region",{name:"Saved findings"}).waitFor();
  assert.equal(await phone.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if (screenshots) await phone.page.screenshot({path:join(screenshots,"standalone-draft-owner-phone.png"),animations:"disabled"});
  const clarity=writer.page.getByRole("link",{name:/^Clarity/});
  const finding=await clarity.getAttribute("href");
  await clarity.click();
  await writer.page.getByRole("heading",{name:"Clarity",exact:true}).waitFor();
  const quote=await writer.page.locator("blockquote").innerText();
  assert.ok(quote.length>0 && input.draft.includes(quote));
  await visitor.page.goto(finding);
  await visitor.page.getByText(/only the account that saved a private draft/i).waitFor();
  assert.equal(await visitor.page.locator("blockquote").count(),0);
  await writer.page.goto(ownUrl);
  const file=writer.page.waitForEvent("download");
  await writer.page.getByRole("button",{name:"Download review as JSON"}).click();
  const download=await file;
  assert.equal(download.suggestedFilename(),"slopcheck-private-review.json");
  const stream=await download.createReadStream();
  const pieces=[];for await (const part of stream) pieces.push(part);
  const exported=JSON.parse(Buffer.concat(pieces).toString("utf8"));
  assert.equal(exported.mode,"standalone");assert.equal(exported.input.draft,input.draft);
  assert.equal(exported.input.source,null);assert.equal(exported.review.profile.length,5);
  await writer.page.getByRole("button",{name:"Delete saved review"}).click();
  await writer.page.getByRole("button",{name:"Permanently delete this review"}).click();
  await writer.page.getByText(/no saved reviews available/).waitFor();
  await writer.page.goto(start);
  await writer.page.getByRole("textbox",{name:"Your draft",exact:true}).fill(input.draft);
  await writer.page.getByLabel("Passage from the record").fill(input.source.text);
  await writer.page.getByLabel("Name of the record").fill(input.source.name);
  await writer.page.getByRole("button",{name:"Review my draft"}).click();
  await writer.page.getByText(/this reading used a reporting attachment/i).waitFor();
  assert.equal(await writer.page.getByRole("button",{name:"Save a private review"}).count(),0);
  assert.deepEqual(writer.reviews,[200,200]);assert.deepEqual(visitor.reviews,[]);assert.deepEqual(phone.reviews,[]);
}
