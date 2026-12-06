import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { validSourceResult } from "../../../hosting/article-source-protocol.mjs";
import { listenLoopback, stopServer } from "../../conformance.mjs";
import { adapterVersion, createAdapterServer, operationPath, readBytes } from "../../runtime.mjs";
import { createEssayResolver } from "./adapter.mjs";

// This command reads the live edition. Its two text fingerprints avoid shipping a copy of the essay.
const address = "https://rajiv.com/blog/2026/11/07/building-shared-platforms-for-distinctive-media-brands/";
const openingDigest = "ae6afb15a524e7be0c36531479241140f2fe400cdf11544d62afaed345230e58";
const endingDigest = "1ba34ef274759bcb315a183d5f312ee65dee59f259cbc1036103df6198a1ffd5";
const sourceRequire = createRequire(new URL("../../../article-input/package.json",import.meta.url));
const {parseHTML} = sourceRequire("linkedom");
const compact = value => value.replace(/\s+/gu," ").trim();
const digest = value => createHash("sha256").update(value).digest("hex");

let pageRead;
let publisherRequests = 0;
async function readPublishedPage(url,options) {
  assert.equal(String(url),address);
  const headers = new Headers(options.headers);
  assert.equal(headers.has("authorization"),false);
  assert.equal(headers.has("cookie"),false);
  publisherRequests++;
  const page = await fetch(url,options);
  assert.equal(page.status,200,"The example publisher must supply the full edition directly.");
  const bytes = await readBytes(page.body,2*1024*1024);
  const {document} = parseHTML(bytes.toString("utf8"));
  const body = document.querySelector("main article > .article-content");
  const bio = document.querySelector("main article > aside.author-bio-section");
  assert.ok(body && bio && !body.contains(bio),"Recheck the boundaries if the publisher changes its template.");
  const bioText = compact(bio.querySelector(".author-bio-text")?.textContent || "");
  const heading = compact(bio.querySelector(".author-bio-heading")?.textContent || "");
  assert.ok(heading && bioText,"The test needs the actual profile heading and prose as controls.");
  const paragraphs = [...body.querySelectorAll("p")];
  pageRead = {status:page.status,sha256:digest(bytes),bioText,heading,
    first:compact(paragraphs[0].textContent),last:compact(paragraphs.at(-1).textContent)};
  return new Response(bytes,{status:page.status,headers:page.headers});
}

const token = randomBytes(32).toString("base64url");
const local = createAdapterServer({token,resolve:createEssayResolver(readPublishedPage)});
const origin = await listenLoopback(local);
try {
  const response = await fetch(origin+operationPath,{method:"POST",redirect:"error",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
    body:JSON.stringify({version:1,adapterVersion,url:address,purpose:"preview",principal:null})});
  assert.equal(response.status,200);
  const result = await response.json();
  assert.ok(validSourceResult(result),"The live adapter must satisfy the published wire schema.");
  assert.equal(result.status,"ok","The local adapter could not read the pinned public essay.");
  const {article} = result;
  assert.equal(article.canonicalUrl,address);
  assert.equal(article.byline,"Rajiv Pant");
  assert.equal(article.completeness,"complete");
  assert.deepEqual(result.rights.reviewers,[]);
  assert.deepEqual(article.blocks[0],{kind:"paragraph",text:pageRead.first});
  assert.deepEqual(article.blocks.at(-1),{kind:"paragraph",text:pageRead.last});
  assert.equal(digest(pageRead.first),openingDigest,"Recheck the published opening if the essay was corrected.");
  assert.equal(digest(pageRead.last),endingDigest,"Recheck the published ending if the essay was corrected.");
  const counts = {};
  for (const {kind,text} of article.blocks) {
    counts[kind] = (counts[kind] || 0)+1;
    assert.ok(!text.includes(pageRead.bioText) && text !== pageRead.heading,"The profile entered the story.");
  }
  assert.deepEqual(counts,{paragraph:23,heading:5},"Inspect the published edition if its structure has changed.");
  assert.equal(publisherRequests,1);
  console.log(JSON.stringify({checkedAt:new Date().toISOString(),url:address,sourceId:article.sourceId,
    adapterVersion:result.adapterVersion,sourceStatus:pageRead.status,sourceSha256:pageRead.sha256,
    revision:article.revision,title:article.title,byline:article.byline,publishedAt:article.publishedAt,
    updatedAt:article.updatedAt,counts,blocks:article.blocks.length,openingSha256:openingDigest,
    endingSha256:endingDigest,profileHeadingAndProseExcluded:true,publisherRequests,
    approvedReviewers:result.rights.reviewers,operation:"preview"},null,2));
} finally {
  await stopServer(local);
}
