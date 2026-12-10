import { installationSettings } from "./installation-settings.mjs";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { checkedUrl } from "../article-input/import.mjs";
import { ImportProblem } from "../article-input/errors.mjs";
import { checkedCoverage } from "../article-coverage.mjs";
import { reportingLink } from "../reporting-sources.mjs";
import { createSourceClient } from "./article-source-client.mjs";
import { validSourceInstallation } from "./article-source-protocol.mjs";

const routingError = () => new Error("Check the article-source manifest. Each publisher host and story path must have a single owner.");
const unavailable = () => new ImportProblem("publisher_unavailable",503);
const expired = () => new ImportProblem("publisher_receipt_expired",409);
const maxAge = 60 * 60 * 1000;

function publisherHost(value) {
  const host = value.toLowerCase().replace(/\.$/u,"");
  try {
    if (checkedUrl("https://"+host+"/").hostname === host) return host;
  } catch { /* Report a configuration problem without echoing private input. */ }
  throw routingError();
}

function pathPrefix(value) {
  if (!value.startsWith("/") || /[%\\?#\u0000-\u001f\u007f]/u.test(value) || value.includes("//") ||
      value.split("/").some(piece => piece === "." || piece === "..")) throw routingError();
  return value.length > 1 ? value.replace(/\/$/u,"") : value;
}
function owns(prefix,path) {
  return prefix === "/" || path === prefix || path.startsWith(prefix+"/");
}
function serviceUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw routingError(); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw routingError();
  return url.href;
}

// Editions can share a hostname, headline, or even a path with different query parameters.
// Only non-editorial campaign parameters are ignored when comparing two story addresses.
function editionAddress(url) {
  const copy = new URL(url);
  copy.protocol = "https:";
  for (const name of [...copy.searchParams.keys()]) {
    if (/^(?:utm_[a-z0-9_]+|gclid|fbclid)$/iu.test(name)) copy.searchParams.delete(name);
  }
  return copy.href;
}

function sourceRoutes(manifest,options) {
  const hosts = new Map();
  const ids = new Set();
  for (const entry of manifest.adapters) {
    if (ids.has(entry.id)) throw routingError();
    ids.add(entry.id);
    const adapter = {...entry, endpoint:serviceUrl(entry.endpoint), enabled:entry.enabled !== false};
    if (entry.auth.type === "google-id-token") serviceUrl(entry.auth.audience);
    adapter.call = createSourceClient(adapter,options);
    const prefixes = (entry.pathPrefixes?.length ? entry.pathPrefixes : ["/"]).map(pathPrefix);
    for (const name of entry.hosts) {
      const host = publisherHost(name);
      const entries = hosts.get(host) || [];
      for (const prefix of prefixes) {
        if (entries.some(prior => owns(prior.prefix,prefix) || owns(prefix,prior.prefix))) throw routingError();
        entries.push({prefix,adapter});
      }
      hosts.set(host,entries);
    }
  }
  return function match(url) {
    const entries = hosts.get(url.hostname);
    if (!entries) return null;
    // A path whose segment boundaries are unclear cannot be treated as outside an owned route.
    let path;
    try { path = decodeURIComponent(url.pathname); } catch { throw new ImportProblem("invalid_link",400); }
    if (/%(?:2f|5c|25)/iu.test(url.pathname) || /[\\\u0000-\u001f\u007f]/u.test(path)) {
      throw new ImportProblem("invalid_link",400);
    }
    return entries.find(rule => owns(rule.prefix,path))?.adapter || null;
  };
}

function verifiedPrincipal(adapter,identity) {
  if (adapter.identity === "none") return null;
  if (!identity || !["iap","google"].includes(identity.authority) || typeof identity.subject !== "string" ||
      !identity.subject.trim() || identity.subject.length > 256) throw new ImportProblem("publisher_access",403);
  return {authority:identity.authority,subject:identity.subject};
}

function digestArticle(article) {
  // JSON object property order can change between responses. The order of the story blocks cannot.
  // The publisher can add a verified alias without changing the edition a reporter is editing.
  const {alternateUrls, ...edition} = article;
  const ordered = JSON.stringify(edition,(_key,value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
  });
  return createHash("sha256").update(ordered).digest("base64url");
}
function editorialText(blocks) {
  const paragraphs = [];
  let previousList = false;
  for (const {kind,text} of blocks) {
    if (kind === "list-item") {
      const item = /^\s*(?:[-*•]|\d+[.)])\s/u.test(text) ? text : "• "+text;
      if (previousList) paragraphs[paragraphs.length-1] += "\n"+item;
      else paragraphs.push(item);
      previousList = true;
    } else {
      paragraphs.push(kind === "caption" && !/^\s*(?:(?:photo|image|video) )?caption\s*:/iu.test(text)
        ? "Caption: "+text : text);
      previousList = false;
    }
  }
  return paragraphs.join("\n\n");
}
function receiptKey(env) {
  const secret = env.STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET || "";
  const key = Buffer.from(secret,"base64url");
  if (key.length !== 32 || key.toString("base64url") !== secret ||
      [env.STORY_REVIEW_AUTH_SESSION_SECRET,env.STORY_REVIEW_HISTORY_RECEIPT_SECRET,env.STORY_REVIEW_API_TOKEN,env.STORY_REVIEW_REVIEW_KEY].includes(secret)) {
    throw new Error("Configure an independent 32-byte base64url STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET on every editor replica.");
  }
  return key;
}

