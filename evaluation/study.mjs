import {createHash} from "node:crypto";
import {axes,reviewerAssignment} from "../article-review.mjs";
import {reportingRecords} from "../reporting-sources.mjs";
import {pointCounts,pointScorecard,recordPointPair} from "./point-scores.mjs";

const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const artist = row => typeof row.writer==="string" ? row.writer : row.writer ? row.writer.provider+" / "+row.writer.model : null;
export function variantLabels(entries) {
  const writerCounts=new Map();
  for(const entry of entries) if(!entry.variant) {
    const writer=artist(entry);
    writerCounts.set(writer,(writerCounts.get(writer)||0)+1);
  }
  const labels=new Map(),used=new Set();
  for(const entry of entries) {
    const writer=artist(entry);
    const label=entry.variant||(writerCounts.get(writer)===1 && writer)||entry.draftId;
    if(used.has(label))throw new Error("Each draft of one case needs a distinct variant label.");
    labels.set(entry.draftId,label);used.add(label);
  }
  return labels;
}
function letter(index) {
  let result="";
  do {result=String.fromCharCode(65+index%26)+result;index=Math.floor(index/26)-1;} while(index>=0);
  return result;
}

export function makeBlindStudy(rows,seed,runId) {
  const groups=new Map();
  for(const row of rows){
    if(!groups.has(row.caseId)) groups.set(row.caseId,[]);
    groups.get(row.caseId).push(row);
  }
  const cases=[],key={runId,cases:[]};
  for(const [caseId,entries] of groups) {
    const id="case-"+digest(seed,"case",caseId).slice(0,16);
    const sorted=[...entries].sort((a,b)=>digest(seed,caseId,a.draftId).localeCompare(digest(seed,caseId,b.draftId)));
    const draftKeys=[],drafts=[],tracks=variantLabels(entries);
    for(const [i,row] of sorted.entries()) {
      const label=letter(i);
      draftKeys.push({label,draftId:row.draftId,writer:row.writer??null,variant:tracks.get(row.draftId)});
      const status=row.status==="running"?"indeterminate":row.status;
      // Omit the service envelope: draftId, operator metadata and generator labels can unblind a report.
      drafts.push({label,draft:row.draft,status,review:row.review ? {profile:row.review.profile.map(r=>({
        id:r.id,label:r.label,rating:r.rating,position:r.position,points:r.points??null,paragraph:r.paragraph,quote:r.quote,
        reason:r.reason,nextStep:r.nextStep,recommendation:r.recommendation
      })),scorecard:pointScorecard(row.review.profile),factCheck:row.review.factCheck}:null});
    }
    const exemplar=entries[0];
    cases.push({id,assignment:exemplar.assignment??"",genre:exemplar.genre??"Auto",
      ...(exemplar.sources ? {sources:exemplar.sources} : {source:exemplar.source??null}),
      ...(exemplar.excerpt?{excerpt:true}:{}),drafts});
    key.cases.push({id,caseId,drafts:draftKeys});
  }
  cases.sort((a,b)=>a.id.localeCompare(b.id));
  return {study:{format:"slopcheck-blind-study/1",runId,axes:axes.map(({id,label})=>({id,label})),cases},key};
}

// This object can leave the coordinator's machine. Select each shareable field,
// including nested ones, so new reviewer or provenance fields stay private.
export function editorBallot(study) {
  return {
    format:"slopcheck-editor-ballot/1",runId:study.runId,
    axes:axes.map(({id,label,question})=>({id,label,question})),
    cases:study.cases.map(c=>({
      id:c.id,assignment:reviewerAssignment(c.assignment)??"",genre:c.genre,
      ...(c.excerpt?{excerpt:true}:{}),
      ...(c.sources ? {sources:c.sources.map(record => ({text:record.text}))} : {source:c.source?{text:c.source.text}:null}),
      drafts:c.drafts.map(({label,draft})=>({label,draft}))
    }))
  };
}

export const judgmentFormats={
  independent:"slopcheck-independent-judgments/1",
  comparison:"slopcheck-comparison-notes/1",
  legacy:"slopcheck-editor-judgments/1"
};

