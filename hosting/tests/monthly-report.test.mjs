import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { monthlyReport } from "../monthly-report.mjs";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const scope = {site:id(1), integration:id(2), month:"2025-11", timeZone:"America/New_York"};
const reference = {method:"draft-origin/1", reference:id(3), population:id(4)};
const publishedAt = "2025-11-25T10:00:00Z";
const at = "2025-11-25T09:00:00Z";
const story = (n, origin = "staff-original") => ({story:id(n), revision:id(100+n), origin, publishedAt});
const event = (n, kind, extra = {}) => {
  const record = kind === "drafting-record" ? {eventId:id(1000+n)} : kind === "feedback-record" ? {eventId:id(2000+n)} : {};
  return {story:id(n), revision:id(100+n), at, kind, ...record, ...extra};
};
const estimate = (n, status, extra = {}) => event(n, "drafting-estimate", {...reference, status, ...extra});
function inputs() {
  const census = {schema:"slopcheck.census/1", ...scope, completeness:"complete", published:{count:5,source:"cms"},
    stories:[story(10),story(10),story(11),story(12),story(13),story(14,"other")]};
  const activity = {schema:"slopcheck.activity/1", ...scope, completeness:"complete", verifiedScored:null,
    assessor:{...reference,language:"en",genre:"feature",validation:"approved"}, events:[
      event(10,"quality-review"), event(10,"quality-review"), event(12,"quality-review"),
      event(10,"drafting-record"), event(10,"drafting-record"),
      event(10,"drafting-record",{eventId:id(3000),at:publishedAt}),
      event(10,"feedback-record"), event(11,"feedback-record"), event(12,"drafting-record"),
      estimate(10,"indeterminate"), estimate(10,"estimated",{at:publishedAt, interval:[67,82]}),
      estimate(12,"unsupported"), event(14,"quality-review"), event(13,"quality-review",{revision:id(500)})]};
  return {census,activity};
}

test("joins the first staff-published revision and counts reviews, evidence of workflow and estimates separately", () => {
  const {census,activity} = inputs();
  const report = monthlyReport(census, activity);
  assert.deepEqual(report.census, {status:"complete", allPublished:5, publishedSource:"cms",
    knownEligible:4, eligible:4, unknownOrigin:0, missingStaffVersion:0});
  assert.equal(report.qualityReview.reviewed,2);
  assert.equal(report.qualityReview.percentOfEligible,50);
  assert.deepEqual(report.workflow, {draftingEvents:3, feedbackEvents:2,
    draftingOnlyObserved:1, feedbackOnlyObserved:1, bothObserved:1, neitherObserved:1});
  assert.equal(report.estimate.checked,2);
  assert.equal(report.estimate.usable,1);
  assert.equal(report.estimate.unassessable,1);
  assert.equal(report.estimate.unscreened,2);
  assert.equal(report.estimate.percentOfEligibleChecked,50);
  assert.equal(report.estimate.percentOfCheckedUsable,50);
  assert.equal(report.estimate.widestReferenceIntervalPoints,15);
  assert.equal(report.estimate.unassessableByStatus.unsupported,1);
  assert.equal(report.estimate.unassessableByStatus.indeterminate,0);
  assert.deepEqual(report, monthlyReport({...census,stories:[...census.stories].reverse()}, {...activity,events:[...activity.events].reverse()}));
  const output = JSON.stringify(report);
  for (const n of [10,11,12,13,14,110,111,112,113,114,500]) assert.ok(!output.includes(id(n)));
});

test("missing, partial or unclassified census cannot supply coverage; an empty completed census can", () => {
  const {census,activity} = inputs();
  const unavailable = monthlyReport(null,activity);
  assert.deepEqual(unavailable.census,{status:"missing",allPublished:null,publishedSource:null,
    knownEligible:null,eligible:null,unknownOrigin:null,missingStaffVersion:null});
  assert.equal(unavailable.qualityReview.reviewed,null);
  assert.equal(unavailable.estimate,null);
  assert.equal(unavailable.workflow,null);
  for (const open of [{...census,completeness:"partial"}, {...census,published:null,stories:[...census.stories,story(15,"unknown")]}]) {
    const result = monthlyReport(open,activity);
    assert.equal(result.census.knownEligible,4);
    assert.equal(result.census.eligible,null);
    assert.equal(result.qualityReview.percentOfEligible,null);
    assert.equal(result.estimate.unscreened,null);
  }
  const empty=monthlyReport({...census,stories:[]},activity);
  assert.equal(empty.census.eligible,0);
  assert.equal(empty.estimate.checked,0);
  assert.equal(empty.estimate.percentOfEligibleChecked,null);
});

