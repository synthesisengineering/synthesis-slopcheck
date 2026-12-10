import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { openRequestStore } from "../request-store.mjs";

const connection = process.env.STORY_REVIEW_TEST_DATABASE_URL;
test("PostgreSQL shares atomic receipts across replicas and separates installations", {skip:!connection}, async () => {
  const db = new pg.Pool({connectionString:connection});
  const label = randomUUID();
  const connect = scope => openRequestStore({STORY_REVIEW_USAGE_DATABASE_URL:connection,STORY_REVIEW_USAGE_SCOPE:scope});
  const [first,second,other] = await Promise.all([connect(label),connect(label),connect(label + "-other")]);
  try {
    await db.query(await readFile(new URL("../schema/request-state.sql", import.meta.url), "utf8"));
    assert.equal(await first.ready(), true);
    const [a,b] = await Promise.all([first.claim("case-A","one"),second.claim("case-A","one")]);
    assert.equal([a,b].filter(outcome => outcome.acquired).length, 1);
    assert.equal([a,b].find(outcome => !outcome.acquired).fingerprint, "one");
    const done = {status:200, body:{example:true}};
    await second.complete("case-A","one",done);
    assert.deepEqual((await first.claim("case-A","one")).result, done);
    assert.equal((await first.claim("case-A","another")).fingerprint, "one");
    assert.equal((await other.claim("case-A","another")).acquired, true);
    await other.release("case-A","another");
    assert.equal((await other.claim("case-A","changed")).acquired, true);
  } finally {
    await db.query("DELETE FROM review_requests WHERE scope = ANY($1::text[])", [[label,label + "-other"]]);
    await Promise.all([first.close(),second.close(),other.close(),db.end()]);
  }
});
