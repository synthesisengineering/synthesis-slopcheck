import {Readability} from "@mozilla/readability";
import {parseHTML} from "linkedom/worker";
import {ImportProblem} from "./errors.mjs";
import {removeArticlePromotions} from "./promotions.mjs";
import {linksInText} from "../reporting-sources.mjs";
import {captionLocations, pageComponents, restorePhotoCaptions, retainSidebarTables, rootForExtractedText, tableRows} from "./components.mjs";

const blocks = new Set(["ARTICLE","SECTION","DIV","P","H1","H2","H3","H4","H5","H6","LI","BLOCKQUOTE","FIGCAPTION","TR","PRE"]);
const compact = value => (value || "").replace(/\s+/gu," ").trim();
const hiddenStyle = /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;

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

const subscriptionNotices = [
  /^(?:please )?(?:(?:sign|log) in or )?subscribe(?: now)?(?: or (?:sign|log) in)? to (?:continue(?: reading)?|(?:keep|finish) reading|read (?:more|(?:this|the) (?:full )?(?:article|story)|the rest of (?:this|the) (?:article|story)))$/,
  /^to (?:continue reading|read the full (?:article|story)),? (?:please )?subscribe$/,
  /^(?:this|the) (?:article|story|content) is (?:only )?(?:(?:available|reserved) )?(?:only )?(?:for|to) (?:our )?(?:paid |paying )?subscribers(?: only)?$/,
  /^(?:this|the) (?:article|story|content) requires a (?:paid )?subscription$/,
  /^(?:(?:this|the) (?:article|story|content) is )?(?:paid )?subscribers?[- ]only(?: (?:article|story|content))?$/
];

export function textAccessCode(line) {
  const words = compact(line).toLowerCase().replace(/[.!]$/,"");
  if (words.includes("subscri") && subscriptionNotices.some(pattern=>pattern.test(words))) return "subscriber_only";
  if (/^(?:please )?(?:sign in|log in|register) to (?:continue(?: reading)?|keep reading|read (?:the|this) (?:full )?(?:story|article))$/.test(words)) return "refused";
}

// Check whole, visible blocks so a subscription link inside a quote or a
// sentence about a subscription cannot turn the story into a subscriber notice.
function visibleAccessCode(body) {
  let line = "", code;
  function flush() {
    code = textAccessCode(line) || code;
    line = "";
    return code === "subscriber_only";
  }
  function visit(node,depth) {
    if (depth > 220) return false;
    if (node.nodeType === 3) { line += node.nodeValue; return false; }
    if (node.nodeType !== 1 || node.matches("script,style,template,noscript,nav,footer,aside,blockquote,q,figure,pre,code,[hidden],[inert],[aria-hidden=true],dialog:not([open])") ||
        hiddenStyle.test(node.getAttribute("style") || "")) return false;
    const block = blocks.has(node.tagName) || ["BODY","MAIN","DIALOG","BUTTON","FORM","BR"].includes(node.tagName);
    if (block && flush()) return true;
    for (const child of node.childNodes) if (visit(child,depth+1)) return true;
    return block && flush();
  }
  if (body) visit(body,0);
  return code;
}

function articleAccessCode(doc,articles) {
  const marked = item => String(item?.isAccessibleForFree).trim().toLowerCase() === "false";
  if (articles.some(article=>marked(article) || [article.hasPart].flat().some(marked))) return "subscriber_only";
  for (const tag of doc.querySelectorAll('meta[property="article:content_tier"],meta[name="article:content_tier"]')) {
    if (/^(?:locked|paid|paywall|premium|subscription|subscribers?(?:[-_ ]only)?)$/i.test(compact(tag.getAttribute("content")))) return "subscriber_only";
  }
  return visibleAccessCode(doc.body);
}

