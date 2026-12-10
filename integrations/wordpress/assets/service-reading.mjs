import {inputDigest,sha256,reviewInput,schemaVersion} from "../engine/review-contract.mjs";
import {paragraphs} from "../engine/writer-review.mjs";
import {axes,editorialRubric,storyAverage} from "../engine/article-edits.mjs";
import {ratings} from "../engine/article-review.mjs";
import {reportingRecords} from "../engine/reporting-sources.mjs";

function anchored(text, lines, item) {
  const line=lines[item?.paragraph-1];
  return !!line && Number.isInteger(item.start) && Number.isInteger(item.end) && typeof item.quote==="string" &&
    item.quote.length>0 && item.start>=line.start && item.end<=line.start+line.text.length &&
    text.slice(item.start,item.end)===item.quote;
}

// Machine results contain exact offsets. Confirm every actionable anchor against this
// WordPress snapshot before the shared interface can offer a passage decision.
export async function serviceReading(raw, result) {
  const input=reviewInput(raw), lines=paragraphs(input.draft), records=reportingRecords(input);
  const invalid=()=>{throw new Error("The review cites different words or a different draft. Your WordPress post has not been edited.");};
  if (!result || result.schemaVersion!==schemaVersion || result.draftId!==input.draftId ||
      result.inputHash!==await inputDigest(input) || result.draftHash!==await sha256(input.draft) ||
      result.paragraphCount!==lines.length || result.profile?.length!==5 ||
      !Array.isArray(result.findings) || !Array.isArray(result.factCheck?.claims) ||
      !Array.isArray(result.editing?.suggestions)) invalid();
  const atDraft=item=>anchored(input.draft,lines,item);
  const byName=new Map(records.map(record=>[record.name,{...record,lines:paragraphs(record.text)}]));
  const evidence=item=>{
    const record=byName.get(item?.name);
    return record && anchored(record.text,record.lines,item);
  };
  const allowed=new Set(axes.map(d=>d.id));
  for (const row of result.profile) {
    if (!allowed.delete(row.id) || !atDraft(row) || (row.points!=null && (!Number.isInteger(row.points) || row.points<0 || row.points>100)) ||
        (!ratings.includes(row.rating) && !editorialRubric.unassessed.includes(row.rating)) || typeof row.reason!=="string") invalid();
  }
  const facts=result.factCheck.claims.map(item=>{
    if (!atDraft(item) || (item.evidence && !evidence(item.evidence))) invalid();
    return {...item,original:item.quote,decision:"open",...(item.evidence?{evidence:{...item.evidence,context:byName.get(item.evidence.name).lines[item.evidence.paragraph-1].text}}:{})};
  });
  const editorial=result.findings.map(item=>{
    if (!atDraft(item)) invalid();
    return {...item,original:item.quote,kind:"editorial",decision:"open",title:item.category==="reader-context"?"Context the reader needs":"Editorial note",revision:item.nextStep};
  });
  for (const edit of result.editing.suggestions) {
    if (!atDraft(edit) || (edit.kind==="move" && (!lines[edit.beforeParagraph-1] || lines[edit.beforeParagraph-1].text!==edit.destinationText))) invalid();
  }
  if (result.structure && !result.structure.passages?.every(atDraft)) invalid();
  const answer=result.writerAnswer;
  if (answer?.passage && !atDraft(answer.passage)) invalid();
  if (answer?.evidence && !evidence(answer.evidence)) invalid();
  const profile=result.profile.map(row=>({...row,relatedFact:facts.find(f=>row.start<f.end && row.end>f.start && f.kind!=="viewpoint")}));
  return {inputHash:result.inputHash,genre:result.genre,paragraphCount:lines.length,profile,average:storyAverage(profile),
    facts,findings:[...facts,...editorial],plan:result.editing.suggestions,structure:result.structure,omitted:0,
    factCheckIncomplete:result.factCheck.incomplete,sourceName:records.map(r=>r.name).join(" · "),sourceRecords:records,
    recordText:records.map(r=>r.text).join("\n\n"),writerAnswer:answer,coverage:input.coverage,excerpt:input.excerpt};
}
