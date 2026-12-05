import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { methodVersion } from "../involvement.mjs";

const scopeKeys = ["site", "integration", "month", "timeZone"];
const identityKeys = ["story", "revision"];
const assessorKeys = ["method", "reference", "population"];
const abstentions = ["unavailable", "unsupported", "insufficient-text", "indeterminate"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;

// Messages use schema names and row numbers. A rejected field, value or filename can contain private material.
function requireValue(ok, message) {
  if (!ok) throw new TypeError(message);
}
function fields(value, allowed, label) {
  requireValue(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === allowed.length && allowed.every(k => Object.hasOwn(value, k)),
  label + " has missing or unexpected fields.");
}
function opaque(value, label) {
  requireValue(typeof value === "string" && uuid.test(value), label + " must be an opaque lower-case UUIDv4.");
}
function dateValue(value, label) {
  requireValue(typeof value === "string" && instant.test(value), label + " needs a UTC timestamp ending in Z.");
  const date = new Date(value);
  const canonical = value.includes(".") ? value : value.replace("Z", ".000Z");
  requireValue(Number.isFinite(date.valueOf()) && date.toISOString() === canonical, label + " contains an invalid timestamp.");
  return date;
}
function monthReader(timeZone) {
  let format;
  try {
    requireValue(typeof timeZone === "string" && /^(?:UTC|[A-Za-z_+-]+(?:\/[A-Za-z_0-9+-]+)+)$/.test(timeZone), "");
    format = new Intl.DateTimeFormat("en-US", {year:"numeric", month:"2-digit", timeZone});
  } catch {
    throw new TypeError("Use UTC or a supported IANA site time zone.");
  }
  return date => {
    const parts = format.formatToParts(date);
    return parts.find(p => p.type === "year").value + "-" + parts.find(p => p.type === "month").value;
  };
}
function readScope(file, type) {
  const extras = type === "census" ? ["published", "stories"] : ["verifiedScored", "assessor", "events"];
  fields(file, ["schema", ...scopeKeys, "completeness", ...extras], "The " + type + " export");
  requireValue(file.schema === "slopcheck." + type + "/1", "Unsupported " + type + " schema version.");
  opaque(file.site, "Site");
  opaque(file.integration, "Integration");
  requireValue(typeof file.month === "string" && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(file.month), "Use a month in YYYY-MM form.");
  requireValue(["complete","partial"].includes(file.completeness), "Declare whether the export is complete or partial.");
  requireValue(Array.isArray(file[type === "census" ? "stories" : "events"]), "Supply an array of records.");
  if (type === "census" && file.published !== null) {
    fields(file.published, ["source", "count"], "The all-published total");
    requireValue(["cms", "public-listing"].includes(file.published.source) && Number.isSafeInteger(file.published.count) &&
      file.published.count >= 0, "Supply a verified published count and its source.");
  }
  if (type === "activity" && file.verifiedScored !== null) {
    requireValue(Number.isSafeInteger(file.verifiedScored) && file.verifiedScored >= 0, "Supply a verified scored count or null.");
  }
}
function validateAssessor(assessor) {
  if (assessor === null) return;
  fields(assessor, [...assessorKeys, "language", "genre", "validation"], "The assessor");
  requireValue(assessor.method === methodVersion, "Unsupported drafting assessment method.");
  opaque(assessor.reference, "Reference");
  opaque(assessor.population, "Evaluation population");
  requireValue(assessor.language === "en", "This method requires an English evaluation population.");
  requireValue(["news-report", "feature", "service", "opinion", "mixed-genres", "other-defined"].includes(assessor.genre),
    "Choose a listed genre for the evaluation population.");
  requireValue(["approved", "research"].includes(assessor.validation), "Declare the validation status of the reference.");
}
function readAssessment(event, assessor, label) {
  const estimated = event.status === "estimated";
  fields(event, [...identityKeys, "at", "kind", ...assessorKeys, "status", ...(estimated ? ["interval"] : [])], label);
  requireValue(event.method === (assessor?.method ?? methodVersion), label + " uses a different assessment method.");
  requireValue(event.reference === (assessor?.reference ?? null) && event.population === (assessor?.population ?? null),
    label + " uses a different reference or evaluation population.");
  requireValue(estimated || abstentions.includes(event.status), label + " needs a recognized assessment status.");
  requireValue(assessor || event.status === "unavailable", label + " requires an approved or research reference.");
  if (estimated) {
    requireValue(assessor?.validation === "approved", label + " needs an operator-approved reference for a usable estimate.");
    const range = event.interval;
    requireValue(Array.isArray(range) && range.length === 2 && range.every(n => Number.isInteger(n) && n >= 0 && n <= 100) &&
      range[0] <= range[1], label + " needs a valid reference interval.");
  }
  return {status:event.status, interval:estimated ? event.interval : null};
}

function readCensus(census, localMonth) {
  const records = new Map();
  for (const [i, row] of census.stories.entries()) {
    const label = "Census row " + (i + 1);
    fields(row, [...identityKeys, "origin", "publishedAt"], label);
    opaque(row.story, label + " story");
    if (row.revision !== null) opaque(row.revision, label + " revision");
    requireValue(["staff-original", "other", "unknown"].includes(row.origin), label + " needs a staff-origin classification.");
    const published = dateValue(row.publishedAt, label);
    requireValue(localMonth(published) === census.month, label + " falls outside the census month.");
    const previous = records.get(row.story);
    if (previous) {
      requireValue(previous.revision === row.revision && previous.origin === row.origin && previous.published === published.valueOf(),
        "Census rows for one story disagree about its first publication, revision or origin.");
    } else {
      records.set(row.story, {revision:row.revision, origin:row.origin, published:published.valueOf()});
    }
  }
  requireValue(census.published === null || census.published.count >= records.size,
    "The published count is smaller than the distinct stories in the inventory.");
  return records;
}

function applyEvents(activity, localMonth, eligible) {
  const kinds = ["quality-review", "drafting-record", "feedback-record"];
  const seen = new Map();
  for (const [i, event] of activity.events.entries()) {
    const label = "Activity row " + (i + 1);
    const assessment = event?.kind === "drafting-estimate" ? readAssessment(event, activity.assessor, label) : null;
    const workflowRecord = event?.kind === "drafting-record" || event?.kind === "feedback-record";
    if (!assessment) {
      fields(event, [...identityKeys, "kind", "at", ...(workflowRecord ? ["eventId"] : [])], label);
      requireValue(kinds.includes(event.kind), label + " needs a recognized event kind.");
    }
    for (const k of identityKeys) opaque(event[k], label + " " + k);
    const when = dateValue(event.at, label);
    if (workflowRecord) {
      opaque(event.eventId, label + " event ID");
      const facts = [event.story, event.revision, event.kind, when.valueOf()].join("/");
      const previous = seen.get(event.eventId);
      requireValue(previous === undefined || previous === facts, "Rows with the same workflow event ID disagree.");
      if (previous !== undefined) continue;
      seen.set(event.eventId, facts);
    }
    const target = eligible.get(event.story);
    if (!target || target.revision !== event.revision || localMonth(when) > activity.month) continue;
    if (!assessment) {
      target.actions.add(event.kind);
      if (event.kind === "drafting-record") target.draftingEvents++;
      if (event.kind === "feedback-record") target.feedbackEvents++;
      continue;
    }
    const timestamp = when.valueOf();
    const previous = target.assessments.get(timestamp);
    requireValue(!previous || (previous.status === assessment.status &&
      previous.interval?.[0] === assessment.interval?.[0] && previous.interval?.[1] === assessment.interval?.[1]),
    "Two outcomes for one revision have the same time and disagree.");
    target.assessments.set(timestamp, assessment);
    if (!target.latest || timestamp > target.latest.timestamp) target.latest = {...assessment, timestamp};
  }
}

function percent(numerator, denominator) {
  return denominator > 0 ? Math.round(numerator * 1000 / denominator) / 10 : null;
}

export function monthlyReport(census, activity, now = new Date()) {
  readScope(activity, "activity");
  validateAssessor(activity.assessor);
  const localMonth = monthReader(activity.timeZone);
  if (census !== null) {
    readScope(census, "census");
    requireValue(scopeKeys.every(k => census[k] === activity[k]), "The site, integration, month and time zone must have the same scope.");
  }
  if (census?.completeness === "complete" || activity.completeness === "complete" || census?.published || activity.verifiedScored !== null) {
    requireValue(localMonth(now) > activity.month, "This site-month is still open. Use a partial export until it closes.");
  }
  const records = census ? readCensus(census, localMonth) : new Map();
  const eligible = new Map();
  let unknownOrigin = 0, missingStaffVersion = 0;
  for (const [story, row] of records) {
    if (row.origin === "unknown") unknownOrigin++;
    if (row.origin === "staff-original") {
      if (row.revision === null) { missingStaffVersion++; continue; }
      eligible.set(story, {revision:row.revision, actions:new Set(), draftingEvents:0, feedbackEvents:0,
        assessments:new Map(), latest:null});
    }
  }
  applyEvents(activity, localMonth, eligible);
  const denominator = census?.completeness === "complete" && unknownOrigin === 0 && missingStaffVersion === 0 ? eligible.size : null;
  const complete = denominator !== null && activity.completeness === "complete";
  const allPublished = census?.published?.count ?? null;
  const observedReviewed = census && (eligible.size || denominator !== null) ?
    [...eligible.values()].filter(row => row.actions.has("quality-review")).length : null;
  const audited = activity.verifiedScored;
  if (audited !== null) {
    requireValue((allPublished === null || audited <= allPublished) && (denominator === null || audited <= denominator) &&
      (observedReviewed === null || audited >= observedReviewed) && (!complete || audited === observedReviewed),
    "The verified scored count disagrees with the known inventory or matching receipts.");
  }
  const reviewed = audited ?? (complete ? observedReviewed : null);
  const reviewSource = audited !== null ? "operator-audit" : complete ? "joined-receipts" : null;
  const report = {
    schema:"slopcheck.monthly-report/1", site:activity.site, integration:activity.integration,
    month:activity.month, timeZone:activity.timeZone, unit:"one-first-published-staff-original",
    census:{status:census?.completeness ?? "missing", allPublished, publishedSource:census?.published?.source ?? null,
      knownEligible:census ? eligible.size : null, eligible:denominator, unknownOrigin:census ? unknownOrigin : null,
      missingStaffVersion:census ? missingStaffVersion : null},
    activity:activity.completeness,
    qualityReview:{reviewed, source:reviewSource, observedReviewed,
      percentOfEligible:reviewed === null ? null : percent(reviewed, denominator)},
    estimate:null, workflow:null
  };
  if (!census || (!eligible.size && denominator === null)) return report;
  let usable = 0, unassessable = 0, widest = null;
  const byStatus = Object.fromEntries(abstentions.map(s => [s, 0]));
  const workflow = {draftingEvents:0, feedbackEvents:0, draftingOnlyObserved:0, feedbackOnlyObserved:0,
    bothObserved:0, neitherObserved:0};
  for (const target of eligible.values()) {
    workflow.draftingEvents += target.draftingEvents;
    workflow.feedbackEvents += target.feedbackEvents;
    const drafted = target.actions.has("drafting-record"), feedback = target.actions.has("feedback-record");
    if (drafted && feedback) workflow.bothObserved++;
    else if (drafted) workflow.draftingOnlyObserved++;
    else if (feedback) workflow.feedbackOnlyObserved++;
    else workflow.neitherObserved++;
    if (!target.latest) continue;
    if (target.latest.status === "estimated") {
      usable++;
      const [low, high] = target.latest.interval;
      widest = Math.max(widest ?? 0, high - low);
    } else {
      unassessable++;
      byStatus[target.latest.status]++;
    }
  }
  const checked = usable + unassessable;
  report.estimate = {assessor:activity.assessor, checked, usable, unassessable, unscreened:complete ? denominator - checked : null,
    percentOfEligibleChecked:complete ? percent(checked, denominator) : null,
    percentOfCheckedUsable:activity.completeness === "complete" ? percent(usable, checked) : null,
    unassessableByStatus:byStatus, widestReferenceIntervalPoints:widest};
  if (!complete) workflow.neitherObserved = null;
  report.workflow = workflow;
  return report;
}

const unknown = n => n ?? "unknown";
const percentage = n => n === null ? "unavailable" : n + "%";
function readable(report) {
  const {census, qualityReview, estimate, workflow} = report;
  const lines = [
    "First-published staff originals · " + report.month + " (" + report.timeZone + ")",
    "Site " + report.site + " · Integration " + report.integration,
    "CMS census " + census.status + " · Activity export " + report.activity,
    "All published posts " + unknown(census.allPublished) + (census.publishedSource ? " (" + census.publishedSource + ")" : ""),
    "Eligible staff originals " + unknown(census.eligible) + " · Confirmed eligible in census " + unknown(census.knownEligible) +
      " · Missing origin classification " + unknown(census.unknownOrigin) + " · Missing staff first version " + unknown(census.missingStaffVersion),
    "", "Editorial review",
    "Scored originals " + unknown(qualityReview.reviewed) + (qualityReview.source ? " (" + qualityReview.source + ")" : "") +
      " · Matched review receipts on distinct originals " + unknown(qualityReview.observedReviewed) +
      " · Coverage " + percentage(qualityReview.percentOfEligible)
  ];
  if (!estimate) return [...lines, "The supplied records do not identify an eligible cohort for assessing drafting or workflow."].join("\n");
  lines.push(
    "", "Optional drafting assessment", "Checked " + estimate.checked + " · Usable " + estimate.usable +
      " · Unassessable " + estimate.unassessable + " · Unscreened " + unknown(estimate.unscreened),
    "Checked among eligible stories " + percentage(estimate.percentOfEligibleChecked) +
      " · Usable among checked revisions " + percentage(estimate.percentOfCheckedUsable),
    "Unassessable results by reason · " + Object.entries(estimate.unassessableByStatus).map(([s,n]) => s + " " + n).join(", ")
  );
  if (estimate.assessor) {
    lines.push("Method " + estimate.assessor.method + " · Reference " + estimate.assessor.reference +
      " (" + estimate.assessor.validation + ") · Evaluation population " + estimate.assessor.population +
      " (English, " + estimate.assessor.genre + ")");
  } else lines.push("The installation supplied no reference for a usable estimate.");
  if (estimate.widestReferenceIntervalPoints !== null) {
    lines.push("Widest 95% interval in the matched reference groups · " + estimate.widestReferenceIntervalPoints + " percentage points");
  }
  lines.push("", "Documented workflow on the same revisions",
    "Distinct recorded actions · Drafting " + workflow.draftingEvents + " · Feedback " + workflow.feedbackEvents,
    "Stories · Drafting alone observed " + workflow.draftingOnlyObserved +
    " · Feedback alone observed " + workflow.feedbackOnlyObserved + " · Both observed " + workflow.bothObserved +
    " · Neither observed " + unknown(workflow.neitherObserved),
    "These counts cover actions recorded by participating tools. Work outside those records is unknown.");
  return lines.join("\n");
}

const help = "Usage: node hosting/monthly-report.mjs --activity FILE [--census FILE] [--json]";
async function loadFile(path, label) {
  let text;
  try { text = await readFile(path, "utf8"); }
  catch { throw new TypeError("Could not read the " + label + " export."); }
  try { return JSON.parse(text); }
  catch { throw new TypeError("The " + label + " export contains invalid JSON."); }
}
async function run(args) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) return console.log(help);
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    requireValue(["--activity", "--census", "--json"].includes(key) && !Object.hasOwn(options, key), help);
    if (key === "--json") options[key] = true;
    else {
      requireValue(args[i + 1] && !args[i + 1].startsWith("--"), help);
      options[key] = args[++i];
    }
  }
  requireValue(options["--activity"], help);
  const activity = await loadFile(options["--activity"], "activity");
  const census = options["--census"] ? await loadFile(options["--census"], "census") : null;
  requireValue(!options["--census"] || census !== null, "The census export must be an object.");
  const result = monthlyReport(census, activity);
  console.log(options["--json"] ? JSON.stringify(result, null, 2) : readable(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
}
