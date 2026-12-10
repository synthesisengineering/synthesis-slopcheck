// Cloudflare Pages integrations proxy. For the journalist's sponsored article
// review see /api/review. This handler checks the allowed model, input size,
// caller admission and estimated daily budget. KV holds expiring usage counts.

import { installationSettings } from "../../../hosting/installation-settings.mjs";
import { hashIp, utcDateKey } from "./_lib/ip-hash.js";
import { verifyTurnstile } from "./_lib/turnstile.js";
import {
  callProvider,
  ALLOWED_MODELS_DEFAULT,
  ESTIMATED_COST_CENTS,
  jsonResponse,
} from "./_lib/providers.js";

export async function onRequestPost(context) {
  const { request, env: bindings } = context;
  let env;
  try {
    env = installationSettings(bindings);
  } catch (error) {
    console.error(error.message);
    return jsonResponse({error:"The hosted review service is not configured."},503);
  }

  // Required bindings: KV namespace `STORY_REVIEW_KV`, secrets `IP_HASH_SALT`,
  // `TURNSTILE_SECRET_KEY`, `STORY_REVIEW_ANTHROPIC_KEY`, `STORY_REVIEW_OPENAI_KEY`,
  // `STORY_REVIEW_GOOGLE_KEY`. Env vars: `PER_IP_DAILY_LIMIT`, `GLOBAL_DAILY_BUDGET_USD`,
  // `MAX_USER_CONTENT_CHARS`, `ALLOWED_MODELS` (comma-separated).
  if (!env.STORY_REVIEW_KV) {
    return jsonResponse({ error: "Hosted tier KV binding missing." }, 500);
  }

  const perIpDailyLimit = parseInt(env.PER_IP_DAILY_LIMIT || "5", 10);
  const globalDailyBudgetCents = Math.round(
    parseFloat(env.GLOBAL_DAILY_BUDGET_USD || "25") * 100
  );
  // Cap on the USER'S CONTENT length (the pasted article/document), not on the
  // full assembled prompt. The methodology added to the system prompt is large
  // (~300K chars) and should not eat into the user's budget.
  const maxUserContentChars = parseInt(env.MAX_USER_CONTENT_CHARS || "200000", 10);
  const allowedModels = (env.ALLOWED_MODELS
    ? env.ALLOWED_MODELS.split(",").map((s) => s.trim())
    : ALLOWED_MODELS_DEFAULT
  ).filter(Boolean);

  // Parse body.
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }
  const { provider, model, systemPrompt, userPrompt, maxTokens, userContent } = body || {};
  if (!provider || !model || !systemPrompt || !userPrompt) {
    return jsonResponse(
      { error: "provider, model, systemPrompt, userPrompt required." },
      400
    );
  }

  // L7 — Turnstile verification (with internal-proxy bypass for trusted Workers
  //       like the email-in Worker which can't produce a Turnstile token).
  const turnstileToken = request.headers.get("X-Turnstile-Token") || "";
  const internalProxyHeader = request.headers.get("X-Internal-Proxy-Key") || "";
  const remoteIp =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For") ||
    "";
  const internalProxyOk =
    env.INTERNAL_PROXY_KEY &&
    internalProxyHeader &&
    internalProxyHeader === env.INTERNAL_PROXY_KEY;
  if (env.TURNSTILE_SECRET_KEY && !internalProxyOk) {
    const ts = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY, remoteIp);
    if (!ts.ok) {
      return jsonResponse(
        { error: `Bot check failed (${ts.reason}). Refresh and try again.` },
        403
      );
    }
  }

  // Enforce the installation's model allowlist.
  if (!allowedModels.includes(model)) {
    return jsonResponse(
      {
        error:
          "Model not available on the hosted tier. Bring your own API key for frontier models.",
        allowed: allowedModels,
      },
      400
    );
  }

  // L5 — input size cap. Measures the USER'S CONTENT only (not the assembled
  // methodology prompt). If userContent isn't provided, fall back to a generous
  // bound on userPrompt for backwards compatibility.
  const userContentLength = typeof userContent === "string"
    ? userContent.length
    : (userPrompt || "").length;
  if (userContentLength > maxUserContentChars) {
    return jsonResponse(
      {
        error: `Document is ${userContentLength.toLocaleString()} characters; hosted-tier cap is ${maxUserContentChars.toLocaleString()}. Bring your own API key for longer documents, or install the skills locally.`,
        chars: userContentLength,
        max: maxUserContentChars,
      },
      413
    );
  }

  // Daily budget stop and per-network counter. Both keyed by UTC day.
  const today = utcDateKey();
  const killSwitchKey = `killswitch:${today}`;
  const budgetKey = `budget:${today}`;

  const killSwitch = await env.STORY_REVIEW_KV.get(killSwitchKey);
  if (killSwitch === "1") {
    return jsonResponse(
      {
        error:
          "Today's community budget is spent. Bring your own API key to continue, or come back tomorrow.",
      },
      429
    );
  }

  const hashedIp = await hashIp(remoteIp, env.IP_HASH_SALT);
  const rlKey = `rl:${hashedIp}:${today}`;
  const rlRaw = await env.STORY_REVIEW_KV.get(rlKey);
  const rlCount = rlRaw ? parseInt(rlRaw, 10) : 0;
  if (rlCount >= perIpDailyLimit) {
    return jsonResponse(
      {
        error: `This network has used its ${perIpDailyLimit} free provider requests for the UTC day.`,
      },
      429
    );
  }

  // Proxy to the chosen provider using the dedicated slopcheck key.
  let providerText;
  try {
    providerText = await callProvider({
      provider,
      env,
      model,
      systemPrompt,
      userPrompt,
      maxTokens,
    });
  } catch (e) {
    return jsonResponse({ error: e.message }, 502);
  }

  // Update counters. The TTL is 90,000 sec (~25h) so the keys self-expire
  // shortly after the UTC day rolls over.
  const TTL_SECONDS = 90000;
  await env.STORY_REVIEW_KV.put(rlKey, String(rlCount + 1), { expirationTtl: TTL_SECONDS });

  const costCents = ESTIMATED_COST_CENTS[model] || 10;
  const budgetRaw = await env.STORY_REVIEW_KV.get(budgetKey);
  const budgetSoFar = budgetRaw ? parseInt(budgetRaw, 10) : 0;
  const newBudget = budgetSoFar + costCents;
  await env.STORY_REVIEW_KV.put(budgetKey, String(newBudget), { expirationTtl: TTL_SECONDS });

  // Stop additional requests when the estimate reaches the configured threshold.
  if (newBudget >= Math.round(globalDailyBudgetCents * 0.95)) {
    await env.STORY_REVIEW_KV.put(killSwitchKey, "1", { expirationTtl: TTL_SECONDS });
  }

  return jsonResponse({ text: providerText });
}

// Reject anything other than POST.
export async function onRequest(context) {
  if (context.request.method === "POST") return onRequestPost(context);
  return jsonResponse({ error: "POST only." }, 405);
}
