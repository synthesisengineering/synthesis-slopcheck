import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import { readArticle } from "../article-review.mjs";
import { UnreadableReview } from "../writer-review.mjs";
import { reviewMetadata, reviewInput, inputDigest, serializeReview, sha256 } from "../review-contract.mjs";
import { readReviewJson } from "./sponsored-review.mjs";

const schemaNames = ["review-input", "review-result", "review-meta", "review-error", "openapi"];
export const schemas = Object.fromEntries(await Promise.all(schemaNames.map(async name => {
  const file = new URL("./schema/" + name + ".json", import.meta.url);
  return [name, JSON.parse(await readFile(file, "utf8"))];
})));
const validator = new Ajv2020();
const validateInput = validator.compile(schemas["review-input"]);
const validateResult = validator.compile(schemas["review-result"]);
const digest = value => createHash("sha256").update(value).digest();

const error = (status, code, message, attempt = "not-started", retryable = false) =>
  ({status, body:{error:{code, message, retryable, attempt}}});
const busy = () => error(429, "busy", "All review slots are occupied. Try this operation again.", "not-started", true);
const uncertain = () => error(502, "provider_indeterminate", "The model may have received this request. Inspect the operator’s records before authorizing another attempt.", "unknown");
const unavailable = () => error(503, "state_unavailable", "Review admission is unavailable. Retry with the same operation key.", "not-started", true);
const inProgress = () => error(409, "in_progress", "This operation is still running. Retry with the same key to retrieve its result.", "unknown", true);

function send(outcome) {
  const headers = {"Cache-Control":"no-store"};
  if (outcome.status === 401) headers["WWW-Authenticate"] = 'Bearer realm="SlopCheck"';
  if (outcome.body?.error?.code === "busy" || outcome.body?.error?.code === "in_progress") headers["Retry-After"] = "2";
  if (outcome.body?.error?.code === "quota_exceeded") {
    headers["Retry-After"] = String(Math.ceil((86400000 - Date.now() % 86400000) / 1000));
  }
  return Response.json(outcome.body, {status:outcome.status, headers});
}

// Config and credential selection belong to the operator. Notifications and logs never contain inputs.
export function machineService(settings) {
  const tokenHash = settings && digest(settings.token);
  const meta = settings && reviewMetadata(settings.reviewer);
  const limit = settings?.maxConcurrent ?? 4;
  const timeout = settings?.timeoutMs ?? 85000;
  let active = 0;
  return async function handle(request) {
    if (!settings) return send(error(404, "not_available", "Machine reviews are disabled on this site."));
    const auth = request.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ") || !timingSafeEqual(digest(auth.slice(7)),tokenHash)) {
      return send(error(401,"unauthorized","Supply the installation’s service token."));
    }
    const path = new URL(request.url).pathname;
    const metadata = await meta;
    if (path === "/v1/reviews/meta" && request.method === "GET") return send({status:200, body:metadata});
    if (path.startsWith("/v1/schema/") && request.method === "GET") {
      const name = schemaNames.find(n => path === "/v1/schema/" + n + ".json");
      if (name) return send({status:200, body:schemas[name]});
    }
    if (path !== "/v1/reviews") return send(error(404,"not_found","Unknown review resource."));
    if (request.method !== "POST") return send(error(405,"method","Submit a draft with POST."));
    const expected = request.headers.get("X-SlopCheck-Review-Fingerprint");
    if (expected !== null && expected !== metadata.fingerprint) {
      return send(error(412,"configuration_changed","The active reviewer or rubric changed."));
    }
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return send(error(415,"content_type","Use application/json."));
    }
    const key = request.headers.get("Idempotency-Key");
    if (key !== null && !/^[A-Za-z0-9._:-]{1,200}$/.test(key)) {
      return send(error(400,"invalid_key","Use an operation key of 1–200 letters, numbers, periods, underscores, colons or hyphens."));
    }
    let input;
    try {
      const raw = await readReviewJson(request);
      input = reviewInput(raw);
      if (!validateInput(raw)) throw new TypeError();
    } catch (e) {
      return send(e instanceof RangeError ? error(413, "input_too_large", "The input exceeds the review size limit.")
        : error(400, "invalid_input", "Supply a draft ID and text, a listed genre, and an optional assignment or named independent source."));
    }

    let fingerprint;
    if (key) {
      fingerprint = await sha256(JSON.stringify([input.draftId, await inputDigest(input), metadata.fingerprint]));
      let existing;
      try { existing = await settings.store.claim(key, fingerprint); }
      catch { return send(unavailable()); }
      if (!existing.acquired) {
        if (!existing.fingerprint) return send(busy());
        if (existing.fingerprint !== fingerprint) {
          return send(error(409,"idempotency_conflict","This operation key identifies a different draft, input or reviewing configuration."));
        }
        if (existing.result) return send(existing.result);
        return send(Date.now() - existing.created > timeout + 30000 ? uncertain() : inProgress());
      }
    }

    // Release a receipt only when it is certain that no provider call was made.
    async function beforeCall(outcome) {
      if (key) {
        try { await settings.store.release(key, fingerprint); }
        catch { return send(unavailable()); }
      }
      return send(outcome);
    }
    if (active >= limit) return beforeCall(busy());
    active++;
    try {
      try {
        if (!(await settings.reserve())) return beforeCall(error(429,"quota_exceeded","The installation’s daily review allowance has been reached.","not-started",true));
      } catch { return beforeCall(unavailable()); }
      // A lost HTTP connection must not discard a keyed review that can still be delivered.
      const deadline = AbortSignal.timeout(timeout);
      const signal = key ? deadline : AbortSignal.any([request.signal,deadline]);
      let outcome;
      try {
        const reading = await readArticle(input, job => settings.generate(job, signal));
        const body = await serializeReview(input, reading, settings.reviewer);
        if (!validateResult(body)) throw new UnreadableReview("The result does not conform to the review schema.");
        outcome = {status:200, body};
      } catch (e) {
        outcome = e instanceof UnreadableReview
          ? error(422,"invalid_provider_review","The provider response could not yield five anchored ratings.", "used")
          : uncertain();
      }
      if (key) {
        try { await settings.store.complete(key, fingerprint, outcome); }
        catch { return send(error(503,"receipt_unavailable","The provider call finished, but its receipt could not be confirmed. Reconcile this key before another attempt.","unknown")); }
      }
      return send(outcome);
    } finally { active--; }
  };
}