export function articleSources(manifest,{env=installationSettings(process.env),now=Date.now,fetcher=fetch,metadataFetch=fetch}={}) {
  if (!validSourceInstallation(manifest)) throw routingError();
  if (!manifest.adapters.length) return null;
  const match = sourceRoutes(manifest,{env,fetcher,metadataFetch});
  const key = receiptKey(env);
  const mac = (scope,value) => createHmac("sha256",key).update(scope).update("\0").update(value).digest("base64url");
  function seal(data) {
    const encoded = Buffer.from(JSON.stringify(data)).toString("base64url");
    return encoded+"."+mac("receipt",encoded);
  }
  function open(receipt) {
    if (typeof receipt !== "string" || receipt.length > 8192 || !/^[\w-]+\.[\w-]{43}$/u.test(receipt)) throw expired();
    const [encoded,tag] = receipt.split(".");
    if (!timingSafeEqual(Buffer.from(tag),Buffer.from(mac("receipt",encoded)))) throw expired();
    const data = JSON.parse(Buffer.from(encoded,"base64url").toString("utf8"));
    if (data.expires <= now()) throw expired();
    return data;
  }

  async function retrieve(adapter,url,principal,reviewer,signal) {
    const request = {version:1,adapterVersion:adapter.version,purpose:reviewer?"review":"preview",url:url.href,principal};
    if (reviewer) request.reviewer = {provider:reviewer.provider,model:reviewer.model};
    const result = await adapter.call(request,signal);
    try {
      const article = result.article;
      const canonical = checkedUrl(article.canonicalUrl);
      if (canonical.protocol !== "https:" || match(canonical) !== adapter || !article.title.trim() ||
          article.blocks.some(block => !block.text.trim()) || (article.completeness === "complete" && article.missing?.length)) throw unavailable();
      if ([article.publishedAt,article.updatedAt].some(value=>value && !Number.isFinite(Date.parse(value)))) throw unavailable();
      const alternates = (article.alternateUrls || []).map(value=>checkedUrl(value));
      if (alternates.some(link=>match(link) !== adapter) ||
          ![canonical,...alternates].some(link=>editionAddress(link)===editionAddress(url))) throw unavailable();
      article.canonicalUrl = canonical.href;
      if (article.coverage) article.coverage = checkedCoverage(article.coverage);
      if (article.links) {
        const visibleText = article.blocks.map(block=>block.text.trim().replace(/\s+/gu," ")).join("\n");
        const links = article.links.map(({url,label})=>reportingLink(url,label,canonical.href))
          .filter(link=>link && visibleText.includes(link.label));
        if (links.length) article.links = links;
        else delete article.links;
      }
      return result;
    } catch { throw unavailable(); }
  }

  async function preview(url,identity,signal) {
    const adapter = match(url);
    if (!adapter) return null;
    if (!adapter.enabled) throw unavailable();
    const principal = verifiedPrincipal(adapter,identity);
    const {article,rights} = await retrieve(adapter,url,principal,null,signal);
    const {canonicalUrl,alternateUrls,title,blocks,coverage,completeness,missing,links,...edition} = article;
    const editionHash = digestArticle(article);
    const reader = mac("reader",JSON.stringify(principal));
    const editionFingerprint = mac("edition",JSON.stringify([adapter.id,adapter.version,reader,editionHash]));
    const receipt = seal({id:adapter.id,version:adapter.version,url:url.href,edition:editionHash,
      principal:reader,expires:now()+maxAge});
    const incomplete = completeness !== "complete";
    const warning = completeness === "partial" ? "The publisher supplied part of this edition."
      : incomplete ? "The publisher could not confirm the ending of this edition." : "";
    return {title,site:article.publication || url.hostname,url:canonicalUrl,text:editorialText(blocks),
      warning,...(incomplete ? {excerpt:true} : {}),...(completeness==="partial" ? {knownIncomplete:true} : {}),
      ...(links ? {links} : {}),...(coverage ? {coverage} : {}),publisher:{id:adapter.id,version:adapter.version,...edition,completeness,
        ...(missing?.length ? {missing} : {}),...rights,editionFingerprint,receipt}};
  }

  async function authorizeReview(receipt,identity,reviewer,signal) {
    const saved = open(receipt);
    const url = checkedUrl(saved.url);
    const adapter = match(url);
    if (!adapter || !adapter.enabled || saved.id !== adapter.id || saved.version !== adapter.version) throw expired();
    const principal = verifiedPrincipal(adapter,identity);
    if (saved.principal !== mac("reader",JSON.stringify(principal))) throw new ImportProblem("publisher_access",403);
    const {article,rights} = await retrieve(adapter,url,principal,reviewer,signal);
    if (!rights.reviewers.some(rule=>rule.provider===reviewer.provider && (rule.model==="*" || rule.model===reviewer.model))) {
      throw new ImportProblem("publisher_reviewer_denied",403);
    }
    if (saved.edition !== digestArticle(article)) throw new ImportProblem("publisher_changed",409);
    return {excerpt:article.completeness !== "complete"};
  }
  return {preview,authorizeReview,enabled:manifest.adapters.some(adapter=>adapter.enabled !== false)};
}

export async function readArticleSources(env) {
  const file = env.STORY_REVIEW_ARTICLE_SOURCES;
  if (!file) return null;
  return articleSources(JSON.parse(await readFile(file,"utf8")),{env});
}
