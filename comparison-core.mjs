import {axes, ratings} from "./article-review.mjs";
import {checkedCoverage} from "./article-coverage.mjs";
import {checkedReporting,reportingInput} from "./reporting-sources.mjs";
import {pointValue, storyAverage} from "./article-edits.mjs";
import {paragraphs} from "./writer-review.mjs";

export const portableFormat = "slopcheck-comparison-draft/1";

function passageMatches(text, citation, lines) {
  if (!citation || typeof citation.quote !== "string" || !citation.quote ||
      !Number.isInteger(citation.start) || !Number.isInteger(citation.end)) return false;
  const line = lines[citation.paragraph - 1];
  return Number.isInteger(citation.paragraph) && line && citation.start >= line.start &&
    citation.end <= line.start + line.text.length && citation.end > citation.start &&
    text.slice(citation.start, citation.end) === citation.quote;
}

export function portableDraft(input, review) {
  if (!input || typeof input.draft !== "string" || !input.draft.trim()) throw new Error("Supply the original draft text.");
  const article = {draft:input.draft, genre:input.genre || "Auto"};
  if (input.excerpt === true) article.excerpt = true;
  if (input.coverage) article.coverage = checkedCoverage(input.coverage);
  if (input.assignment) article.assignment = input.assignment;
  if (input.question !== undefined) {
    if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 600)
      throw new Error("Use 1 to 600 characters for your editorial question.");
    article.question = input.question;
  }
  const sources = checkedReporting(input);
  if (sources.length) Object.assign(article,reportingInput(sources));
  if (!review) return {format:portableFormat,input:article,review:null};
  const lines = paragraphs(article.draft);
  if (review.schemaVersion !== "1.0" || !Array.isArray(review.profile) || review.profile.length !== axes.length ||
      !review.factCheck || !Array.isArray(review.factCheck.claims)) throw new Error("Choose a version 1 Synthesis Story Review article review.");
  for (const axis of axes) {
    const row = review.profile.find(item => item.id === axis.id);
    if (!passageMatches(article.draft,row,lines)) throw new Error("A rating's quoted passage does not match this draft.");
    if (row.points != null && pointValue(row.rating,row.points) == null) throw new Error("The point score disagrees with the recorded rating.");
    const index = ratings.indexOf(row.rating);
    if (index < 0 && !["Not applicable","Insufficient evidence"].includes(row.rating) ||
        row.position !== (index < 0 ? null : index + 1)) throw new Error("A rating label and its position disagree.");
  }
  if (review.editing && review.editing.mean !== storyAverage(review.profile)) throw new Error("The story score disagrees with the five dimensions.");
  if (article.question || review.writerAnswer) {
    const answer = review.writerAnswer;
    if (!article.question || answer?.question !== article.question ||
        !["editorial","source","needs-reporting","unavailable"].includes(answer.kind) ||
        typeof answer.text !== "string" || !answer.text.trim() || answer.text.length > 1200 ||
        ((answer.passage || answer.kind !== "unavailable") && !passageMatches(article.draft,answer.passage,lines))) {
      throw new Error("The editor’s answer does not match the question and draft.");
    }
    if (answer.kind === "source" || answer.evidence) {
      const record = sources.find(record => record.name === answer.evidence?.name);
      if (!record || !passageMatches(record.text,answer.evidence,paragraphs(record.text)))
        throw new Error("The answer’s source quotation does not match the named record.");
    }
  }
  for (const claim of review.factCheck.claims) {
    if (!passageMatches(article.draft,claim,lines)) throw new Error("A fact-check passage does not match this draft.");
    if (claim.evidence) {
      const source = sources.find(record => record.name === claim.evidence.name);
      if (!source || !passageMatches(source.text,claim.evidence,paragraphs(source.text)))
        throw new Error("A source quotation does not match the supplied reporting record.");
    }
  }
  return {format:portableFormat,input:article,review};
}

