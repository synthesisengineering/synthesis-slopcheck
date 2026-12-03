import { privateUsagePolicy, quotaStatement, reviewAllowance, utcDay } from "./usage.mjs";

export async function privateAdmissions(env) {
  const policy = privateUsagePolicy(env);
  if (!policy) return {ready:async()=>true, reserve:async()=>true, allowance:()=>reviewAllowance(null)};

  const { Pool } = await import("pg");
  const pool = new Pool({connectionString:policy.url, max:4, connectionTimeoutMillis:3000, query_timeout:5000});
  pool.on("error", () => console.error("Usage database connection interrupted."));
  const statement = quotaStatement("postgres");
  return {
    async ready() {
      await pool.query("SELECT 1 FROM review_quota LIMIT 0");
      return true;
    },
    async reserve() {
      const day = utcDay();
      const result = await pool.query(statement, [policy.scope, day, policy.limit]);
      return result.rowCount === 1;
    },
    allowance: () => reviewAllowance(policy.limit, async day => {
      const result = await pool.query("SELECT used FROM review_quota WHERE scope = $1 AND day = $2", [policy.scope, day]);
      return Number(result.rows[0]?.used ?? 0);
    }),
    close:() => pool.end(),
  };
}
