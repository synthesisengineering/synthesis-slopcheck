import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { privateAdmissions } from "../private-usage.mjs";

test("two servers share a cap while a separate usage scope counts independently", async () => {
  const url = process.env.STORY_REVIEW_TEST_DATABASE_URL;
  assert.ok(url && new URL(url).pathname === "/slopcheck_test", "Use the disposable slopcheck_test database.");
  const db = new Pool({connectionString:url});
  const suffix = randomUUID();
  const scope = "test-" + suffix, other = "staff-" + suffix;
  const connect = (scope, limit) => privateAdmissions({STORY_REVIEW_USAGE_DATABASE_URL:url,
    STORY_REVIEW_USAGE_SCOPE:scope, STORY_REVIEW_DAILY_LIMIT:limit});
  const [first,second,staff] = await Promise.all([connect(scope,"3"),connect(scope,"3"),connect(other)]);
  try {
    await db.query(await readFile(new URL("../quota.sql", import.meta.url), "utf8"));
    assert.equal(await second.ready(),true);
    assert.equal((await first.allowance()).remaining,3);
    assert.deepEqual(await staff.allowance(),{limit:null});
    const results = await Promise.all(Array.from({length:12}, (_,i)=>(i%2 ? first : second).reserve()));
    assert.equal(results.filter(Boolean).length,3);
    assert.equal((await second.allowance()).remaining,0);
    assert.deepEqual(await Promise.all([staff.reserve(),staff.reserve()]),[true,true]);
    const rows = await db.query("SELECT scope, used FROM review_quota WHERE scope = ANY($1::text[])", [[scope,other]]);
    assert.deepEqual(Object.fromEntries(rows.rows.map(r=>[r.scope,Number(r.used)])),{[scope]:3,[other]:2});
  } finally {
    await Promise.all([first.close(),second.close(),staff.close(),db.end()]);
  }
});
