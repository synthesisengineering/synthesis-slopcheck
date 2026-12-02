import { genreGuides, ratings } from "./article-review.mjs";
import { currentFinding, paragraphs } from "./writer-review.mjs";
import { showWritingNotes } from "./writer-view.mjs";

function el(tag, text, name) {
  const node=document.createElement(tag);
  if (text) node.textContent=text;
  if (name) node.className=name;
  return node;
}
function button(label, name) {
  const b=el("button",label,name); b.type="button"; return b;
}
function svgNode(tag, attrs, text) {
  const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  if(text) node.textContent=text;
  return node;
}

function ratingLabel(word, positions) {
  const position = ratings.indexOf(word) + 1;
  return positions && position ? word + " (" + position + "/3)" : word;
}

function radar(profile, positions) {
  const figure=el("figure",null,"quality-chart");
  const svg=svgNode("svg",{viewBox:"28 -4 344 226",role:"img","aria-labelledby":"radar-title radar-desc"});
  svg.append(svgNode("title",{id:"radar-title"},"Writing quality profile"),svgNode("desc",{id:"radar-desc"},
    profile.map(row=>row.label+" — "+ratingLabel(row.rating, positions)).join(". ")));
  const center=[200,110], radius=62;
  const point=(index,level)=>{
    const angle=2*Math.PI*index/profile.length-Math.PI/2;
    return [center[0]+Math.cos(angle)*radius*level,center[1]+Math.sin(angle)*radius*level];
  };
  const path=points=>points.map(pair=>pair.join(",")).join(" ");
  for (let level=1;level<=3;level++) svg.append(svgNode("polygon",{class:"radar-grid",points:path(profile.map((_,i)=>point(i,level/3)))}));
  const points=profile.map((row,i)=>{
    const [x,y]=point(i,1);
    svg.append(svgNode("line",{class:"radar-grid",x1:center[0],y1:center[1],x2:x,y2:y}));
    const rank=ratings.indexOf(row.rating);
    return rank<0 ? null : point(i,(rank+1)/3);
  });
  if (points.every(Boolean)) svg.append(svgNode("polygon",{class:"radar-profile",points:path(points)}));
  // Gaps represent unassessed dimensions. Drawing through the center would imply zero.
  else points.forEach((p,i)=>{
    const next=points[(i+1)%points.length];
    if(p && next) svg.append(svgNode("line",{class:"radar-edge",x1:p[0],y1:p[1],x2:next[0],y2:next[1]}));
  });
  const labels=[[200,15,"middle"],[274,86,"start"],[247,193,"middle"],[152,193,"middle"],[126,86,"end"]];
  profile.forEach((row,i)=>{
    const p=points[i];
    if(p) svg.append(svgNode("circle",{class:"radar-dot",cx:p[0],cy:p[1],r:3.6}));
    const [x,y,anchor]=labels[i];
    svg.append(svgNode("text",{class:"radar-label",x,y,"text-anchor":anchor},row.label));
    svg.append(svgNode("text",{class:"radar-rating",x,y:y+17,"text-anchor":anchor},p ? ratingLabel(row.rating, positions) : "Unrated"));
  });
  const gaps=profile.filter(r=>!ratings.includes(r.rating));
  const caption=["Rings from the center outward: Limited, Mixed, Strong.",...gaps.map(r=>r.label+" — "+r.rating+".")];
  figure.append(svg,el("figcaption",caption.join(" ")));
  return figure;
}

function findPassage(textarea, passage) {
  for (let parent = textarea.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === "DETAILS") parent.open = true;
  }
  textarea.focus();
  textarea.setSelectionRange(passage.start, passage.end);
}

