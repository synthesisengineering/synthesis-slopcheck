import { quotaStatement } from "./usage.mjs";
import { articleCharacterLimit, articleInput, articleRequest, articleSize } from "../article-review.mjs";
import { callModel, modelCatalog } from "../model-api.mjs";
import { ImportProblem } from "../article-input/errors.mjs";

export const maxCharacters = articleCharacterLimit;
export const fundingPauseSeconds = 300;
const maximumBytes = maxCharacters * 6 + 4096;
export const json = (body, status = 200) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});
export function fundingPauseResponse(fundingPausedUntil) {
  return json({code:"sponsor_funding_paused", fundingPausedUntil,
    error:"Sponsored reviews are paused because the provider reported a funding limit."},429);
}
export function providerSettings(env) {
  const provider = env.STORY_REVIEW_REVIEW_PROVIDER || "openai";
  const catalog = Object.hasOwn(modelCatalog, provider) && modelCatalog[provider];
  const model = env.STORY_REVIEW_REVIEW_MODEL || catalog?.defaultModel;
  if (!catalog || !catalog.models.some(m => m.id === model)) return null;
  return {provider, model, key:env.STORY_REVIEW_REVIEW_KEY, label:catalog.name, revision:env.STORY_REVIEW_REVIEW_REVISION};
}

export function reviewerIdentity(settings) {
  const generation = {maxOutputTokens:8192};
  if (settings.provider === "ollama") Object.assign(generation, {contextTokens:32768, temperature:0, think:false, format:"json"});
  if (settings.provider === "anthropic") Object.assign(generation, {thinking:"adaptive", apiVersion:"2026-10-21"});
  if (settings.revision) generation.operatorRevision = settings.revision;
  return {provider:settings.provider, model:settings.model, settings:generation};
}
// Admission is shared across all instances of each public site. No article or visitor identifier is stored.
export async function reserveDailyReview(database, day, limit, scope = "public") {
  if (!database || !Number.isSafeInteger(limit) || limit < 1) return false;
  const row = await database.prepare(quotaStatement("sqlite")).bind(scope,day,limit).first();
  return !!row;
}

export async function readReviewJson(request,byteLimit=maximumBytes) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) throw new Error("Use JSON.");
  const stream = request.body?.getReader();
  if (!stream) throw new Error("Paste a draft.");
  let bytes = 0, text = "";
  const decoder = new TextDecoder("utf-8", {fatal:true});
  while (true) {
    const {done, value} = await stream.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > byteLimit) { await stream.cancel(); throw new RangeError(); }
    text += decoder.decode(value, {stream:true});
  }
  return JSON.parse(text + decoder.decode());
}

export async function readArticleInput(request) {
  const raw = await readReviewJson(request);
  if (!raw || Object.keys(raw).some(k => !["draft","source","sources","genre","assignment","question","excerpt","coverage"].includes(k))) throw new Error("Unexpected input.");
  const input = articleInput(raw);
  if (articleSize(input) > maxCharacters) throw new RangeError();
  return input;
}

export function generateReading(settings, job, signal) {
  return settings.generate ? settings.generate(job,signal) : callModel({
    ...job, provider:settings.provider, model:settings.model, apiKey:settings.key, fetcher:settings.fetcher, signal,
  });
}

export async function sponsoredReview(request, settings) {
  if (request.method !== "POST") return json({error:"Use POST to review a draft."},405);
  if (!settings || (!settings.key && !settings.generate) || !settings.reserve) return json({error:"Sponsored review is unavailable."},503);
  let input;
  try { input = await readArticleInput(request); }
  catch (error) {
    return error instanceof RangeError ? json({error:"This draft exceeds the hosted length limit."},413)
      : json({error:"Provide a draft, a listed genre and, optionally, a named independent record."},400);
  }
  const sourceReceipt = request.headers.get("X-SlopCheck-Article-Source");
  try {
    if (settings.verify && !(await settings.verify(request))) return json({error:"Please complete the browser check."},403);
    if (sourceReceipt !== null) {
      if (!settings.authorizeSource) throw new ImportProblem("publisher_receipt_expired",409);
      const current = await settings.authorizeSource(sourceReceipt,{provider:settings.provider,model:settings.model},request.signal);
      if (current.excerpt) input.excerpt = true;
    }
    if (!(await settings.reserve())) return json({code:"daily_allowance_exhausted",error:"Today's sponsored reviews have been used."},429);
  } catch (error) {
    if (error instanceof ImportProblem) return json({error:error.message,code:error.code},error.status);
    return json({error:"Review admission is unavailable. Try again later."},503);
  }
  // An upstream timeout can still be billable. Keep its slot. No automatic paid retry.
  const deadline = AbortSignal.timeout(settings.timeoutMs ?? 85000);
  try {
    const job = articleRequest(input);
    const signal = AbortSignal.any([request.signal, deadline]);
    const text = await generateReading(settings,job,signal);
    const reviewer = reviewerIdentity(settings);
    const result = {text, reviewer};
    if (settings.issueSaveReceipt && sourceReceipt === null) {
      // Optional private storage can be unavailable while the editorial reading succeeds.
      try { result.saveReceipt = await settings.issueSaveReceipt(input, text, reviewer); } catch { /* No receipt grants a save. */ }
    }
    return json(result);
  } catch (error) {
    if (deadline.aborted) return json({error:"The provider ran out of time. Your draft is still in this tab."},504);
    if (settings.provider === "openai" && error?.status === 429 && error.fundingDenied) {
      const until = new Date(Date.now() + fundingPauseSeconds * 1000).toISOString();
      try { await settings.rememberFundingPause?.(until); }
      catch { /* A failed advisory write cannot change the provider's confirmed denial. */ }
      return fundingPauseResponse(until);
    }
    if (error?.status === 429) return json({code:"reviewer_busy",error:"The provider cannot accept this review right now."},429);
    return json({error:"The provider could not finish the review. Your draft is still in this tab."},502);
  }
}
