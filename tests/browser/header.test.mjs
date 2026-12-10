import assert from "node:assert/strict";
import {readdir} from "node:fs/promises";
import test from "node:test";
import {chromium, devices, webkit} from "playwright-core";

const root = new URL("../../", import.meta.url);

test("the product name and former name read as two lines on every site header", async t => {
  const phone = process.env.STORY_REVIEW_TEST_BROWSER === "webkit";
  const browser = await (phone ? webkit : chromium).launch();
  t.after(() => browser.close());
  const screen = phone ? devices["iPhone 13"] : {viewport:{width:1440, height:900}};
  const page = await browser.newPage({...screen, javaScriptEnabled:false});
  await page.route(/^https?:\/\//, route => route.abort());
  const pages = (await readdir(root)).filter(file => file.endsWith(".html"));
  assert.ok(pages.includes("index.html") && pages.includes("faq.html"));
  for (const file of pages) {
    await page.goto(new URL(file, root).href);
    const brand = page.locator(".sitebar .brand");
    for (const styled of [true, false]) {
      const lines = await brand.evaluate((header, useStyle) => {
        const sheet = Array.from(document.styleSheets).find(item => new URL(item.href).pathname.endsWith("/learn.css"));
        sheet.disabled = !useStyle;
        const former = header.querySelector(".former-name");
        const text = document.createRange();
        text.selectNodeContents(header);
        text.setEndBefore(former);
        const title = Array.from(text.getClientRects()).filter(rect => rect.width > 0).at(-1);
        text.selectNodeContents(former);
        return {titleBottom:title.bottom, formerTop:text.getBoundingClientRect().top};
      }, styled);
      assert.ok(lines.formerTop >= lines.titleBottom - 1, `${file} (stylesheet ${styled}): ${JSON.stringify(lines)}`);
      const role = file === "index.html" ? "heading" : "link";
      assert.equal(await page.getByRole(role, {name:"Synthesis Story Review formerly SlopCheck", exact:true}).count(), 1);
    }
  }
});
