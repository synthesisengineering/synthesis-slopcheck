import { currentSettingName } from "./installation-settings.mjs";
import { readBounded } from "../article-input/import.mjs";
import { ImportProblem } from "../article-input/errors.mjs";
import { validSourceRequest, validSourceResult } from "./article-source-protocol.mjs";

const maxResultBytes = 1024 * 1024;
const maxTokenBytes = 16384;
const unavailable = () => new ImportProblem("publisher_unavailable",503);

async function discard(response) {
  try { await response.body?.cancel(); } catch { /* Preserve the classification of the response. */ }
}

async function serviceToken(auth, env, signal, metadataFetch) {
  if (auth.type === "bearer-env") {
    const value = env[currentSettingName(auth.env)];
    if (typeof value !== "string" || value.trim() !== value || /\s/u.test(value) || value.length < 32 ||
        value.length > maxTokenBytes || value === env.STORY_REVIEW_REVIEW_KEY ||
        value === env.STORY_REVIEW_API_TOKEN || value === env.STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET) {
      throw unavailable();
    }
    return value;
  }
  const metadata = new URL("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity");
  metadata.searchParams.set("audience",auth.audience);
  const response = await metadataFetch(metadata,{headers:{"Metadata-Flavor":"Google"},redirect:"error",signal});
  if (!response.ok || response.headers.get("Metadata-Flavor") !== "Google") {
    await discard(response);
    throw unavailable();
  }
  const token = new TextDecoder().decode(await readBounded(response.body,maxTokenBytes)).trim();
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(token)) throw unavailable();
  return token;
}

export function createSourceClient(adapter, {env, fetcher=fetch, metadataFetch=fetch}) {
  let active = 0;
  return async function requestSource(payload, callerSignal) {
    if (!adapter.enabled || active >= 4 || !validSourceRequest(payload)) throw unavailable();
    active++;
    let body;
    try {
      const deadline = AbortSignal.timeout(8000);
      const signal = callerSignal ? AbortSignal.any([callerSignal,deadline]) : deadline;
      const token = await serviceToken(adapter.auth,env,signal,metadataFetch);
      const response = await fetcher(adapter.endpoint,{
        method:"POST", redirect:"error", credentials:"omit", signal,
        headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json"},
        body:JSON.stringify(payload)
      });
      if (response.status !== 200 || !/^application\/json\s*(?:;|$)/i.test(response.headers.get("Content-Type") || "") ||
          Number(response.headers.get("Content-Length")) > maxResultBytes) {
        await discard(response);
        throw unavailable();
      }
      body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readBounded(response.body,maxResultBytes)));
      if (!validSourceResult(body) || body.adapterVersion !== adapter.version) throw unavailable();
    } catch {
      // Adapter errors can contain subscriber URLs, upstream credentials or article text.
      throw unavailable();
    } finally {
      active--;
    }
    if (body.status === "ok") return body;
    if (body.status === "unavailable") throw unavailable();
    // Keep the publisher's decision for private diagnostics, outside the browser response.
    throw Object.assign(new ImportProblem("publisher_access",403),{sourceOutcome:body.status});
  };
}
