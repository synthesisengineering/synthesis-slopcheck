import { articleInput, articleRequest } from "../article-review.mjs";
import { callModel, modelCatalog } from "../model-api.mjs";

export const maxCharacters = 48000;
const maximumBytes = maxCharacters * 6 + 4096;
export const json = (body, status = 200) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});
export function providerSettings(env) {
  const provider = env.SLOPCHECK_REVIEW_PROVIDER || "openai";
  const catalog = Object.hasOwn(modelCatalog, provider) && modelCatalog[provider];
  const model = env.SLOPCHECK_REVIEW_MODEL || catalog?.defaultModel;
  if (!catalog || !catalog.models.some(m => m.id === model)) return null;
  return {provider, model, key:env.SLOPCHECK_REVIEW_KEY, label:catalog.name};
}
export function dailyLimit(value) {
  if (!value || !/^[1-9]\d*$/u.test(value)) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : 0;
}

// A single conditional write serializes admission across all public instances.
// One row rolls over at midnight UTC. No article, client identifier or IP is recorded.
export async function reserveDailyReview(database, day, limit) {
  if (!database || !Number.isSafeInteger(limit) || limit < 1) return false;
  const row = await database.prepare(
    "INSERT INTO review_quota (bucket, day, used) VALUES ('reviews', ?, 1) " +
    "ON CONFLICT(bucket) DO UPDATE SET day = excluded.day, " +
    "used = CASE WHEN review_quota.day < excluded.day THEN 1 ELSE review_quota.used + 1 END " +
    "WHERE review_quota.day < excluded.day OR (review_quota.day = excluded.day AND review_quota.used < ?) RETURNING used"
  ).bind(day,limit).first();
  return !!row;
}

async function readInput(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) throw new Error("Use JSON.");
  const stream = request.body?.getReader();
  if (!stream) throw new Error("Paste a draft.");
  let bytes = 0, text = "";
  const decoder = new TextDecoder("utf-8", {fatal:true});
  while (true) {
    const {done, value} = await stream.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maximumBytes) { await stream.cancel(); throw new RangeError(); }
    text += decoder.decode(value, {stream:true});
  }
  const raw = JSON.parse(text + decoder.decode());
  if (!raw || Object.keys(raw).some(k => !["draft","source","genre"].includes(k))) throw new Error("Unexpected input.");
  const input = articleInput(raw);
  if (input.draft.length + (input.source?.text.length || 0) + (input.source?.name.length || 0) > maxCharacters) throw new RangeError();
  return input;
}

export async function sponsoredReview(request, settings) {
  if (request.method !== "POST") return json({error:"Use POST to review a draft."},405);
  if (!settings || (!settings.key && !settings.generate) || !settings.reserve) return json({error:"Sponsored review is unavailable."},503);
  let input;
  try { input = await readInput(request); }
  catch (error) {
    return error instanceof RangeError ? json({error:"This draft exceeds the hosted length limit."},413)
      : json({error:"Provide a draft, a listed genre and, optionally, a named independent record."},400);
  }
  try {
    if (settings.verify && !(await settings.verify(request))) return json({error:"Please complete the browser check."},403);
    if (!(await settings.reserve())) return json({error:"Today's sponsored reviews have been used."},429);
  } catch { return json({error:"Review admission is unavailable. Try again later."},503); }
  // An upstream timeout can still be billable. Keep its slot. No automatic paid retry.
  try {
    const job = articleRequest(input);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(85000)]);
    const text = settings.generate ? await settings.generate(job,signal) : await callModel({
      ...job, provider:settings.provider, model:settings.model, apiKey:settings.key, fetcher:settings.fetcher, signal,
    });
    return json({text});
  } catch { return json({error:"The provider could not finish the review. Your draft is still in this tab."},502); }
}
