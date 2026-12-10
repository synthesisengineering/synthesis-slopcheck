export function dailyLimit(value) {
  if (!value || !/^[1-9]\d*$/u.test(value)) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : 0;
}

export function validScope(value) {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/u.test(value);
}

export function utcDay(now = new Date()) {
  return now.toISOString().slice(0,10);
}

// A read never reserves a slot. A missing row is zero; a failed read is unknown.
export async function reviewAllowance(limit, readUsed, now = new Date()) {
  if (limit === null) return {limit:null};
  const day = utcDay(now);
  const resetsAt = new Date(Date.parse(day + "T00:00:00Z") + 86400000).toISOString();
  let remaining = null;
  try {
    const used = await readUsed(day);
    if (Number.isSafeInteger(used) && used >= 0) remaining = Math.max(0, limit - used);
  } catch {
    // The editor can still disclose the provider and offer other ways to review.
  }
  return {limit, remaining, resetsAt};
}

export function privateUsagePolicy(env) {
  const url = env.STORY_REVIEW_USAGE_DATABASE_URL;
  const scope = env.STORY_REVIEW_USAGE_SCOPE;
  const rawLimit = env.STORY_REVIEW_DAILY_LIMIT;
  if (!url && !scope && rawLimit === undefined) return null;
  const limit = rawLimit === undefined ? null : dailyLimit(rawLimit);
  if (!url || !validScope(scope) || limit === 0) {
    throw new Error("Set a usage database and named scope for private accounting. A daily limit must be a positive whole number.");
  }
  return {url,scope,limit};
}

// Both stores use one atomic insert or increment. The private counter can also be uncapped.
export function quotaStatement(dialect) {
  const [scope,day,limit] = dialect === "postgres" ? ["$1","$2","$3"] : ["?","?","?"];
  return `INSERT INTO review_quota (scope, day, used) VALUES (${scope}, ${day}, 1)
          ON CONFLICT (scope, day) DO UPDATE SET used = review_quota.used + 1
          WHERE review_quota.used < COALESCE(${limit}, 9223372036854775807)
          RETURNING used`;
}
