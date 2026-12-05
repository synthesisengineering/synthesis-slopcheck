import { HistoryError, invalid } from "./history-access.mjs";

function key(passage) {
  return JSON.stringify([passage.paragraph,passage.quote]);
}

// Start from the server-validated reading. A selection can retain an existing
// anchored quotation, never introduce new text into the stored reporting.
export function retainReporting(input, review, selection = {mode:"none"}, allowFull = false) {
  if (!selection || typeof selection !== "object" || Array.isArray(selection)) throw invalid();
  const {mode} = selection;
  if (!["none","excerpts","full"].includes(mode) || Object.keys(selection).length !== (mode === "excerpts" ? 2 : 1)) throw invalid();
  if (mode !== "none" && !input.source) throw invalid();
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
      if (!passage || typeof passage !== "object" || Array.isArray(passage) || Object.keys(passage).length !== 2 ||
          !Number.isSafeInteger(passage.paragraph) || typeof passage.quote !== "string") throw invalid();
      const id = key(passage);
      if (!available.has(id) || kept.has(id)) throw invalid();
      kept.add(id);
    }
  }
  const claims = facts.claims.map(claim => {
    if (!claim.evidence || kept.has(key(claim.evidence))) return claim;
    return {...claim,evidence:null,sourceQuoteOmitted:true};
  });
  return {input:{...input,source:null}, review:{...review, factCheck:{...facts,sourceRetention:mode,
    sourceName:mode === "excerpts" ? facts.sourceName : null, claims}}};
}
