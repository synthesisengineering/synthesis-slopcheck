import ipaddr from "ipaddr.js";
import {extractArticle} from "./extract.mjs";
import {ImportProblem} from "./errors.mjs";

export const importLimit = 2 * 1024 * 1024;
const invalidAddress = "Use a public article link beginning with https:// or http://.";
export function isPublicAddress(address) {
  try { return ipaddr.process(address).range() === "unicast"; } catch { return false; }
}
export function checkedUrl(value, base) {
  let url;
  if (typeof value !== "string" || value.length > 4096) throw new ImportProblem(invalidAddress,400);
  try { url = new URL(value,base); } catch { throw new ImportProblem(invalidAddress,400); }
  const host = url.hostname.toLowerCase().replace(/\.$/,"");
  if (!["https:","http:"].includes(url.protocol) || url.port || url.username || url.password ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || ipaddr.isValid(host) ||
      /\.(?:test|localhost|local|internal|invalid|onion|arpa)$/.test(host)) throw new ImportProblem(invalidAddress,400);
  url.hostname = host;
  url.hash = "";
  return url;
}

export async function readBounded(body, maxBytes) {
  if (!body) throw new ImportProblem("The publisher returned an empty page.");
  const reader = body.getReader();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel();
        throw new ImportProblem("This page is too large to import. Paste the article text instead.",413);
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of parts) { bytes.set(chunk,offset); offset += chunk.length; }
  return bytes;
}

export async function previewArticle(value, fetchPublic, requestSignal) {
  let url = checkedUrl(value);
  const timeout = AbortSignal.timeout(14000);
  const signal = requestSignal ? AbortSignal.any([timeout,requestSignal]) : timeout;
  for (let hop = 0;hop <= 4;hop++) {
    const response = await fetchPublic(url,signal);
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("Location");
      if (!location || hop === 4) throw new ImportProblem("The publisher redirected too many times. Paste the article text.");
      url = checkedUrl(location,url);
      continue;
    }
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !/^\s*(text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type)) {
      await response.body?.cancel();
      throw new ImportProblem("The publisher did not return a publicly readable article. Paste your draft or a selection.");
    }
    if (Number(response.headers.get("content-length")) > importLimit) {
      await response.body?.cancel();
      throw new ImportProblem("This page is too large to import. Paste the article text instead.",413);
    }
    const bytes = await readBounded(response.body,importLimit);
    const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(type)?.[1] ||
      /<meta[^>]+charset\s*=\s*["']?([\w.-]+)/i.exec(new TextDecoder().decode(bytes.subarray(0,1024)))?.[1] || "utf-8";
    let decoder;
    try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
    return extractArticle(decoder.decode(bytes),url.href);
  }
}

export const pageHeaders = {Accept:"text/html, application/xhtml+xml", "User-Agent":"SlopCheck-Article-Preview/1.0"};
export async function importResponse(request, fetchPublic, verify) {
  const reply = (body,status=200) => Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  if (request.method !== "POST") return reply({error:"Use POST to preview an article."},405);
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return reply({error:"Provide an article link."},415);
  try {
    const bytes = await readBounded(request.body,8192);
    let data;
    try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new ImportProblem("Provide an article link.",400); }
    const url = checkedUrl(data?.url);
    if (verify && !(await verify(request))) return reply({error:"The browser check did not complete. You can retry or paste the article."},403);
    return reply(await previewArticle(url.href,fetchPublic,request.signal));
  } catch (error) {
    if (error instanceof ImportProblem) return reply({error:error.message},error.status);
    return reply({error:"The page could not be read in time. Paste the article or try its public link again."},422);
  }
}
