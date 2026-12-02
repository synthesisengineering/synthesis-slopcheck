export function dailyLimit(value) {
  if (!value || !/^[1-9]\d*$/u.test(value)) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : 0;
}

export function validScope(value) {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/u.test(value);
}

export function privateUsagePolicy(env) {
  const url = env.SLOPCHECK_USAGE_DATABASE_URL;
  const scope = env.SLOPCHECK_USAGE_SCOPE;
  const rawLimit = env.SLOPCHECK_DAILY_LIMIT;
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
