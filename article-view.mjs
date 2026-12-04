import { genreGuides, ratingDecision, ratings } from "./article-review.mjs";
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

function ratingLabel(word) {
  const position = ratings.indexOf(word) + 1;
  return position ? word + " (" + position + "/" + ratings.length + ")" : word;
}

function ratingBand(word) {
  const position = ratings.indexOf(word) + 1;
  if (!position) return "unrated";
  if (position <= 2) return "developing";
  return position === 3 ? "mixed" : "strong";
}

function radar(profile) {
  const figure=el("figure",null,"quality-chart");
  const svg=svgNode("svg",{viewBox:"0 0 400 238",role:"img","aria-labelledby":"radar-title radar-desc"});
  svg.append(svgNode("title",{id:"radar-title"},"Writing quality profile"),svgNode("desc",{id:"radar-desc"},
    profile.map(row=>row.label+" — "+ratingLabel(row.rating)).join(". ")));
  const center=[200,115], radius=70;
  const point=(index,level)=>{
    const angle=2*Math.PI*index/profile.length-Math.PI/2;
    return [center[0]+Math.cos(angle)*radius*level,center[1]+Math.sin(angle)*radius*level];
  };
  const path=points=>points.map(pair=>pair.join(",")).join(" ");
  for (let level=1;level<=ratings.length;level++) svg.append(svgNode("polygon",{class:"radar-grid",points:path(profile.map((_,i)=>point(i,level/ratings.length)))}));
  const points=profile.map((row,i)=>{
    const [x,y]=point(i,1);
    svg.append(svgNode("line",{class:"radar-grid",x1:center[0],y1:center[1],x2:x,y2:y}));
    const rank=ratings.indexOf(row.rating);
    return rank<0 ? null : point(i,(rank+1)/ratings.length);
  });
  if (points.every(Boolean)) svg.append(svgNode("polygon",{class:"radar-profile",points:path(points)}));
  // Gaps represent unassessed dimensions. Drawing through the center would imply zero.
  else points.forEach((p,i)=>{
    const next=points[(i+1)%points.length];
    if(p && next) svg.append(svgNode("line",{class:"radar-edge",x1:p[0],y1:p[1],x2:next[0],y2:next[1]}));
  });
  const labels=[[200,16,"middle"],[291,81,"start"],[263,208,"middle"],[137,208,"middle"],[109,81,"end"]];
  profile.forEach((row,i)=>{
    const p=points[i];
    if (p) {
      const metadata={"data-axis":row.id,"data-band":ratingBand(row.rating)};
      svg.append(svgNode("circle",{class:"radar-hit",...metadata,cx:p[0],cy:p[1],r:11}));
      svg.append(svgNode("circle",{class:"radar-selection",...metadata,cx:p[0],cy:p[1],r:8}));
      svg.append(svgNode("circle",{class:"radar-dot",...metadata,cx:p[0],cy:p[1],r:4.4}));
    }
    const [x,y,anchor]=labels[i];
    svg.append(svgNode("text",{class:"radar-label",x,y,"text-anchor":anchor},row.label));
    svg.append(svgNode("text",{class:"radar-rating",x,y:y+17,"text-anchor":anchor},p ? ratingLabel(row.rating) : "Unrated"));
  });
  const gaps=profile.filter(r=>!ratings.includes(r.rating));
  const caption=["Each spoke is one quality. Farther out means a stronger reading.",...gaps.map(r=>r.label+" — "+r.rating+".")];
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

function quality(reading, textarea, openPassage, onSelect) {
  const {profile, genre} = reading;
  const box = el("details", null, "review-profile review-section");
  box.open = true;
  box.append(el("summary", "Quality profile"));
  const intro = el("p", "How well does this draft serve its readers? Select a rating to see which words you might keep or change.", "profile-intro-copy");
  const overview = el("div", null, "profile-overview");
  const chart = radar(profile);
  const rows = el("div", null, "quality-rows");
  rows.setAttribute("role", "group");
  rows.setAttribute("aria-label", "Five writing ratings");

  const evidence = el("section", null, "quality-evidence");
  evidence.id = "quality-evidence";
  evidence.setAttribute("aria-label", "Passage behind the rating");
  const selected = el("h4");
  selected.setAttribute("aria-live", "polite");
  const question = el("p", null, "quality-question");
  const criterion = el("a");
  criterion.target = "_blank";
  criterion.rel = "noopener";
  question.append(criterion);
  const quote = el("blockquote", null, "quality-quote");
  const mark = el("mark");
  quote.append(mark);
  const reason = el("p", null, "quality-reason");
  const action = el("p", null, "quality-action");
  const controls = el("div", null, "quality-controls");
  evidence.append(selected, question, quote, reason, action, controls);

  const buttons = new Map();
  function select(row, first = false) {
    for (const [id, control] of buttons) control.setAttribute("aria-pressed", String(id === row.id));
    for (const dot of chart.querySelectorAll(".radar-dot, .radar-selection")) {
      dot.classList.toggle("selected", dot.dataset.axis === row.id);
    }
    evidence.dataset.band = ratingBand(row.rating);
    onSelect(row);
    selected.textContent = (first ? "Start here · " : "") + row.label + " · Paragraph " + row.paragraph;
    criterion.textContent = row.question;
    criterion.href = "quality-profile.html#" + row.id;
    criterion.setAttribute("aria-label", row.question + " Read the " + row.label + " criterion in a new tab.");
    mark.textContent = row.quote;
    reason.textContent = row.reason;
    const decision = ratingDecision(row);
    action.replaceChildren(el("strong", decision.label + ". "), document.createTextNode(decision.text));
    const edit = button("Edit in draft", "link-button");
    edit.addEventListener("click", () => findPassage(textarea, row));
    const keep = button("", "link-button");
    function showDecision() {
      keep.textContent = row.kept ? "Wording kept" : "Keep this wording";
      keep.setAttribute("aria-pressed", String(!!row.kept));
    }
    keep.addEventListener("click", () => {
      row.kept = !row.kept;
      showDecision();
    });
    showDecision();
    controls.replaceChildren(edit, keep);
    if (row.id === "clarity") {
      const context = reading.findings.find(note => note.category === "reader-context");
      if (context) {
        const inspect = button("Review missing reader context", "link-button");
        inspect.addEventListener("click", () => openPassage(context));
        controls.append(inspect);
      }
    }
    if (row.relatedFact) {
      const check = button("Review this claim in Fact check", "link-button");
      check.addEventListener("click", () => openPassage(row.relatedFact));
      controls.append(check);
    }
  }
  for (const row of profile) {
    const control = button("", "quality-row");
    control.dataset.axis = row.id;
    control.dataset.band = ratingBand(row.rating);
    control.setAttribute("aria-controls", evidence.id);
    control.append(el("span", row.label), el("span", ratingLabel(row.rating), "quality-word"));
    control.addEventListener("click", () => select(row));
    buttons.set(row.id, control);
    rows.append(control);
  }
  // The chart labels are real buttons. The same five choices work by touch, mouse and keyboard.
  const surface = el("div", null, "chart-with-ratings");
  const svg = chart.querySelector("svg");
  chart.prepend(surface);
  surface.append(svg, rows);
  svg.addEventListener("click", event => {
    const id = event.target.closest("[data-axis]")?.getAttribute("data-axis");
    if (id && buttons.has(id)) {
      buttons.get(id).focus({preventScroll:true});
      buttons.get(id).click();
    }
  });
  overview.append(chart, evidence);
  const guide = genreGuides[genre];
  const purpose = el("details", null, "genre-guide");
  purpose.append(el("summary", "Reading as " + genre.toLowerCase()), el("p", guide.question));
  const more = el("a", "What the five ratings mean");
  more.href = "quality-profile.html#rings";
  more.target = "_blank";
  more.rel = "noopener";
  purpose.append(more);

  // Show a practical revision first. Article type breaks ties. Unrated qualities have no plotted position.
  const ordered = [guide.first, guide.next, ...profile.map(row => row.id)];
  const priorities = [...new Set(ordered)].map(id => profile.find(row => row.id === id));
  const first = ["Limited", "Developing", "Mixed", "Insufficient evidence", "Standout", "Strong", "Not applicable"]
    .map(label => priorities.find(row => row.rating === label)).find(Boolean);
  select(first, true);
  box.append(intro, overview, purpose);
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

function structureNote(structure, textarea, excerpt) {
  const panel = el("details", null, "review-section structure-note");
  panel.append(el("summary", excerpt ? "Across the excerpt" : "Across the article"), el("p", structure.reason));
  for (const passage of structure.passages) {
    const line = el("div", null, "structure-passage");
    line.dataset.paragraph = passage.paragraph;
    const jump = button("Find paragraph " + passage.paragraph, "link-button");
    jump.addEventListener("click", () => findPassage(textarea, passage));
    const existing = el("a","See the selected passage","structure-evidence-link");
    existing.href = "#quality-evidence";
    existing.hidden = true;
    line.append(jump, existing, el("blockquote", passage.quote, "quality-quote"));
    panel.append(line);
  }
  return panel;
}

export function showArticle(container, reading, textarea, onEdit, {expandStructure = false} = {}) {
  container.replaceChildren();
  const structure = reading.structure && structureNote(reading.structure, textarea, reading.excerpt);
  let selectedPassage;
  const profile=quality(reading,textarea,openPassage,row => {
    selectedPassage = row;
    if (!structure) return;
    for (const line of structure.querySelectorAll(".structure-passage")) {
      const quote = line.querySelector("blockquote");
      const shared = Number(line.dataset.paragraph) === row.paragraph &&
        (quote.textContent.includes(row.quote) || row.quote.includes(quote.textContent));
      quote.hidden = shared;
      line.querySelector("a").hidden = !shared;
    }
  });
  if (structure) structure.open = expandStructure;
  const count = reading.paragraphCount;
  const scopeLine = el("p", count + (count === 1 ? " paragraph" : " paragraphs") + " submitted. " +
    (reading.excerpt ? "The ratings apply only to this excerpt." : "The ratings describe this draft and cite selected passages."), "reading-scope");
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
  const firstNote=reading.findings[0];
  const repeatsOpening=firstNote && selectedPassage.quote &&
    firstNote.start < selectedPassage.end && firstNote.end > selectedPassage.start;
  const decisions=repeatsOpening ? el("details",null,"review-section passage-decisions") : null;
  let selectNote;
  function openPassage(note) {
    if (note.kind !== "editorial") facts.open=true;
    if (decisions) decisions.open=true;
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
      open.addEventListener("click",()=>openPassage(note));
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
      for (const row of reading.profile) row.kept = false;
      scopeLine.textContent = "These notes refer to the submitted version.";
      profile.replaceChildren(el("summary","Quality profile"),el("p","The draft has changed. Review it again for current ratings."));
      profile.open=true;
      updateFacts(); onEdit();
    }});
  updateFacts();
  container.append(scopeLine, facts, profile);
  if (structure) container.append(structure);
  if (decisions) {
    decisions.append(el("summary","Review passage decisions (" + reading.findings.length + ")"),title,notes);
    container.append(decisions);
  } else if (reading.findings.length) container.append(title,notes);
}
