import assert from "node:assert/strict";
import {after,before,test} from "node:test";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {passageToKeep} from "../../../article-view.mjs";

const run=promisify(execFile);
let folder,read,saved,target;
before(async()=>{
  folder=await mkdtemp(join(tmpdir(),"wordpress-story-review-"));
  target=join(folder,"plugin");
  await run(process.execPath,[fileURLToPath(new URL("../build.mjs",import.meta.url)),target]);
  ({serviceReading:read}=await import(pathToFileURL(join(target,"assets","service-reading.mjs"))));
  saved=JSON.parse(await readFile(join(target,"assets","practice.json"),"utf8"));
});
after(async()=>{if (folder) await rm(folder,{recursive:true,force:true});});

test("the packaged PHP request matches the standalone reading order and reporting records",async()=>{
  const fixtures=join(folder,"requests.json");
  await run(process.execPath,[fileURLToPath(new URL("request-cases.mjs",import.meta.url)),fixtures]);
  await run(process.env.PHP_BINARY || "php",[fileURLToPath(new URL("check-requests.php",import.meta.url)),target,fixtures]);
});

test("the packaged practice reading opens through the private-service result contract",async()=>{
  const original=await read(saved.input,saved.review);
  assert.deepEqual(original.profile.map(row=>row.points),[82,84,86,48,94]);
  assert.equal(original.average,78.8);
  assert.equal(original.paragraphCount,9);
  const keep=passageToKeep(original.profile,original.plan,original.facts,original.plan.filter(item=>item.kind!=="keep"));
  assert.match(keep.quote,/brass key/);
  assert.ok(original.facts.some(note=>note.quote.includes("decide") && note.evidence.quote.includes("consider")));
  assert.match(original.recordText,/second staff member/);
});
test("a result and its action buttons belong to the submitted snapshot and source",async()=>{
  const wrongDraft={...saved.input,draft:saved.input.draft+" New words."};
  await assert.rejects(read(wrongDraft,saved.review));
  const badSource=structuredClone(saved.review);
  badSource.factCheck.claims.find(note=>note.evidence).evidence.start++;
  await assert.rejects(read(saved.input,badSource));
  const badPlan=structuredClone(saved.review);
  badPlan.editing.suggestions[0].start+=2;
  await assert.rejects(read(saved.input,badPlan));
});
