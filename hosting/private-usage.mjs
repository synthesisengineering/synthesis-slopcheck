import { privateUsagePolicy, quotaStatement } from "./usage.mjs";

export async function privateAdmissions(env) {
  const policy = privateUsagePolicy(env);
  if (!policy) return {ready:async()=>true, reserve:async()=>true};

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
      const day = new Date().toISOString().slice(0,10);
      const result = await pool.query(statement, [policy.scope, day, policy.limit]);
      return result.rowCount === 1;
    },
    close:() => pool.end(),
  };
}
