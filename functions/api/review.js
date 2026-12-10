import { installationSettings } from "../../hosting/installation-settings.mjs";
import { providerSettings, maxCharacters, json, reserveDailyReview, sponsoredReview, fundingPauseResponse, fundingPauseSeconds } from "../../hosting/sponsored-review.mjs";
import { dailyLimit, validScope, reviewAllowance, utcDay } from "../../hosting/usage.mjs";
import { verifyTurnstile } from "./hosted/_lib/turnstile.js";

async function currentFundingPause(kv, key) {
  try {
    const value = await kv?.get(key);
    if (typeof value !== "string") return;
    const expiry = Date.parse(value), now = Date.now();
    if (expiry > now && expiry <= now + fundingPauseSeconds * 1000 && new Date(expiry).toISOString() === value) return value;
  } catch { /* Review accounting still runs when the advisory store is unavailable. */ }
}

export async function onRequest({request, env: bindings}) {
  let env;
  try {
    env = installationSettings(bindings);
  } catch (error) {
    console.error(error.message);
    return json({error:"The public review service is not configured."},503);
  }
  const settings = providerSettings(env);
  const limit = dailyLimit(env.STORY_REVIEW_DAILY_LIMIT);
  const scope = env.STORY_REVIEW_USAGE_SCOPE ?? "public";
  if (!settings?.key || !validScope(scope) || !limit || !env.STORY_REVIEW_REVIEW_DB || !env.TURNSTILE_SECRET_KEY || !env.STORY_REVIEW_SITE_KEY) {
    return json({error:"The public review service is not configured."},503);
  }
  const kv = settings.provider === "openai" ? env.STORY_REVIEW_KV : undefined;
  const key = "sponsored-funding:" + scope + ":" + settings.provider;
  if (request.method === "GET") {
    const readUsed = async day => {
      const row = await env.STORY_REVIEW_REVIEW_DB.prepare("SELECT used FROM review_quota WHERE scope = ? AND day = ?")
        .bind(scope,day).first();
      return row?.used ?? 0;
    };
    const [allowance, fundingPausedUntil] = await Promise.all([reviewAllowance(limit,readUsed),currentFundingPause(kv,key)]);
    return json({provider:settings.label, reviewer:{provider:settings.provider,model:settings.model}, siteKey:env.STORY_REVIEW_SITE_KEY, maxCharacters, installation:"public", allowance, fundingPausedUntil});
  }
  if (request.method === "POST") {
    const until = await currentFundingPause(kv,key);
    if (until) return fundingPauseResponse(until);
  }
  return sponsoredReview(request, {...settings,
    verify:async request => (await verifyTurnstile(request.headers.get("X-Turnstile-Token"), env.TURNSTILE_SECRET_KEY, request.headers.get("CF-Connecting-IP"))).ok,
    reserve:() => reserveDailyReview(env.STORY_REVIEW_REVIEW_DB, utcDay(), limit, scope),
    rememberFundingPause:until => kv?.put(key,until,{expirationTtl:fundingPauseSeconds}),
  });
}