test("partial activity preserves observed counts without declaring remaining stories unscreened", () => {
  const {census,activity}=inputs();
  const result=monthlyReport(census,{...activity,completeness:"partial"});
  assert.equal(result.census.eligible,4);
  assert.equal(result.qualityReview.reviewed,null);
  assert.equal(result.qualityReview.observedReviewed,2);
  assert.equal(result.qualityReview.percentOfEligible,null);
  assert.equal(result.estimate.unscreened,null);
  assert.equal(result.estimate.percentOfCheckedUsable,null);
  assert.equal(result.workflow.neitherObserved,null);
});

test("a verified published-post count cannot establish eligible or scored totals on its own", () => {
  const {census,activity}=inputs();
  const listing={...census, completeness:"partial", published:{count:18,source:"public-listing"}, stories:[]};
  const noReceipts={...activity, completeness:"partial", verifiedScored:null, events:[]};
  const result=monthlyReport(listing,noReceipts);
  assert.equal(result.census.allPublished,18);
  assert.equal(result.census.eligible,null);
  assert.equal(result.qualityReview.reviewed,null);
  assert.equal(result.qualityReview.percentOfEligible,null);
  assert.equal(result.estimate,null);
  assert.equal(result.workflow,null);
  const missingVersion=monthlyReport({...listing,completeness:"complete",stories:[
    {...story(10),revision:null},story(11,"other")]},activity);
  assert.equal(missingVersion.census.missingStaffVersion,1);
  assert.equal(missingVersion.census.eligible,null);
  assert.equal(missingVersion.qualityReview.reviewed,null);
});

test("published, eligible and scored are independently nullable, including independently verified zero", () => {
  const {census,activity}=inputs();
  const inventoryOnly=monthlyReport({...census,published:null}, {...activity,completeness:"partial",events:[]});
  assert.equal(inventoryOnly.census.allPublished,null);
  assert.equal(inventoryOnly.census.eligible,4);
  assert.equal(inventoryOnly.qualityReview.reviewed,null);
  for (const count of [0,2]) {
    const certified=monthlyReport(null,{...activity,verifiedScored:count});
    assert.equal(certified.census.eligible,null);
    assert.equal(certified.qualityReview.reviewed,count);
    assert.equal(certified.qualityReview.source,"operator-audit");
    assert.equal(certified.qualityReview.percentOfEligible,null);
  }
  const partial=monthlyReport(census,{...activity,completeness:"partial",events:[],verifiedScored:3});
  assert.equal(partial.qualityReview.percentOfEligible,75);
  for (const bad of [1,3,5]) assert.throws(()=>monthlyReport(census,{...activity,verifiedScored:bad}),/scored count/);
  assert.throws(()=>monthlyReport({...census,published:{count:3,source:"cms"}},activity),/published count/);
});

test("a later abstention supersedes a usable assessment on the same revision", () => {
  const {census,activity}=inputs();
  activity.events.push(estimate(10,"insufficient-text",{at:"2025-11-26T11:00:00Z"}));
  const result=monthlyReport(census,activity);
  assert.equal(result.estimate.checked,2);
  assert.equal(result.estimate.usable,0);
  assert.equal(result.estimate.unassessable,2);
  assert.equal(result.estimate.widestReferenceIntervalPoints,null);
  assert.equal(result.estimate.unassessableByStatus["insufficient-text"],1);
});

test("both output formats run on the documented example with no provider settings", () => {
  const root=fileURLToPath(new URL("../../",import.meta.url));
  const args=["hosting/monthly-report.mjs","--census","hosting/examples/report-census.json",
    "--activity","hosting/examples/report-activity.json"];
  const human=spawnSync(process.execPath,args,{cwd:root,env:{},encoding:"utf8"});
  const machine=spawnSync(process.execPath,[...args,"--json"],{cwd:root,env:{},encoding:"utf8"});
  assert.equal(human.status,0,human.stderr);
  assert.equal(machine.status,0,machine.stderr);
  const report=JSON.parse(machine.stdout);
  assert.equal(report.census.eligible,4);
  assert.equal(report.estimate.percentOfEligibleChecked,50);
  assert.equal(report.workflow.draftingEvents,3);
  assert.match(human.stdout,/Checked 2 · Usable 1 · Unassessable 1 · Unscreened 2/);
  assert.doesNotMatch(human.stdout,/000000000110/);
});