function ballotsFor(study,ballot) {
  if(ballot?.format===judgmentFormats.comparison) throw new Error("These notes came from the comparison report. Use a return from the independent editor ballot.");
  if(ballot?.format===judgmentFormats.legacy) throw new Error("This older file did not record its origin. Keep it for the debrief. Use the current independent ballot for a blind reading.");
  if(ballot?.format!==judgmentFormats.independent || ballot.runId!==study.runId ||
      typeof ballot.editor!=="string" || !ballot.editor.trim() || !Array.isArray(ballot.cases)) throw new Error("Choose an independent editor judgment file from this run with an editor label.");
  if(!["forward","reverse"].includes(ballot.order)) throw new Error("Choose a return that records the ballot’s reading order.");
  const decisions=[],cases=new Map(study.cases.map(c=>[c.id,c])),seen=new Set();
  const visited=new Set();
  const assignments={finished:0,inProgress:0,unvisited:study.cases.length};
  for(const input of ballot.cases) {
    const c=cases.get(input?.id);
    if(!c || typeof input.sealed!=="boolean" || !Array.isArray(input.drafts)) throw new Error("The editor file contains an unrecognized assignment or completion status.");
    if(visited.has(input.id)) throw new Error("The editor file contains a repeated assignment.");
    visited.add(input.id);
    assignments.unvisited--;
    if(!input.sealed) {
      assignments.inProgress++;
      continue;
    }
    assignments.finished++;
    for(const d of input.drafts) {
      const source=c.drafts.find(draft=>draft.label===d.draft);
      const item=c.id+"/"+d.draft;
      if(!source||seen.has(item)) throw new Error("The editor file contains an unknown or repeated draft.");
      seen.add(item);
      const verdict=d.sourceVerdict||"unassessed";
      if(!["unassessed","sound","concern","insufficient record"].includes(verdict))
        throw new Error("The editor file contains an unknown source judgment.");
      if(d.factQuote && !source.draft.includes(d.factQuote)) throw new Error("An editor's factual claim could not be found in the draft.");
      if(d.sourceQuote && !reportingRecords(c).some(record => record.text.includes(d.sourceQuote))) throw new Error("An editor's supporting passage could not be found in the source.");
      for(const axis of axes){
        const human=d.ratings?.[axis.id]??null;
        if(human!==null && !(Number.isInteger(human)&&human>=1&&human<=5)) throw new Error("An editor rating is outside the five-level scale.");
        const quote=d.quotes?.[axis.id]??null;
        if(quote && !source.draft.includes(quote)) throw new Error("An editor quotation could not be found in the blinded draft.");
        const reading=source.review?.profile.find(row=>row.id===axis.id);
        decisions.push({case:c.id,draft:d.draft,axis:axis.id,human,model:reading?.position??null,modelPoints:reading?.points??null,
          editorQuote:quote,editorNote:d.notes?.[axis.id]??null,reviewerQuote:reading?.quote??null,
          ...(axis.id===axes[0].id?{sourceVerdict:verdict,factNote:d.factNote||null,factQuote:d.factQuote||null,sourceQuote:d.sourceQuote||null}:{})});
      }
    }
  }
  if(!assignments.finished) throw new Error("Finish at least one assignment in the independent editor ballot before including it in the summary.");
  return {decisions,assignments};
}

