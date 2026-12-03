import { providerSettings, maxCharacters, json, reserveDailyReview, sponsoredReview } from "../../hosting/sponsored-review.mjs";
import { dailyLimit, validScope, reviewAllowance, utcDay } from "../../hosting/usage.mjs";
import { verifyTurnstile } from "./hosted/_lib/turnstile.js";

export async function onRequest({request, env}) {
  const settings = providerSettings(env);
  const limit = dailyLimit(env.SLOPCHECK_DAILY_LIMIT);
  const scope = env.SLOPCHECK_USAGE_SCOPE ?? "public";
  if (!settings?.key || !validScope(scope) || !limit || !env.SLOPCHECK_REVIEW_DB || !env.TURNSTILE_SECRET_KEY || !env.SLOPCHECK_SITE_KEY) {
    return json({error:"The public review service is not configured."},503);
  }
  if (request.method === "GET") {
    const allowance = await reviewAllowance(limit, async day => {
      const row = await env.SLOPCHECK_REVIEW_DB.prepare("SELECT used FROM review_quota WHERE scope = ? AND day = ?")
        .bind(scope,day).first();
      return row?.used ?? 0;
    });
    return json({provider:settings.label, siteKey:env.SLOPCHECK_SITE_KEY, maxCharacters, installation:"public", allowance});
  }
  return sponsoredReview(request, {...settings,
    verify:async request => (await verifyTurnstile(request.headers.get("X-Turnstile-Token"), env.TURNSTILE_SECRET_KEY, request.headers.get("CF-Connecting-IP"))).ok,
    reserve:() => reserveDailyReview(env.SLOPCHECK_REVIEW_DB, utcDay(), limit, scope),
  });
}
