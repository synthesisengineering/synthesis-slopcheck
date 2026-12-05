import {Readability} from "@mozilla/readability";
import {parseHTML} from "linkedom/worker";
import {ImportProblem} from "./errors.mjs";
import {removeArticlePromotions} from "./promotions.mjs";
import {captionLocations, pageComponents, restorePhotoCaptions, rootForExtractedText, tableRows} from "./components.mjs";

const unavailable = "We couldn't find a complete article on this page. Paste the article or select a passage you can read.";
const blocks = new Set(["ARTICLE","SECTION","DIV","P","H1","H2","H3","H4","H5","H6","LI","BLOCKQUOTE","FIGCAPTION","TR","PRE"]);
const compact = value => (value || "").replace(/\s+/gu," ").trim();

function articleMetadata(doc) {
  const articles = [];
  function collect(value, depth) {
    if (depth > 12 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) collect(item,depth+1);
      return;
    }
    if ([value["@type"]].flat().some(type => typeof type === "string" && /Article|NewsPosting|BlogPosting|Reportage/i.test(type))) articles.push(value);
    if (value["@graph"]) collect(value["@graph"],depth+1);
    if (value.mainEntity) collect(value.mainEntity,depth+1);
  }
  for (const tag of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { collect(JSON.parse(tag.textContent),0); } catch { /* Publishers sometimes include invalid metadata. */ }
  }
  return articles;
}

function paragraphsFrom(root) {
  const lines = [];
  let line = "";
  function flush() {
    const value = compact(line);
    if (value) lines.push(value);
    line = "";
  }
  function visit(node,depth) {
    if (depth > 220) throw new ImportProblem(unavailable);
    if (node.nodeType === 3) { line += node.nodeValue; return; }
    if (node.nodeType !== 1) return;
    if (node.tagName === "TABLE") {
      flush();
      const caption = compact(node.querySelector("caption")?.textContent);
      if (caption) lines.push(caption);
      lines.push(...tableRows(node));
      return;
    }
    const block = blocks.has(node.tagName);
    if (block || node.tagName === "BR") flush();
    for (const child of node.childNodes) visit(child,depth+1);
    if (block) flush();
  }
  visit(root,0);
  flush();
  return lines;
}

export function extractArticle(html, url) {
  const {document:doc} = parseHTML(html);
  if (!doc.documentElement || !doc.body) throw new ImportProblem(unavailable);
  const articles = articleMetadata(doc);
  const locked = articles.some(item => String(item.isAccessibleForFree).toLowerCase() === "false");
  const restricted = doc.querySelector('meta[property="article:content_tier"]')?.getAttribute("content");
  if (locked || /locked|paywall|subscription/i.test(restricted || "")) {
    throw new ImportProblem("This publisher marks the article as restricted. Paste a copy you can use, or review a selection from your browser.");
  }
  const site = compact(doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content")) || new URL(url).hostname;
  const title = compact(doc.querySelector("h1")?.textContent || doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || doc.title);
  const lead = compact(doc.querySelector('main .gem-c-lead-paragraph, article [itemprop="description"], main .standfirst, main .article-deck, article .dek')?.textContent);
  const continued = !!doc.querySelector('link[rel~="next"], article a[rel~="next"]');
  const heading = doc.querySelector("h1");
  const article = heading?.closest("article") || doc.querySelector('[itemprop="articleBody"]') ||
    doc.querySelector("main article,article,main,[role=main]");
  removeArticlePromotions(article || doc.body,url);
  const original = article ? null : doc.cloneNode(true);
  let coverage = pageComponents(article);
  let landmarks = captionLocations(article);
  const base = doc.createElement("base");
  base.setAttribute("href",url);
  doc.head?.prepend(base);
  for (const node of doc.querySelectorAll("script,style,noscript,template,iframe,form,nav,footer,[hidden],[aria-hidden=true]")) node.remove();
  const parsed = new Readability(doc, {serializer: element => element, maxElemsToParse: 45000}).parse();
  if (!parsed?.content) throw new ImportProblem(unavailable);
  let lines = paragraphsFrom(parsed.content);
  if (lines[0] === title) lines.shift();
  const end = lines.findIndex((line,i) => i > 1 && /^[-–—]\s*end\s*[-–—]$/i.test(line));
  if (end >= 0) lines = lines.slice(0,end);
  if (original) {
    const root = rootForExtractedText(original,lines);
    coverage = pageComponents(root);
    landmarks = captionLocations(root);
  }
  lines = restorePhotoCaptions(lines,landmarks);
  if (lead && lead.length <= 800 && !lines.some(line => line.includes(lead))) lines.unshift(lead);
  const text = lines.join("\n\n");
  if (text.length < 90) throw new ImportProblem(unavailable);
  const warning = continued ? "This article links to another page. Check the ending and add any missing text, or review this excerpt." :
    lines.length < 3 ? "Only a short passage was found. Check that it reaches the article’s ending, or review it as an excerpt." : "";
  return {title:title || compact(parsed.title), site, url, text, warning, ...(coverage ? {coverage} : {})};
}
