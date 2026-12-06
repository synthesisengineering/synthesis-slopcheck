import ipaddr from "ipaddr.js";
import {extractArticle, htmlAccessCode, textAccessCode} from "./extract.mjs";
import {ImportProblem} from "./errors.mjs";

export const importLimit = 2 * 1024 * 1024;
export function isPublicAddress(address) {
  try { return ipaddr.process(address).range() === "unicast"; } catch { return false; }
}
export function checkedUrl(value, base) {
  let url;
  if (typeof value !== "string" || value.length > 4096) throw new ImportProblem("invalid_link",400);
  try { url = new URL(value,base); } catch { throw new ImportProblem("invalid_link",400); }
  const host = url.hostname.toLowerCase().replace(/\.$/,"");
  if (!["https:","http:"].includes(url.protocol) || url.port || url.username || url.password ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || ipaddr.isValid(host) ||
      /\.(?:test|localhost|local|internal|invalid|onion|arpa)$/.test(host)) throw new ImportProblem("invalid_link",400);
  url.hostname = host;
  url.hash = "";
  return url;
}

export async function readBounded(body, maxBytes) {
  if (!body) throw new ImportProblem("unreadable");
  const reader = body.getReader();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxBytes) {
        await reader.cancel().catch(()=>{});
        throw new ImportProblem("unsupported",413,"This page is too large to import. Paste the article text instead.");
      }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of parts) { bytes.set(chunk,offset); offset += chunk.length; }
  return bytes;
}

// A broken stream can reject cancellation after we already know the HTTP
// status or declared size. Keep the evidence the response headers supplied.
async function discard(response) {
  await response.body?.cancel().catch(()=>{});
}

async function readPage(response,type,limit=importLimit) {
  if (Number(response.headers.get("content-length")) > limit) {
    await discard(response);
    throw new ImportProblem("unsupported",413,"This page is too large to import. Paste the article text instead.");
  }
  let bytes;
  try { bytes = await readBounded(response.body,limit); }
  catch (error) {
    if (error instanceof ImportProblem) throw error;
    throw new ImportProblem("temporary");
  }
  const charset = /charset\s*=\s*["']?([\w.-]+)/i.exec(type)?.[1] ||
    /<meta[^>]+charset\s*=\s*["']?([\w.-]+)/i.exec(new TextDecoder().decode(bytes.subarray(0,1024)))?.[1] || "utf-8";
  let decoder;
  try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
  return decoder.decode(bytes);
}

async function publisherProblem(response,type,html) {
  const status = response.status;
  if ([401,402,403,451].includes(status)) {
    if (html || /^\s*text\/plain\s*(?:;|$)/i.test(type)) {
      try {
        // Classify the notice only. A refusal never yields article text.
        const notice = await readPage(response,type,64*1024);
        const code = html ? htmlAccessCode(notice) : textAccessCode(notice);
        if (code) return new ImportProblem(code);
      } catch { /* The HTTP refusal remains known if its notice cannot be read. */ }
    } else await discard(response);
    return new ImportProblem("refused");
  }
  await discard(response);
  if (status === 404 || status === 410) return new ImportProblem("missing");
  if (status === 408 || status === 425 || status === 429 || status >= 500) return new ImportProblem("temporary");
  return new ImportProblem("unreadable");
}

export async function previewArticle(value, fetchPublic, requestSignal, resolvePublisher) {
  let url = checkedUrl(value);
  const timeout = AbortSignal.timeout(14000);
  const signal = requestSignal ? AbortSignal.any([timeout,requestSignal]) : timeout;
  for (let hop = 0;hop <= 4;hop++) {
    if (resolvePublisher) {
      const owned = await resolvePublisher(url,signal);
      if (owned !== null) return owned;
    }
    let response;
    try { response = await fetchPublic(url,signal); }
    catch (error) {
      if (error instanceof ImportProblem) throw error;
      throw new ImportProblem("temporary");
    }
    if ([301,302,303,307,308].includes(response.status)) {
      await discard(response);
      const location = response.headers.get("Location");
      if (!location || hop === 4) throw new ImportProblem("unreadable",422,"Synthesis Story Review could not follow the publisher’s redirects. Paste the article text.");
      url = checkedUrl(location,url);
      continue;
    }
    const type = response.headers.get("content-type") || "";
    const html = /^\s*(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type);
    if (!response.ok) throw await publisherProblem(response,type,html);
    if (!html) {
      await discard(response);
      throw new ImportProblem("unsupported");
    }
    return extractArticle(await readPage(response,type),url.href,response.status === 206 || response.headers.has("Content-Range"));
  }
}

export const pageHeaders = {Accept:"text/html, application/xhtml+xml", "User-Agent":"SlopCheck-Article-Preview/1.0"};
export async function importResponse(request, fetchPublic, verify, resolvePublisher) {
  const reply = (body,status=200) => Response.json(body,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  try {
    if (request.method !== "POST") throw new ImportProblem("invalid_link",405,"Use POST to preview an article.");
    if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) throw new ImportProblem("invalid_link",415,"Provide an article link.");
    let data;
    try { data = JSON.parse(new TextDecoder().decode(await readBounded(request.body,8192))); }
    catch (error) { throw new ImportProblem("invalid_link",error?.status === 413 ? 413 : 400,"Provide an article link."); }
    const url = checkedUrl(data?.url);
    if (verify) {
      let verified;
      try { verified = await verify(request); } catch { /* The publisher has not been contacted. */ }
      if (!verified) throw new ImportProblem("browser_check",403);
    }
    return reply(await previewArticle(url.href,fetchPublic,request.signal,resolvePublisher));
  } catch (error) {
    const problem = error instanceof ImportProblem ? error : new ImportProblem("unreadable");
    return reply({error:problem.message,code:problem.code},problem.status);
  }
}
