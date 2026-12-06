import { HistoryError, invalid } from "./history-access.mjs";
import { reportingRecords } from "../reporting-sources.mjs";

function key(passage, name) {
  return JSON.stringify([passage.name ?? name,passage.paragraph,passage.quote]);
}

// Start from the server-validated reading. A selection can retain an existing
// anchored quotation, never introduce new text into the stored reporting.
export function retainReporting(input, review, selection = {mode:"none"}, allowFull = false) {
  if (!selection || typeof selection !== "object" || Array.isArray(selection)) throw invalid();
  const {mode} = selection;
  if (!["none","excerpts","full"].includes(mode) || Object.keys(selection).length !== (mode === "excerpts" ? 2 : 1)) throw invalid();
  const records = reportingRecords(input);
  if (mode !== "none" && !records.length) throw invalid();
  const facts = review.factCheck;
  if (mode === "full") {
    if (!allowFull) throw new HistoryError(403,"This installation does not keep full reporting attachments.");
    return {input, review:{...review, factCheck:{...facts, sourceRetention:mode}}};
  }
  const kept = new Set();
  if (mode === "excerpts") {
    const available = new Set(facts.claims.filter(c=>c.evidence).map(c=>key(c.evidence)));
    const excerpts = selection.excerpts;
    if (!Array.isArray(excerpts) || !excerpts.length || excerpts.length > available.size) throw invalid();
    for (const passage of excerpts) {
      if (!passage || typeof passage !== "object" || Array.isArray(passage) || Object.keys(passage).some(k=>!["name","paragraph","quote"].includes(k)) ||
          (records.length > 1 && typeof passage.name !== "string") ||
          !Number.isSafeInteger(passage.paragraph) || typeof passage.quote !== "string") throw invalid();
      const id = key(passage,records[0].name);
      if (!available.has(id) || kept.has(id)) throw invalid();
      kept.add(id);
    }
  }
  const claims = facts.claims.map(claim => {
    if (!claim.evidence || kept.has(key(claim.evidence))) return claim;
    return {...claim,evidence:null,sourceQuoteOmitted:true};
  });
  const {sources, ...withoutRecords} = input;
  const keptNames = [...new Set(claims.filter(claim => claim.evidence).map(claim => claim.evidence.name))];
  return {input:{...withoutRecords,source:null}, review:{...review, factCheck:{...facts,sourceRetention:mode,
    sourceName:keptNames.length ? keptNames.join(" · ") : null, claims}}};
}
