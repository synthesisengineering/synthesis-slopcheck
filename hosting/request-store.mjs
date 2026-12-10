import { mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";

const schemaUrl = new URL("./schema/request-state.sql", import.meta.url);

// A receipt exists before a potentially billable call. An unfinished receipt is
// never an invitation to repeat it. Successful and rejected responses are cached.
export async function openRequestStore(env) {
  const directory = env.STORY_REVIEW_API_STATE_DIR;
  const scope = env.STORY_REVIEW_USAGE_SCOPE ?? "local";
  const schema = await readFile(schemaUrl, "utf8");
  let query, close;
  if (directory) {
    await mkdir(directory, { recursive:true, mode:0o700 });
    const filename = join(directory, "review-receipts.sqlite");
    const file = await open(filename, "a", 0o600);
    await file.close();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(filename);
    db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    db.exec(schema);
    const statements = new Map();
    query = (sql, values) => {
      if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
      const bound = Object.fromEntries(values.map((v,i) => ["$" + (i + 1), v]));
      return statements.get(sql).all(bound);
    };
    close = () => db.close();
  } else if (env.STORY_REVIEW_USAGE_DATABASE_URL) {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString:env.STORY_REVIEW_USAGE_DATABASE_URL, max:4,
      connectionTimeoutMillis:3000, query_timeout:5000 });
    pool.on("error", () => console.error("Review receipt database connection interrupted."));
    query = async (sql, values) => (await pool.query(sql, values)).rows;
    close = () => pool.end();
    // The operator installs the table using the schema in this directory.
  } else {
    throw new Error("Machine reviews need a persistent STORY_REVIEW_API_STATE_DIR or a configured usage database.");
  }

  return {
    async ready() { await query("SELECT result FROM review_requests LIMIT 0", []); return true; },
    async claim(key, fingerprint) {
      const won = await query("INSERT INTO review_requests(scope, request_key, fingerprint, created_ms)"
        + " VALUES($1,$2,$3,$4) ON CONFLICT(scope,request_key) DO NOTHING RETURNING request_key",
        [scope,key,fingerprint,Date.now()]);
      if (won.length) return { acquired:true };
      const [existing] = await query("SELECT fingerprint, created_ms, result FROM review_requests WHERE scope=$1 AND request_key=$2", [scope,key]);
      // A racing pre-admission refusal can remove the claim. Let the client retry.
      if (!existing) return { acquired:false };
      return { acquired:false, fingerprint:existing.fingerprint, created:Number(existing.created_ms),
        result:existing.result && JSON.parse(existing.result) };
    },
    async complete(key, fingerprint, result) {
      const rows = await query("UPDATE review_requests SET result=$1 WHERE scope=$2 AND request_key=$3 AND fingerprint=$4 AND result IS NULL RETURNING request_key",
        [JSON.stringify(result),scope,key,fingerprint]);
      if (rows.length !== 1) throw new Error("Could not persist the review receipt.");
    },
    async release(key, fingerprint) {
      await query("DELETE FROM review_requests WHERE scope=$1 AND request_key=$2 AND fingerprint=$3 AND result IS NULL",
        [scope,key,fingerprint]);
    },
    close,
  };
}