export function summarizeStudy(study,key,ballots) {
  const result={runId:study.runId,cases:study.cases.length,drafts:0,states:{},factChecks:{},claims:{},sourceByVariant:[],pairs:[],editors:[],editorAgreement:[]};
  const variantSources=new Map();
  const pairs=new Map(),lookup=new Map(key.cases.map(c=>[c.id,c]));
  for(const c of study.cases){
    const mapping=new Map(lookup.get(c.id).drafts.map(d=>[d.label,d.variant]));
    const ordered=[...c.drafts].sort((a,b)=>mapping.get(a.label).localeCompare(mapping.get(b.label)));
    for(const d of ordered){
      result.drafts++;
      result.states[d.status]=(result.states[d.status]||0)+1;
      const variant=mapping.get(d.label);
      if(!variantSources.has(variant))variantSources.set(variant,{variant,plannedDrafts:0,reviewedDrafts:0,checkedClaims:0,factChecks:{},claims:{}});
      const source=variantSources.get(variant);source.plannedDrafts++;
      if(!d.review) continue;
      source.reviewedDrafts++;
      const f=d.review.factCheck;result.factChecks[f.status]=(result.factChecks[f.status]||0)+1;
      source.factChecks[f.status]=(source.factChecks[f.status]||0)+1;source.checkedClaims+=f.claims.length;
      for(const claim of f.claims) {
        const k=claim.kind==="source-match" && claim.proposal?.kind?"proposed-"+claim.proposal.kind:claim.kind;
        result.claims[k]=(result.claims[k]||0)+1;
        source.claims[k]=(source.claims[k]||0)+1;
      }
    }
    for(let i=0;i<ordered.length;i++) for(let j=i+1;j<ordered.length;j++){
      const left=ordered[i],right=ordered[j],variants=[mapping.get(left.label),mapping.get(right.label)],k=JSON.stringify(variants);
      if(!pairs.has(k)) pairs.set(k,{variants,cases:0,
        axes:Object.fromEntries(axes.map(a=>[a.id,{leftHigher:0,rightHigher:0,ties:0,unrated:0,missing:0}])),
        pointAxes:Object.fromEntries(axes.map(a=>[a.id,pointCounts()]))});
      const pair=pairs.get(k);pair.cases++;
      for(const axis of axes){
        const bucket=pair.axes[axis.id];
        const first=left.review?.profile.find(p=>p.id===axis.id),second=right.review?.profile.find(p=>p.id===axis.id);
        recordPointPair(pair.pointAxes[axis.id],first,second);
        if(!left.review||!right.review){bucket.missing++;continue;}
        const a=first?.position,b=second?.position;
        if(!Number.isInteger(a)||!Number.isInteger(b)) bucket.unrated++;
        else if(a>b) bucket.leftHigher++;
        else if(b>a) bucket.rightHigher++;
        else bucket.ties++;
      }
    }
  }
  result.pairs=[...pairs.values()];
  result.sourceByVariant=[...variantSources.values()];
  const editorNames=new Set();
  for(const ballot of ballots){
    const {decisions,assignments}=ballotsFor(study,ballot);
    const editor=ballot.editor.trim(),label=editor.normalize("NFC").toLowerCase();
    if(editorNames.has(label)) throw new Error("Use one file per independent editor and a distinct editor label.");
    editorNames.add(label);
    const perAxis=Object.fromEntries(axes.map(a=>[a.id,{compared:0,agree:0,disagree:0,unassessed:result.drafts}]));
    for(const d of decisions){
      if(d.human===null||d.model===null) continue;
      const axis=perAxis[d.axis];axis.compared++;axis.unassessed--;axis[d.human===d.model?"agree":"disagree"]++;
    }
    result.editors.push({editor,order:ballot.order,assignments,axes:perAxis,decisions});
  }
  for(let i=0;i<result.editors.length;i++)for(let j=i+1;j<result.editors.length;j++){
    const left=result.editors[i],right=result.editors[j];
    const byPassage=new Map(right.decisions.map(d=>[JSON.stringify([d.case,d.draft,d.axis]),d]));
    const byAxis=Object.fromEntries(axes.map(a=>[a.id,{compared:0,agree:0,disagree:0,unassessed:result.drafts}]));
    for(const decision of left.decisions){
      const other=byPassage.get(JSON.stringify([decision.case,decision.draft,decision.axis]));
      if(decision.human==null||other?.human==null)continue;
      const tally=byAxis[decision.axis];tally.compared++;tally.unassessed--;
      tally[decision.human===other.human?"agree":"disagree"]++;
    }
    result.editorAgreement.push({editors:[left.editor,right.editor],axes:byAxis});
  }
  return result;
}
