import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { htmlAccessCode } from "../../../article-input/extract.mjs";
import { pageComponents, tableRows } from "../../../article-input/components.mjs";
import { isEntryPoint, readBytes, startExample } from "../../runtime.mjs";

const articleRequire = createRequire(new URL("../../../article-input/package.json",import.meta.url));
const {parseHTML} = articleRequire("linkedom");
const excluded = 'script,style,noscript,nav,[hidden],[aria-hidden="true"],.author-bio-section';
const byteLimit = 2 * 1024 * 1024;

function editionAddress(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.origin !== "https://rajiv.com" || url.username || url.password ||
      !/^\/blog\/\d{4}\/\d{2}\/\d{2}\/[a-z\d][a-z\d-]*\/?$/.test(url.pathname)) return null;
  if ([...url.searchParams.keys()].some(key => !key.startsWith("utm_"))) return null;
  url.search = "";
  url.hash = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

function words(element) {
  return element?.textContent.replace(/\s+/gu," ").trim() || "";
}

function bodyBlocks(body) {
  const blocks = [];
  function add(kind,text) {
    if (text) blocks.push({kind,text});
  }
  function visit(node) {
    if (node.matches(excluded)) return;
    if (node.localName === "blockquote") {
      const paras = [...node.querySelectorAll("p")];
      for (const part of paras.length ? paras : [node]) add("quote",words(part));
    } else if (node.localName === "ol" || node.localName === "ul") {
      const items = [...node.children].filter(child => child.localName === "li");
      const reversed = node.hasAttribute("reversed");
      let ordinal = Number(node.getAttribute("start") || (reversed ? items.length : 1));
      for (const item of items) {
        if (item.hasAttribute("value")) ordinal = Number(item.getAttribute("value"));
        const line = item.cloneNode(true);
        for (const nested of line.querySelectorAll("ul,ol")) nested.remove();
        add("list-item",(node.localName === "ol" ? ordinal+". " : "• ")+words(line));
        for (const list of item.querySelectorAll("ol,ul")) if (list.closest("li") === item) visit(list);
        ordinal += reversed ? -1 : 1;
      }
    } else if (node.localName === "table") {
      for (const row of tableRows(node)) add("paragraph",row);
    } else if (node.localName === "p") add("paragraph",words(node));
    else if (/^h[1-6]$/.test(node.localName)) add("heading",words(node));
    else if (node.localName === "figcaption") add("caption",words(node));
    else if (node.localName === "pre") add("paragraph",node.textContent.trim());
    else for (const child of node.children) visit(child);
  }
  visit(body);
  return blocks;
}

export function extractEssay(html,requested,{partial=false,reviewers=[]}={}) {
  if (htmlAccessCode(html)) return {status:"denied"};
  const {document} = parseHTML(html);
  const expected = editionAddress(requested);
  const declared = editionAddress(document.querySelector('link[rel="canonical"]')?.getAttribute("href"));
  if (!expected || expected.href !== declared?.href) return {status:"not_found"};
  const articles = document.querySelectorAll("main article");
  if (articles.length !== 1) return {status:"unavailable"};
  const article = articles[0];
  const body = article.querySelector(":scope > .article-content");
  const title = words(article.querySelector(":scope > .article-header h1"));
  if (!body || !title) return {status:"unavailable"};
  for (const element of body.querySelectorAll(excluded)) element.remove();
  for (const br of body.querySelectorAll("br")) br.replaceWith(" ");
  const blocks = bodyBlocks(body);
  if (!blocks.some(block=>block.kind==="paragraph" || block.kind==="quote" || block.kind==="list-item")) {
    return {status:"unavailable"};
  }
  const missing = [];
  let completeness = "complete";
  if (partial || document.querySelector('link[rel~="next"]') || body.querySelector('a[rel~="next"]')) {
    completeness = "partial";
    missing.push("Check the ending against the complete published essay.");
  } else if (!/<\/article\s*>/i.test(html)) {
    completeness = "unknown";
    missing.push("The page ended before the article closed. Check where the published essay ends.");
  }
  const readMeta = selector => document.head.querySelector(selector)?.getAttribute("content")?.trim();
  const byline = readMeta('meta[property="article:author"]') || readMeta('meta[name="author"]');
  const publishedAt = readMeta('meta[property="article:published_time"]');
  const updatedAt = readMeta('meta[property="article:modified_time"]');
  const coverage = pageComponents(body);
  if (coverage && coverage.components.length > 16) {
    coverage.additional += coverage.components.length-16;
    coverage.components.length = 16;
  }
  const revision = createHash("sha256").update(JSON.stringify({title,byline,blocks,coverage,missing})).digest("hex");
  return {status:"ok",article:{canonicalUrl:declared.href,sourceId:declared.pathname,revision,title,blocks,
    publication:"Rajiv.com",...(byline ? {byline} : {}),...(publishedAt ? {publishedAt} : {}),
    ...(updatedAt ? {updatedAt} : {}),...(coverage ? {coverage} : {}),
    completeness,...(missing.length ? {missing} : {})},rights:{reviewers}};
}

export function createEssayResolver(fetchPage=fetch,reviewers=[]) {
  return async function resolveEssay(request,signal) {
    const address = editionAddress(request.url);
    if (!address) return {status:"not_found"};
    const page = await fetchPage(address,{redirect:"manual",signal,
      headers:{Accept:"text/html","User-Agent":"SlopCheck-Publisher-Example/1.0"}});
    if (!page.ok || !/^text\/html(?:;|$)/i.test(page.headers.get("content-type") || "")) {
      await page.body?.cancel();
      if ([401,402,403,451].includes(page.status)) return {status:"denied"};
      if ([404,410].includes(page.status)) return {status:"not_found"};
      return {status:"unavailable"};
    }
    const bytes = await readBytes(page.body,byteLimit);
    return extractEssay(new TextDecoder("utf-8",{fatal:true}).decode(bytes),address.href,
      {partial:page.status===206 || page.headers.has("content-range"),reviewers});
  };
}

if (isEntryPoint(import.meta.url)) {
  const reviewers = JSON.parse(process.env.ESSAY_REVIEWERS || "[]");
  startExample(createEssayResolver(fetch,reviewers));
}