function quality(reading, textarea, openFact) {
  const {profile, genre} = reading;
  const box=el("details",null,"review-profile review-section"); box.open=true;
  box.append(el("summary","Quality profile"));
  const formats=el("div",null,"review-formats");
  formats.setAttribute("role","group"); formats.setAttribute("aria-label","Quality profile format");
  const text=button("Ratings"), chart=button("Radar chart");
  const rows=el("div",null,"quality-rows");
  const labels = [];
  const details = new Map();
  for (const row of profile) {
    const detail=el("details",null,"quality-row");
    const heading=el("summary");
    const word = el("span",row.rating,"quality-word");
    labels.push(word);
    details.set(row.id, detail);
    heading.append(el("span",row.label),word);
    const quote=el("blockquote",null,"quality-quote"); quote.append(el("mark",row.quote));
    const jump=button("Find in draft","link-button");
    jump.addEventListener("click",()=>findPassage(textarea,row));
    if (reading.paragraphCount > 1) detail.append(heading, el("small","Paragraph " + row.paragraph,"passage-location"));
    else detail.append(heading);
    detail.append(quote,el("p",row.reason),jump);
    if (row.relatedFact) {
      const verification = button("Review this claim in Fact check","link-button");
      verification.addEventListener("click",()=>openFact(row.relatedFact));
      detail.append(verification);
    }
    rows.append(detail);
  }
  const scale = el("label", null, "scale-switch");
  const positions = el("input"); positions.type = "checkbox";
  scale.append(positions, " Show scale positions");
  let shape=radar(profile, false);
  positions.addEventListener("change", () => {
    profile.forEach((row, i) => { labels[i].textContent = ratingLabel(row.rating, positions.checked); });
    const updated = radar(profile, positions.checked);
    updated.hidden = shape.hidden;
    shape.replaceWith(updated);
    shape = updated;
  });
  function select(useChart) {
    text.setAttribute("aria-pressed",String(!useChart)); chart.setAttribute("aria-pressed",String(useChart));
    rows.hidden=useChart; shape.hidden=!useChart;
  }
  text.addEventListener("click",()=>select(false)); chart.addEventListener("click",()=>select(true));
  formats.append(text,chart,scale);
  const guide = genreGuides[genre];
  const purpose = el("details", null, "genre-guide");
  purpose.append(el("summary", "Reading as " + genre.toLowerCase()), el("p", guide.question));
  const priorities = el("p", "Start with ");
  [guide.first, guide.next].forEach((id, i) => {
    if (i) priorities.append(" and ");
    const row = profile.find(item => item.id === id);
    const show = button(row.label, "link-button");
    show.addEventListener("click", () => {
      select(false);
      const detail = details.get(id);
      detail.open = true;
      detail.querySelector("summary").focus();
    });
    priorities.append(show);
  });
  priorities.append(". Each rating has its own evidence.");
  purpose.append(priorities);
  box.append(purpose, formats, rows, shape);
  select(false);
  return box;
}

const factLabels={"fact-to-check":"Needs checking","source-match":"Check source match",supported:"Supported",
  contradicted:"Contradicted",unconfirmed:"Insufficient evidence",viewpoint:"Attributed view",advice:"Compare advice","needs-recheck":"Edited · check again"};

function manualReview(textarea, recordText) {
  const panel = el("details", null, "review-options");
  panel.append(el("summary", recordText ? "Compare the draft and record yourself" : "Review draft passages yourself"));
  const body = el("div");
  panel.append(body);
  panel.addEventListener("toggle", () => {
    if (!panel.open) return;
    body.replaceChildren();
    if (recordText) body.append(el("h4", "Reporting record"), el("blockquote", recordText, "excerpt"));
    for (const [i, passage] of paragraphs(textarea.value).entries()) {
      const jump = button("Find paragraph " + (i + 1) + " in draft", "link-button");
      jump.addEventListener("click", () => findPassage(textarea, {
        start:passage.start, end:passage.start + passage.text.length,
      }));
      body.append(el("p", passage.text), jump);
    }
  });
  return panel;
}

function structureNote(structure, textarea) {
  const panel = el("details", null, "review-section structure-note");
  panel.append(el("summary", "Across the article"), el("p", structure.reason));
  for (const passage of structure.passages) {
    const line = el("div", null, "structure-passage");
    const jump = button("Find paragraph " + passage.paragraph, "link-button");
    jump.addEventListener("click", () => findPassage(textarea, passage));
    line.append(jump, el("blockquote", passage.quote, "quality-quote"));
    panel.append(line);
  }
  return panel;
}