export function levelComparison(left, right, {points=false}={}) {
  return axes.map(axis => {
    const a = left?.find(row=>row.id===axis.id), b = right?.find(row=>row.id===axis.id);
    let outcome = "unrated";
    const scale=points && Number.isInteger(a?.points) && Number.isInteger(b?.points) ? "points" : "position";
    if (Number.isInteger(a?.[scale]) && Number.isInteger(b?.[scale])) {
      outcome = b[scale] > a[scale] ? "increase" : b[scale] < a[scale] ? "decrease" : "tie";
    }
    return {...axis,left:a,right:b,outcome};
  });
}

// Anchor unchanged paragraphs first. Pair only the intervening edit blocks, so an insertion
// does not turn every later paragraph into an apparent rewrite.
function matchingLines(left, right) {
  const matches = [];
  let start = 0, endLeft = left.length, endRight = right.length;
  while (start < endLeft && start < endRight && left[start] === right[start]) { matches.push([start,start]); start++; }
  while (endLeft > start && endRight > start && left[endLeft-1] === right[endRight-1]) {endLeft--;endRight--;}
  const n = endLeft-start, m=endRight-start;
  if (n*m <= 1_000_000) {
    const width=m+1, scores = new Uint32Array((n+1)*width);
    for (let i=n-1;i>=0;i--) for(let j=m-1;j>=0;j--) {
      scores[i*width+j] = left[start+i]===right[start+j] ? 1+scores[(i+1)*width+j+1] :
        Math.max(scores[(i+1)*width+j], scores[i*width+j+1]);
    }
    let i=0,j=0;
    while(i<n && j<m) {
      if(left[start+i]===right[start+j]) {matches.push([start+i,start+j]);i++;j++;}
      else if(scores[(i+1)*width+j]>=scores[i*width+j+1]) i++;
      else j++;
    }
  } else {
    // Bound memory even for thousands of short lines. Use exact, monotone anchors.
    const positions = new Map();
    for(let j=start;j<endRight;j++) {
      if(!positions.has(right[j])) positions.set(right[j],[]);
      positions.get(right[j]).push(j);
    }
    const cursors=new Map();
    let minRight=start;
    for(let i=start;i<endLeft;i++) {
      const slots=positions.get(left[i]); if(!slots) continue;
      let p=cursors.get(left[i]) || 0;
      while(p<slots.length && slots[p]<minRight) p++;
      cursors.set(left[i],p+1);
      if(p<slots.length) { matches.push([i,slots[p]]);minRight=slots[p]+1; }
    }
  }
  while(endLeft<left.length) matches.push([endLeft++,endRight++]);
  return matches;
}

export function changedParagraphs(before, after) {
  const a=paragraphs(before).map(p=>p.text), b=paragraphs(after).map(p=>p.text);
  const rows=[];
  const add=(kind,i,j)=>rows.push({kind,left:i==null?null:a[i],right:j==null?null:b[j],
    leftNumber:i==null?null:i+1,rightNumber:j==null?null:j+1});
  let i=0,j=0;
  for(const [nextI,nextJ] of [...matchingLines(a,b),[a.length,b.length]]) {
    while(i<nextI && j<nextJ) add("changed",i++,j++);
    while(i<nextI) add("removed",i++,null);
    while(j<nextJ) add("added",null,j++);
    if(i<a.length && j<b.length) add("same",i++,j++);
  }
  return rows;
}

export function changedWords(before, after) {
  const a=before.match(/\s+|[^\s]+/gu)||[], b=after.match(/\s+|[^\s]+/gu)||[];
  let first=0, endA=a.length, endB=b.length;
  while(first<endA && first<endB && a[first]===b[first]) first++;
  while(endA>first && endB>first && a[endA-1]===b[endB-1]) {endA--;endB--;}
  return {prefix:a.slice(0,first).join(""),before:a.slice(first,endA).join(""),
    after:b.slice(first,endB).join(""),suffix:a.slice(endA).join("")};
}
