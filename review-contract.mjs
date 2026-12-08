import { articleInput, articleCharacterLimit, articleSize, editorialInstructions, inputDigest, ratingDecision, ratings, sha256 } from "./article-review.mjs";
import { locate, paragraphs } from "./writer-review.mjs";
import { reportingRecords } from "./reporting-sources.mjs";
import { editorialRubric } from "./article-edits.mjs";

export const schemaVersion = "1.0";
export const rubricVersion = "whole-article-9";
export const reviewEngineVersion = "1.11";
export { articleCharacterLimit as characterLimit, inputDigest, sha256 };
let artifactIdentity;
export function sharedEditorialRubric() {
  // The published artifact uses UTF-8, two-space indentation and a final newline.
  artifactIdentity ??= sha256(JSON.stringify(editorialRubric, null, 2) + "\n")
    .then(digest => Object.freeze({version:editorialRubric.version, sha256:digest}));
  return artifactIdentity;
}
const allowedInput = new Set(["draftId", "draft", "genre", "source", "sources", "assignment", "question", "excerpt", "coverage"]);

export function reviewInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(key => !allowedInput.has(key))) throw new TypeError("Supply a supported review object.");
  if (typeof raw.draftId !== "string" || !raw.draftId.trim() || raw.draftId.length > 160) {
    throw new TypeError("Supply a draftId of 1 to 160 characters.");
  }
  if (raw.source != null && (typeof raw.source !== "object" || Array.isArray(raw.source) ||
      Object.keys(raw.source).some(key => key !== "name" && key !== "text"))) {
    throw new TypeError("Supply a source with a name and text.");
  }
  const article = articleInput(raw);
  if (articleSize(article) > articleCharacterLimit) throw new RangeError("The draft, question, assignment, page material and source exceed 48,000 UTF-16 code units.");
  return { draftId: raw.draftId, ...article };
}

export async function reviewMetadata(reviewer, recordedRubric) {
  if (!reviewer || typeof reviewer.provider !== "string" || typeof reviewer.model !== "string") {
    throw new TypeError("Supply the reviewing provider and model.");
  }
  const settings = Object.fromEntries(Object.entries(reviewer.settings ?? {}).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
  const identity = { provider: reviewer.provider, model: reviewer.model, settings };
  const rubric = recordedRubric ?? {version:rubricVersion, hash:await sha256(editorialInstructions)};
  const data = { schemaVersion, rubricVersion:rubric.version, rubricHash:rubric.hash, engineVersion: recordedRubric?.engineVersion ?? reviewEngineVersion, reviewer: identity };
  if (!recordedRubric) {
    data.editorialRubric = await sharedEditorialRubric();
  } else if (recordedRubric.editorialRubric) {
    data.editorialRubric = recordedRubric.editorialRubric;
  }
  return { ...data, fingerprint: await sha256(JSON.stringify(data)) };
}

function passage(record, lines, original) {
  const paragraph = 1 + lines.findIndex(line =>
    record.start >= line.start && record.end <= line.start + line.text.length);
  if (!paragraph || (record.paragraph != null && paragraph !== record.paragraph) ||
      !record.quote || original.slice(record.start, record.end) !== record.quote) {
    throw new Error("A cited passage does not match the original text.");
  }
  return { paragraph, quote: record.quote, start: record.start, end: record.end };
}

// The regular editor and the service both obtain 'reading' through readArticle.
// Keep private source text and any client-side editing state outside this result.
export async function serializeReview(raw, reading, reviewer, recordedRubric) {
  const input = reviewInput(raw);
  const draftLines = paragraphs(input.draft);
  const records = reportingRecords(input);
  const sourceLines = new Map(records.map(record => [record.name, paragraphs(record.text)]));
  const draftPassage = row => passage(row, draftLines, input.draft);
  const profile = reading.profile.map(row => {
    const rank = ratings.indexOf(row.rating);
    return { id: row.id, label: row.label, rating: row.rating, position: rank < 0 ? null : rank + 1, points:row.points ?? null,
      ...draftPassage(row), reason: row.reason, nextStep: row.nextStep, recommendation:ratingDecision(row),
      ...(row.componentScope ? {componentScope:row.componentScope} : {}) };
  });
  const claims = reading.facts.map(note => {
    let evidence = null;
    if (note.evidence) {
      const lines = sourceLines.get(note.evidence.name);
      const anchored = lines && locate(lines, note.evidence);
      if (!anchored) throw new Error("A factual citation does not match the reporting record.");
      evidence = {name:note.evidence.name, paragraph:note.evidence.paragraph, ...anchored};
    }
    return { ...draftPassage(note), kind: note.kind, reason: note.reason, evidence,
      ...(note.componentScope ? {componentScope:note.componentScope} : {}),
      ...(note.game ? {game:note.game} : {}),
      proposal: note.proposal ?? null, sourceMatch: note.sourceMatch ?? null,
      speaker: note.speaker ?? null, independentClaim: note.independentClaim === true };
  });
  const incomplete = reading.factCheckIncomplete === true;
  const factCheck = {status:!records.length ? "no-source" : incomplete ? "partial" : "complete",
    incomplete, sourceName:records.length ? records.map(record => record.name).join(" · ") : null, claims};
  const findings = reading.findings.filter(note => note.kind === "editorial").map(note => ({
    ...draftPassage(note), reason: note.reason, nextStep: note.revision ?? null,
    ...(note.componentScope ? {componentScope:note.componentScope} : {}),
    ...(note.category ? {category:note.category} : {}),
  }));
  const structure = reading.structure ? { reason: reading.structure.reason,
    passages: reading.structure.passages.map(draftPassage) } : null;
  const [meta, inputHash, draftHash] = await Promise.all([
    reviewMetadata(reviewer, recordedRubric), inputDigest(input), sha256(input.draft),
  ]);
  if (reading.inputHash !== inputHash) throw new Error("This reading belongs to a different draft, assignment or source.");
  return { ...meta, draftId: input.draftId, inputHash, draftHash, genre: reading.genre,
    ...(reading.writerAnswer ? {writerAnswer:reading.writerAnswer} : {}),
    paragraphCount: reading.paragraphCount, profile, factCheck, findings, structure,
    ...(input.coverage ? {coverage:input.coverage} : {}),
    editing:{version:"1.0", mean:reading.average ?? null, suggestions:reading.plan ?? []} };
}