export function showArticle(container, reading, textarea, onEdit, {expandStructure = false} = {}) {
  container.replaceChildren();
  const profile=quality(reading,textarea,openFact);
  const structure = reading.structure && structureNote(reading.structure, textarea);
  if (structure) structure.open = expandStructure;
  const scopeLine = el("p", reading.paragraphCount === 1 ? "1 paragraph submitted" :
    "All " + reading.paragraphCount + " submitted paragraphs included in the reading", "reading-scope");
  const facts=el("details",null,"review-section fact-panel");
  const summary=el("summary"), status=el("span",null,"fact-status");
  summary.append(el("span","Fact check")," ",status);
  let scope = "No independent source was checked. Add a reporting record to verify a claim.";
  if (reading.sourceName) scope = reading.factCheckIncomplete
    ? "Check the passages against “" + reading.sourceName + "”. Other details in the draft may also need checking."
    : "Selected claims compared with “" + reading.sourceName + "”. Other claims may still need checking.";
  const list=el("ul",null,"fact-list");
  facts.append(summary,el("p",scope),list);
  const manual = reading.factCheckIncomplete || (reading.sourceName && reading.paragraphCount > 1)
    ? manualReview(textarea, reading.recordText) : null;
  if (manual) facts.append(manual);
  const notes=el("div",null,"article-passages"); notes.id="article-passages";
  const title=el("h3","Passages to review"); title.tabIndex=-1;
  let selectNote;
  function openFact(note) {
    facts.open=true;
    selectNote?.(note);
    title.focus();
  }
  function updateFacts() {
    list.replaceChildren();
    let conflicts=0, pending=0, unchecked=0, advice=0;
    for (const note of reading.facts) {
      const kind=currentFinding(note).kind;
      if(kind==="contradicted") conflicts++;
      if(kind==="source-match") pending++;
      if(kind==="advice" && note.decision!=="kept") advice++;
      const needsCheck = ["fact-to-check", "unconfirmed", "needs-recheck"].includes(kind);
      if (needsCheck) unchecked++;
      const item=el("li"); const open=button("", "fact-link");
      const label = kind==="advice" && note.decision==="kept" ? "Advice kept" : factLabels[kind];
      const state=el("span",label || "Needs review","fact-state");
      state.classList.toggle("unchecked", needsCheck || kind === "source-match");
      state.classList.toggle("contradicted",kind === "contradicted");
      open.append(el("span",note.quote || "Removed passage"),state);
      open.addEventListener("click",()=>openFact(note));
      item.append(open); list.append(item);
    }
    const count=reading.facts.length;
    const parts=[];
    if (reading.factCheckIncomplete) parts.push("Incomplete");
    if(conflicts) parts.push(conflicts+(conflicts===1?" contradiction":" contradictions"));
    if(pending) parts.push(pending+(pending===1?" source match to confirm":" source matches to confirm"));
    if (unchecked) parts.push(unchecked + (unchecked === 1 ? " claim to check" : " claims to check"));
    if (advice) parts.push(advice + (advice === 1 ? " piece of advice to weigh" : " pieces of advice to weigh"));
    if(!parts.length) parts.push(count ? count+(count===1?" passage":" passages") : "No claims identified");
    status.textContent=parts.join(" · ");
    status.classList.toggle("incomplete", !!reading.factCheckIncomplete);
    status.classList.toggle("has-conflict",conflicts > 0);
    if(!count) list.append(el("li", reading.factCheckIncomplete
      ? "The reader could not identify specific claims to check. Review the draft passages against your reporting."
      : "This reading identified no checkable claims."));
  }
  selectNote=showWritingNotes(notes,textarea.value,reading.findings,{textarea,recordText:reading.recordText,paginate:true,
    onDecision:updateFacts,onEdit:()=>{
      if (manual) manual.open = false;
      structure?.remove();
      scopeLine.textContent = "These notes refer to the submitted version.";
      profile.replaceChildren(el("summary","Quality profile"),el("p","The draft has changed. Review it again for current ratings."));
      profile.open=true;
      updateFacts(); onEdit();
    }});
  updateFacts();
  container.append(scopeLine, facts);
  if (structure) container.append(structure);
  container.append(profile);
  if(reading.findings.length) container.append(title,notes);
}
