import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { installationSettings } from "../hosting/installation-settings.mjs";
import { onRequestPost } from "../functions/api/hosted/analyze.js";

const entry = fileURLToPath(new URL("../hosting/server.mjs", import.meta.url));

test("migration distinguishes omitted, empty, equal and conflicting settings without exposing values", () => {
  assert.deepEqual(installationSettings({PORT:"8080"}), {PORT:"8080"});
  const bindings = Object.freeze({SLOPCHECK_AUTH_SESSION_SECRET:"", STORY_REVIEW_AUTH_SESSION_SECRET:""});
  assert.equal(installationSettings(bindings).STORY_REVIEW_AUTH_SESSION_SECRET, "");
  const current = installationSettings({SLOPCHECK_AUTH_MODE:"iap", STORY_REVIEW_API_TOKEN:"fixture", PORT:"0"});
  assert.equal(current.STORY_REVIEW_AUTH_MODE, "iap");
  assert.equal(current.STORY_REVIEW_API_TOKEN, "fixture");
  const conflict = {SLOPCHECK_AUTH_SESSION_SECRET:"private-fixture", STORY_REVIEW_AUTH_SESSION_SECRET:""};
  assert.throws(() => installationSettings(conflict), {
    message:"Conflicting installation settings STORY_REVIEW_AUTH_SESSION_SECRET and SLOPCHECK_AUTH_SESSION_SECRET."
  });
  const db = {prepare() {}};
  assert.equal(installationSettings({SLOPCHECK_REVIEW_DB:db,STORY_REVIEW_REVIEW_DB:db}).STORY_REVIEW_REVIEW_DB,db);
  assert.throws(() => installationSettings({SLOPCHECK_REVIEW_DB:db,STORY_REVIEW_REVIEW_DB:{prepare() {}}}), /STORY_REVIEW_REVIEW_DB/);
});

test("a self-hosted editor refuses ambiguous access, partial quota and incomplete private-history settings at startup", () => {
  for (const [settings, error] of [
    [{STORY_REVIEW_AUTH_MODE:"off", SLOPCHECK_AUTH_MODE:"iap"}, /Conflicting installation settings STORY_REVIEW_AUTH_MODE/],
    [{SLOPCHECK_AUTH_ALLOWED_DOMAINS:"desk.example"}, /Set STORY_REVIEW_AUTH_MODE/],
    [{SLOPCHECK_DAILY_LIMIT:"13"}, /usage database and named scope/],
    [{SLOPCHECK_HISTORY_SCOPE:"private-pilot"}, /Enable private saved reviews explicitly/],
    [{SLOPCHECK_HISTORY_ENABLED:"true"}, /Private saved reviews require authenticated private hosting/],
  ]) {
    const stopped = spawnSync(process.execPath, [entry], {
      env:{PATH:process.env.PATH, PORT:"0", STORY_REVIEW_LOCAL_MODEL:"fixture", ...settings},
      encoding:"utf8",timeout:6000,
    });
    assert.equal(stopped.status, 1, stopped.stderr);
    assert.match(stopped.stderr, error);
    assert.doesNotMatch(stopped.stdout, /listening/);
  }
});

test("private access and the machine reviewer work before, during and after renaming installed settings", async t => {
  const state = await mkdtemp(join(tmpdir(), "story-review-settings-"));
  t.after(() => rm(state, {recursive:true, force:true}));
  const token = "disposable-installation-token-for-this-test";
  const values = {LOCAL_MODEL:"fixture",AUTH_MODE:"iap",IAP_AUDIENCE:"/projects/123/apps/example",
    AUTH_ALLOWED_DOMAINS:"desk.example",API_STATE_DIR:state,API_TOKEN:token};
  let reviewer;
  for (const prefixes of [["SLOPCHECK_"], ["SLOPCHECK_", "STORY_REVIEW_"], ["STORY_REVIEW_"]]) {
    const env = {PATH:process.env.PATH, PORT:"0"};
    for (const prefix of prefixes) {
      for (const [key,value] of Object.entries(values)) env[prefix + key] = value;
    }
    const child = spawn(process.execPath,[entry],{env,stdio:["ignore","pipe","pipe"]});
    const exited = once(child,"exit");
    try {
      const port = await new Promise((resolve,reject) => {
        const timeout = setTimeout(() => reject(new Error("Editor startup timed out")), 6000);
        let output = "", errors = "";
        child.stderr.on("data", chunk => { errors += chunk; });
        child.stdout.on("data", chunk => {
          output += chunk;
          const match = /listening on port (\d+)/.exec(output);
          if (match) { clearTimeout(timeout); resolve(match[1]); }
        });
        exited.then(() => {clearTimeout(timeout);reject(new Error(errors || "Editor exited"));},reject);
      });
      const base = "http://127.0.0.1:" + port;
      assert.equal((await fetch(base + "/healthz")).status, 200);
      for (const path of ["/", "/api/review", "/api/import", "/v1/reviews/meta"]) {
        assert.equal((await fetch(base + path)).status, 401, path);
      }
      const meta = await fetch(base + "/v1/reviews/meta", {headers:{Authorization:"Bearer " + token}});
      assert.equal(meta.status,200);
      const {fingerprint} = await meta.json();
      assert.match(fingerprint,/^[a-f0-9]{64}$/);
      if (reviewer) assert.equal(fingerprint,reviewer);
      reviewer = fingerprint;
    } finally {
      if (child.exitCode === null) child.kill();
      await exited;
    }
  }
});

test("the integrations review endpoint stops before inspecting a draft if funding credentials conflict", async t => {
  const lines = [];
  t.mock.method(console,"error", (...args) => lines.push(args.join(" ")));
  const reply = await onRequestPost({request:new Request("https://example.test/api/hosted/analyze",{method:"POST"}),
    env:{SLOPCHECK_OPENAI_KEY:"first-private-fixture",STORY_REVIEW_OPENAI_KEY:"second-private-fixture"}});
  assert.equal(reply.status,503);
  assert.match(lines.join(" "),/STORY_REVIEW_OPENAI_KEY/);
  assert.doesNotMatch(lines.join(" ") + await reply.text(),/private-fixture/);
});