export function htmlAccessCode(html) {
  const {document} = parseHTML(html);
  return articleAccessCode(document,articleMetadata(document));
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
    if (depth > 220) throw new ImportProblem("unreadable");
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

function headlineBreadcrumb(heading, pageUrl) {
  const trail = heading?.previousElementSibling;
  if (!heading?.closest("header") || !trail?.matches("section,div,ol,ul")) return;
  const current = trail.lastElementChild;
  if (!current || compact(current.textContent) !== compact(heading.textContent)) return;
  if (trail.querySelector("img,figure,blockquote,p,time,button")) return;

  const prefix = trail.cloneNode(true);
  prefix.lastElementChild.remove();
  const links = [...prefix.querySelectorAll("a[href]")];
  if (!links.length) return;
  const page = new URL(pageUrl);
  const articlePath = page.pathname.replace(/\/+$/u, "");
  for (const link of links) {
    let section;
    try { section = new URL(link.getAttribute("href"), page); } catch { return; }
    const sectionPath = section.pathname.replace(/\/+$/u, "");
    if (section.origin !== page.origin || !articlePath.startsWith(sectionPath + "/")) return;
    link.remove();
  }
  for (const icon of prefix.querySelectorAll("svg")) icon.remove();
  // Any remaining words could be an editor's introduction. Keep that text.
  if (/^[\s/›»→>·|–—-]*$/u.test(prefix.textContent)) return paragraphsFrom(trail);
}

function isolateMainArticleBody(doc) {
  const bodies = [...doc.body.querySelectorAll('[itemprop~="articleBody"]')].filter(body => {
    const owner = body.parentElement?.closest("[itemscope]");
    if (!owner?.matches('[itemprop~="mainEntity"]') || !body.textContent.trim()) return false;
    if (body.closest("aside,nav,footer,form,script,style,template,noscript,[hidden],[inert],[aria-hidden=true],dialog:not([open])")) return false;
    for (let node = body; node; node = node.parentElement) {
      if (hiddenStyle.test(node.getAttribute("style") || "")) return false;
    }
    return true;
  });
  if (bodies.length !== 1) return;
  // Keep the body's ancestors so that normal visibility and article cleanup still apply.
  for (let node = bodies[0]; node !== doc.body; node = node.parentElement) {
    node.parentElement.replaceChildren(node);
  }
}

export function extractArticle(html, url, partialResponse=false) {
  const {document:doc} = parseHTML(html);
  if (!doc.documentElement || !doc.body) throw new ImportProblem("unreadable");
  const articles = articleMetadata(doc);
  const accessCode = articleAccessCode(doc,articles);
  if (accessCode) throw new ImportProblem(accessCode);
  const site = compact(doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content")) || new URL(url).hostname;
  const title = compact(doc.querySelector("h1")?.textContent || doc.querySelector('meta[property="og:title"]')?.getAttribute("content") || doc.title);
  const continued = !!doc.querySelector('link[rel~="next"], article a[rel~="next"]');
  isolateMainArticleBody(doc);
  const lead = compact(doc.querySelector('main .gem-c-lead-paragraph, article [itemprop="description"], main .standfirst, main .article-deck, article .dek')?.textContent);
  const heading = doc.querySelector("h1");
  const breadcrumb = headlineBreadcrumb(heading, url);
  const article = heading?.closest("article") || doc.querySelector('[itemprop="articleBody"]') ||
    doc.querySelector("main article,article,main,[role=main]");
  const hasArticleParagraph = article?.querySelector("p") && (article.matches("article,[itemprop=articleBody]") || articles.length === 1);
  removeArticlePromotions(article || doc.body,url);
  const readabilityOptions = {serializer: element => element, maxElemsToParse: 45000};
  let sourceRoot = article;
  if (!sourceRoot && doc.body.querySelector("aside table")) {
    const probe = new Readability(doc.cloneNode(true),readabilityOptions).parse();
    if (probe?.content) sourceRoot = rootForExtractedText(doc,paragraphsFrom(probe.content));
  }
  retainSidebarTables(sourceRoot);
  const original = article ? null : doc.cloneNode(true);
  let coverage = pageComponents(article);
  let landmarks = captionLocations(article);
  const base = doc.createElement("base");
  base.setAttribute("href",url);
  doc.head?.prepend(base);
  for (const node of doc.querySelectorAll("script,style,noscript,template,iframe,form,nav,footer,[hidden],[aria-hidden=true]")) node.remove();
  const parsed = new Readability(doc,readabilityOptions).parse();
  if (!parsed?.content) throw new ImportProblem("unreadable");
  let lines = paragraphsFrom(parsed.content);
  if (breadcrumb?.length && breadcrumb.every((line, i) => lines[i] === line)) {
    lines = lines.slice(breadcrumb.length);
  }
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
  if (!text || text.length < 90 && !hasArticleParagraph) throw new ImportProblem("unreadable");
  const last = lines.filter(line=>!line.startsWith("Photo caption: ")).at(-1) || "";
  const markedEnding = /(?:…|\.{3})[”’"')\]]*$/u.test(last) || /^(?:read more|continue reading)[.!→]?$/i.test(last);
  const wordCount = articles.length === 1 ? String(articles[0].wordCount ?? "") : "";
  const shorterThanDeclared = /^\d{1,8}$/.test(wordCount) && text.split(/\s+/u).length + 20 < Number(wordCount) * 0.8;
  const warning = continued ? "This article links to another page. Check the ending and add any missing text, or review this excerpt." :
    partialResponse || markedEnding || shorterThanDeclared || lines.length < 3 || text.length < 90 ?
      "Synthesis Story Review could not verify the ending. Check the publisher’s copy and add any missing text, or review this excerpt." : "";
  const links = linksInText(parsed.content,url).filter(link=>text.includes(link.label));
  return {title:title || compact(parsed.title), site, url, text, warning, ...(links.length ? {links} : {}), ...(warning ? {excerpt:true} : {}),
    ...(continued || partialResponse ? {knownIncomplete:true} : {}), ...(coverage ? {coverage} : {})};
}