test("uses the site's local calendar, includes pre-publication work, and closes at the next local month", () => {
  const {activity,census}=inputs();
  const november = {...story(50),publishedAt:"2025-12-01T04:59:59Z"};
  const next = {...story(51),publishedAt:"2025-12-01T05:00:00Z"};
  const report=monthlyReport({...census,stories:[november]}, {...activity,events:[
    event(50,"quality-review",{at:"2025-10-30T12:00:00Z"}), event(50,"drafting-record",{at:november.publishedAt}),
    event(50,"feedback-record",{at:next.publishedAt})]});
  assert.equal(report.qualityReview.reviewed,1);
  assert.equal(report.workflow.draftingOnlyObserved,1);
  assert.equal(report.workflow.bothObserved,0);
  assert.throws(()=>monthlyReport({...census,stories:[next]}, activity),/outside the census month/);
  assert.throws(()=>monthlyReport(census,activity,new Date(publishedAt)),/still open/);
});

test("requires one inventory, classification and pinned revision per story and equal export scopes", () => {
  const {census,activity}=inputs();
  for (const differing of [{month:"2025-10"},{site:id(60)},{integration:id(60)},{timeZone:"UTC"}])
    assert.throws(()=>monthlyReport({...census,...differing},activity),/scope/);
  for (const differing of [{revision:id(800)},{origin:"other"},{publishedAt:"2025-11-26T07:00:00Z"}])
    assert.throws(()=>monthlyReport({...census,stories:[story(10),{...story(10),...differing}]},activity),/disagree/);
  assert.throws(()=>monthlyReport(census,{...activity,events:[estimate(10,"indeterminate"),estimate(10,"unsupported")]}),/same time/);
  assert.throws(()=>monthlyReport(census,{...activity,events:[
    event(10,"drafting-record"),event(11,"feedback-record",{eventId:id(1010)})]}),/event ID/);
});

test("never pools incompatible estimates or treats a research or missing reference as usable", () => {
  const {census,activity}=inputs();
  for (const mismatch of [{method:"draft-origin/2"}, {reference:id(70)}, {population:id(71)}])
    assert.throws(()=>monthlyReport(census,{...activity,events:[estimate(10,"estimated",{interval:[65,82],...mismatch})]}),/reference|population|method/i);
  assert.throws(()=>monthlyReport(census,{...activity,assessor:{...activity.assessor,validation:"research"}}),/approved/);
  const without=monthlyReport(census,{...activity,assessor:null,events:[
    event(10,"drafting-estimate",{method:"draft-origin/1",reference:null,population:null,status:"unavailable"})]});
  assert.equal(without.estimate.usable,0);
  assert.equal(without.estimate.unassessable,1);
  assert.equal(without.estimate.assessor,null);
  for (const interval of [[88,65],[20,101],null])
    assert.throws(()=>monthlyReport(census,{...activity,events:[estimate(10,"estimated",{interval})]}),/interval/i);
});

test("rejects free text and identity fields without copying them to logs or reports", async () => {
  const {census,activity}=inputs();
  const privateMarker="private-editor@example.test";
  for (const malformed of [
    {...activity,email:privateMarker},
    {...activity,events:[{...event(10,"quality-review"),[privateMarker]:"unpublished quotation"}]},
    {...activity,events:[{...event(10,"quality-review"),story:privateMarker}]},
    {...activity,timeZone:privateMarker},
    {...activity,events:[estimate(10,"estimated",{interval:[65,82],score:75})]}
  ]) assert.throws(()=>monthlyReport(census,malformed),e=>!String(e).includes(privateMarker));
  const folder=await mkdtemp(join(tmpdir(),"monthly-report-test-"));
  const file=join(folder,"bad.json");
  await writeFile(file,'{'+privateMarker);
  const child=spawnSync(process.execPath,[fileURLToPath(new URL("../monthly-report.mjs",import.meta.url)),"--activity",file],{encoding:"utf8"});
  assert.equal(child.status,1);
  assert.equal(child.stdout,"");
  assert.doesNotMatch(child.stderr,/private-editor|unpublished quotation|bad\.json/);
});
