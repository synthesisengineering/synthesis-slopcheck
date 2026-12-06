import { genreGuides, ratingDecision, ratings } from "./article-review.mjs";
import { currentFinding, paragraphs, locate } from "./writer-review.mjs";
import { findingNote, passageNote, showWritingNotes, sourceReason, markChangedWords } from "./writer-view.mjs";
import {materialPanel} from "./material-view.mjs";
import { applySuggestion, revisionPassages } from "./article-edits.mjs";
import {changedWords, levelComparison} from "./comparison-core.mjs";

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

function pointLabel(row) {
  return row.points == null ? ratingLabel(row.rating) : row.rating + " (" + row.points + "/100)";
}

function ratingBand(word) {
  const position = ratings.indexOf(word) + 1;
  if (!position) return "unrated";
  if (position <= 2) return "developing";
  return position === 3 ? "mixed" : "strong";
}

function radar(profile) {
  const figure=el("figure",null,"quality-chart");
  const pointScale = profile.some(row => row.points != null);
  const svg=svgNode("svg",{viewBox:"0 0 400 238",role:"img","aria-labelledby":"radar-title radar-desc"});
  svg.append(svgNode("title",{id:"radar-title"},"Writing quality profile"),svgNode("desc",{id:"radar-desc"},
    profile.map(row=>row.label+" — "+pointLabel(row)).join(". ")));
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
    if (pointScale) return row.points == null ? null : point(i,row.points/100);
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
    svg.append(svgNode("text",{class:"radar-rating",x,y:y+17,"text-anchor":anchor},p ? pointLabel(row) : (pointScale ? "No points" : "Unrated")));
  });
  const gaps=profile.filter(r=>pointScale ? r.points == null : !ratings.includes(r.rating));
  const caption=[pointScale ? "Each ring is 20 points. Farther out means a stronger reading." : "Each spoke is one quality. Farther out means a stronger reading.", ...gaps.map(r=>r.label+" — "+(pointScale ? "no points assigned" : r.rating)+".")];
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
  box.id = "review-quality-profile";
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
  const ratingNotes = new Map();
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
    if (!ratingNotes.has(row.id)) ratingNotes.set(row.id, ratingNote(row));
    controls.replaceChildren(edit, keep, ratingNotes.get(row.id));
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
    control.append(el("span", row.label), el("span", pointLabel(row), "quality-word"));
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

export const factLabels={"fact-to-check":"Needs checking","source-match":"Check source match",supported:"Supported",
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

function editNote(edit) {
  return findingNote(edit, () => ["Paragraph " + edit.paragraph + " · " + edit.direction,
    edit.quote, edit.reason, edit.replacement,
    edit.kind === "move" ? "Move before paragraph " + edit.beforeParagraph + ".\n" + edit.destinationText : ""]);
}

function ratingNote(row) {
  return findingNote(row, () => [row.label + " · " + pointLabel(row) + " · Paragraph " + row.paragraph,
    row.quote, row.reason, row.nextStep]);
}

export function reportingPriority(note) {
  const {kind} = currentFinding(note);
  if (kind === "contradicted") return 0;
  if (kind === "source-match" && note.proposal?.kind === "contradicted") return 1;
  if (kind === "unconfirmed" || kind === "needs-recheck" || note.reportingQuestion && kind === "source-match") return 2;
  return kind === "fact-to-check" ? 3 : Infinity;
}

function decisionSection(label, type) {
  const section = el("section", null, "review-" + type);
  section.setAttribute("aria-label", label);
  section.append(el("h4", label));
  return section;
}

export function passageToKeep(profile, plan, facts, changes) {
  const overlaps = (a,b) => a.start < b.end && b.start < a.end;
  const grounded = row => row.quote && !changes.some(edit => overlaps(row,edit)) &&
    !facts.some(note => overlaps(row,note) && Number.isFinite(reportingPriority(note)));
  const suggested = plan.find(edit => edit.kind === "keep" && grounded(edit));
  if (suggested) return suggested;
  const strengths = profile.filter(row => ["Strong","Standout"].includes(row.rating) && row.reason && grounded(row));
  strengths.sort((a,b) => ratings.indexOf(b.rating) - ratings.indexOf(a.rating) || (b.points ?? 0) - (a.points ?? 0));
  return strengths[0];
}

function openingPassages(reading, changes) {
  const first = changes[0];
  const change = decisionSection("What to change", "change");
  const keep = decisionSection("What to keep", "keep");
  if (first) {
    change.append(el("blockquote", first.quote), el("p", [first.direction,first.reason].filter(Boolean).join(" ")),
      el("small", "Paragraph " + first.paragraph), editNote(first));
  } else {
    const weaker = reading.profile.filter(row => ratingDecision(row).kind === "edit")
      .sort((a,b) => ratings.indexOf(a.rating) - ratings.indexOf(b.rating) || (a.points ?? 0) - (b.points ?? 0))[0];
    if (weaker) change.append(el("blockquote", weaker.quote), el("p", weaker.nextStep),
      el("small", "Paragraph " + weaker.paragraph), ratingNote(weaker));
    else change.append(el("p", "This reading suggests no wording change."));
  }
  const choice = passageToKeep(reading.profile, reading.plan, reading.facts, changes);
  if (choice) {
    keep.append(el("blockquote", choice.quote), el("p", choice.reason || choice.direction),
      el("small", "Paragraph " + choice.paragraph), choice.kind === "keep" ? editNote(choice) : ratingNote(choice));
  } else keep.append(el("p", "This reading did not single out a passage to keep."));
  return [change,keep];
}

function showOpenReporting(desk, reading, lines, inspect) {
  const first = desk.querySelector(".review-check");
  const more = desk.querySelector(".more-open-claims");
  const change = reading.plan.find(edit => edit.kind !== "keep");
  first.replaceChildren(el("h4", "What still needs checking"));
  more.replaceChildren();
  const open = reading.facts.filter(note => Number.isFinite(reportingPriority(note)))
    .sort((a,b) => reportingPriority(a) - reportingPriority(b));
  if (!open.length) {
    const pending = reading.facts.find(note => currentFinding(note).kind === "source-match");
    if (pending) open.push(pending);
  }
  if (reading.factCheckIncomplete) first.append(el("p", "The fact check is incomplete. Other claims may still need reporting.", "check-scope"));
  if (!reading.sourceName) first.append(el("p", "No reporting record was supplied.", "check-scope"));
  if (!open.length && !reading.factCheckIncomplete) {
    first.append(el("p", reading.sourceName ? "This comparison identified no unresolved factual claim." :
      "Use your reporting to verify the facts before you file."));
  }
  more.hidden = open.length < 2;
  if (!more.hidden) more.append(el("h3", "Other claims to check"));
  for (const [index,note] of open.entries()) {
    const current = currentFinding(note);
    const reason = sourceReason(note);
    const paragraph = lines.findIndex(line => line.start <= note.start && line.start + line.text.length >= note.end) + 1;
    const location = [note.game?.name, paragraph > 0 ? "Paragraph " + paragraph : ""].filter(Boolean).join(" · ");
    const status = current.kind === "source-match" ? (note.proposal?.kind === "contradicted" ? "Possible source conflict" : "Check the evidence") : factLabels[current.kind];
    const item = el("div", null, "open-claim");
    if (!index && change && change.start <= note.start && change.end >= note.end) {
      item.append(el("p", "The claim in paragraph " + paragraph + " under What to change", "edit-location"));
    } else item.append(el("blockquote", note.quote));
    item.append(el("p", reason));
    if (note.evidence?.quote) item.append(el("p", note.evidence.name, "edit-location"), el("blockquote", note.evidence.quote, "source-citation"));
    item.append(el("small", [location,status].filter(Boolean).join(" · ")));
    const go = button("Review this claim", "link-button");
    go.addEventListener("click", () => inspect(note));
    item.append(go, passageNote(note,paragraph));
    (index ? more : first).append(item);
  }
}

function revisionReporting(panel,change,reading,inspect) {
  panel.replaceChildren();
  if (!reading.sourceName) { panel.append(el("p","No reporting record was supplied for the revised draft."));return; }
  const lines=paragraphs(reading.recordText);
  const matches=reading.facts.filter(note=>{
    const evidence=note.evidence;
    return note.start>=change.after.start && note.end<=change.after.end &&
      change.after.text.slice(note.start-change.after.start,note.end-change.after.start)===note.quote &&
      evidence?.name===reading.sourceName && locate(lines,evidence);
  });
  if (reading.factCheckIncomplete) panel.append(el("p","The fact check for this revision is incomplete."));
  if (!matches.length) {
    const passage=change.kind==="move"?"the moved passage":"the changed wording";
    panel.append(el("p","This reading supplied no source match for "+passage+". Its accuracy remains an open question."));
    const record=el("details");
    record.append(el("summary","Read the supplied reporting · "+reading.sourceName),el("blockquote",reading.recordText));
    panel.append(record);
    return;
  }
  for(const note of matches) {
    const kind=currentFinding(note).kind;
    const heading=note.sourceMatch==="confirmed" && kind==="supported" ? "You confirmed support for this claim" :
      note.sourceMatch==="confirmed" && kind==="contradicted" ? "You confirmed a conflict for this claim" :
      "Compare this claim with the reporting";
    const group=el("div",null,"revision-citation");
    group.append(el("h5",heading),el("blockquote",note.quote),el("p",note.evidence.name+" · Paragraph "+note.evidence.paragraph,"edit-location"),
      el("blockquote",note.evidence.quote,"source-citation"));
    const check=button(note.sourceMatch==="confirmed"?"Revisit the source match":"Review this source match","link-button");
    check.addEventListener("click",()=>inspect(note));group.append(check);panel.append(group);
  }
}

function paragraphEdge(text, fromEnd) {
  const sentences = typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, {granularity:"sentence"}).segment(text)
    : null;
  const edge = sentences?.containing(fromEnd ? text.length - 1 : 0)?.segment.trim() || text;
  const characters = Array.from(edge);
  const limit = 112;
  if (characters.length <= limit) return edge;
  if (fromEnd) {
    const ending = characters.slice(-limit).join("").replace(/^\S+\s+/u, "");
    return "…" + ending;
  }
  const opening = characters.slice(0, limit).join("").replace(/\s+\S*$/u, "");
  return opening + "…";
}

function paragraphMovePreview(change) {
  const group = el("div");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Paragraph in its new position");
  const position = change.after.paragraph;
  group.append(el("p", "This passage moved from paragraph " + change.before.paragraph +
    " to paragraph " + position + ". Its wording is unchanged."));

  function addNeighbor(number, text, fromEnd) {
    if (!text) return;
    const row = el("p");
    const label = (fromEnd ? "End of paragraph " : "Start of paragraph ") + number;
    row.append(el("span", label, "edit-location"), " ", el("q", paragraphEdge(text, fromEnd)));
    group.append(row);
  }

  addNeighbor(position - 1, change.after.precedingText, true);
  group.append(el("blockquote", change.after.text));
  addNeighbor(position + 1, change.after.followingText, false);
  return group;
}

export function revisionComparison(change,conditions,earlier,reading,restore) {
  const box=el("section",null,"revision-comparison");box.setAttribute("aria-label","Your revision comparison");
  box.append(el("h3","What changed in your draft"));
  if(change.kind==="move") {
    box.append(paragraphMovePreview(change));
  } else {
    const pair=el("div",null,"revision-pair"),words=changedWords(change.before.text,change.after.text);
    for(const [side,label] of [["before","Earlier wording"],["after","Revised wording"]]) {
      const location=change[side], range=location.endParagraph===location.paragraph ? "Paragraph "+location.paragraph :
        "Paragraphs "+location.paragraph+"–"+location.endParagraph;
      const item=el("div");item.append(el("h4",label+" · "+range),
        markChangedWords(el("blockquote"),words,side));pair.append(item);
    }
    box.append(pair);
  }
  if(!reading) box.append(el("p","The revised review did not finish. The earlier scores apply only to the earlier draft."));
  else if(conditions.length) {
    const known=conditions.filter(value=>value!=="reviewer identity unavailable");
    let reason=known.length ? " The "+new Intl.ListFormat("en").format(known)+" changed.":"";
    if(conditions.includes("reviewer identity unavailable")) reason+=" The reviewer could not be identified for both readings.";
    box.append(el("p","Score changes cannot be compared across these readings."+reason));
  } else {
    const pairs=levelComparison(earlier.profile,reading.profile,{points:true})
      .filter(row=>Number.isInteger(row.left?.points) && Number.isInteger(row.right?.points));
    const rise=pairs.filter(row=>row.outcome==="increase").map(row=>row.label);
    const fall=pairs.filter(row=>row.outcome==="decrease").map(row=>row.label);
    if(rise.length || fall.length) {
      const list=new Intl.ListFormat("en");
      const differences=[rise.length?list.format(rise)+" rose":"",fall.length?list.format(fall)+" fell":""].filter(Boolean);
      box.append(el("p",differences.join(". ")+". These ratings describe each whole draft."));
    } else if(pairs.length===5) box.append(el("p","All five scores stayed the same. Compare the words"+(reading.sourceName?" and the reporting":"")+" to decide which version to keep."));
    else if(pairs.length) box.append(el("p","The available paired scores stayed the same."));
    if(pairs.length<5) box.append(el("p","Only "+pairs.length+" of five dimensions have point scores from both readings."));
  }
  if(reading) box.append(el("div",null,"revision-reporting"));
  const actions=el("div",null,"revision-choices"),notice=el("span",null,"decision-status");notice.setAttribute("role","status");
  const moved=change.kind==="move", keep=button(moved?"Keep this order":"Keep this wording","note-button"),
    undo=button(moved?"Restore earlier order":"Restore earlier wording","link-button");
  keep.addEventListener("click",()=>{notice.textContent=moved?"The new paragraph order is in your draft.":"Your revised wording is in the draft.";});
  undo.addEventListener("click",()=>{if(!restore()) notice.textContent="Your draft changed again. Your newer edits are still in place.";});
  actions.append(keep,undo,notice);box.append(actions);
  return box;
}

function editorDesk(reading, textarea, onChange, showAxis, previous, revision) {
  const box = el("section", null, "editor-desk");
  box.setAttribute("aria-label", "Your editing plan");
  const summary = el("div", null, "draft-score-summary");
  const heading = el("h3", "Your second read");
  heading.tabIndex = -1;
  summary.append(heading);
  if (reading.average != null) {
    const before = previous?.average;
    const score = el("p", "Story quality · " + reading.average + "/100", "story-average");
    if (before != null) score.append(el("small", "Previous draft " + before + "/100"));
    summary.append(score);
  } else {
    if (reading.profile.some(row => row.points != null)) summary.append(el("p", "An average needs point scores for all five dimensions."));
  }
  const scoreList = el("ul", null, "component-scores");
  for (const row of reading.profile) {
    const item = el("li");
    const score = row.points == null ? row.rating : row.points + "/100";
    const jump = button(row.label + " " + score, "score-link");
    jump.dataset.axis = row.id;
    jump.setAttribute("aria-controls", "quality-evidence");
    jump.addEventListener("click", () => showAxis(row.id));
    item.append(jump);
    const before = previous?.profile.find(previousRow => previousRow.id === row.id)?.points;
    if (before != null && row.points != null && before !== row.points) item.append(el("small", "was " + before +
      (revision?" · "+(row.points>before?"up ":"down ")+Math.abs(row.points-before):"")));
    else if(previous && revision) item.append(el("small",before!=null && row.points!=null?"unchanged":"no paired point score"));
    scoreList.append(item);
  }
  summary.append(scoreList);
  const radarLink = el("a", "View radar chart", "desk-chart-link");
  radarLink.href = "#review-quality-profile";
  summary.append(radarLink);
  const changes = reading.plan.filter(edit => edit.kind !== "keep");
  const firstRead = el("div", null, "first-reading");
  firstRead.append(...openingPassages(reading,changes), decisionSection("What still needs checking","check"));
  const body = el("div", null, "review-body");
  const actions = el("div", null, "review-actions");
  const remaining = el("section", null, "more-open-claims");
  body.append(actions);
  actions.append(remaining);
  const material = materialPanel(reading.coverage,textarea.value,reading.sourceName);
  box.append(summary);
  if(revision) box.append(revisionComparison(revision.change,revision.conditions,previous,reading,revision.restore));
  box.append(firstRead);
  if (material) box.append(material);
  box.append(body);
  if (!changes.length) return box;
  actions.append(el("h3", "Edits to try"));
  const list = el("ul", null, "draft-edits");
  const submitted = textarea.value;
  for (const [index, edit] of changes.entries()) {
    const item = el("li");
    const content = item;
    content.append(el("strong", edit.direction), el("p", "Paragraph " + edit.paragraph, "edit-location"));
    if (index || edit.kind === "move") content.append(el("blockquote", edit.kind === "move" ? edit.sourceText : edit.quote));
    if (edit.kind === "move") content.append(el("p", "Move before paragraph " + edit.beforeParagraph), el("blockquote", edit.destinationText));
    if (index && edit.reason) content.append(el("p", edit.reason, "edit-reason"));
    const bar = el("div", null, "edit-choices");
    const notice = el("span", null, "decision-status");
    notice.setAttribute("role", "status");
    function use(wording) {
      const revised = applySuggestion(textarea.value, submitted, edit, wording);
      if (revised === null) { notice.textContent = "The draft changed. Review it again before using this edit."; return; }
      if (revised === submitted) { notice.textContent = "Your original wording is in the draft."; return; }
      onChange(submitted, revised, edit, wording);
    }
    if (edit.kind === "replace") {
      content.append(el("p", "Possible wording", "edit-location"), el("p", edit.replacement, "suggested-wording"));
      const useProposed = button("Use this wording", "note-button");
      useProposed.addEventListener("click", () => use(edit.replacement));
      const adapt = el("details", null, "adapt-wording");
      const label = el("label", "Your version");
      const field = el("textarea");
      field.rows = 3;
      field.value = edit.replacement;
      label.append(field);
      const useOwn = button("Use my version", "note-button");
      useOwn.addEventListener("click", () => use(field.value));
      adapt.append(el("summary", "Try my own wording"), label, useOwn);
      bar.append(useProposed, adapt);
    } else if (edit.kind === "move") {
      const move = button("Try this move", "note-button");
      move.addEventListener("click", () => use());
      bar.append(move);
    }
    const keep = button("Keep my draft", "link-button");
    keep.setAttribute("aria-pressed", "false");
    keep.addEventListener("click", () => {
      const kept = keep.getAttribute("aria-pressed") !== "true";
      keep.setAttribute("aria-pressed", String(kept));
      notice.textContent = kept ? "Original kept. You can still try the alternative." : "";
    });
    bar.append(keep, notice, editNote(edit));
    content.append(bar);
    list.append(item);
  }
  actions.append(list);
  return box;
}

export function showArticle(container, reading, textarea, onEdit, options = {}) {
  const {expandStructure = false, previous, reviewAgain} = options;
  container.replaceChildren();
  container.classList.remove("has-editor-desk");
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
  container.classList.add("has-editor-desk");
  let desk = editorDesk(reading, textarea, (original, revised, edit, wording) => {
      textarea.value = revised;
      const change=revisionPassages(original,revised,edit,wording);
      onEdit({fromPlan:true,change,revised});
      const receipt = el("section", null, "editor-desk");
      const title = el("h3", "Your revision");
      title.tabIndex = -1;
      receipt.append(title);
      if (change?.kind === "move") receipt.append(paragraphMovePreview(change));
      else receipt.append(el("p", "Your draft now reads:"), el("blockquote", wording));
      receipt.append(el("p", "The earlier ratings describe the previous draft."));
      const undo = button("Undo this change", "link-button");
      undo.addEventListener("click", () => {
        if (textarea.value !== revised) {
          const feedback = el("p", "You edited the draft again. Undo would replace your newer wording.");
          feedback.setAttribute("role", "status");
          undo.replaceWith(feedback);
          return;
        }
        textarea.value = original;
        onEdit({restored:true});
        showArticle(container, reading, textarea, onEdit, options);
        container.querySelector(".editor-desk h3")?.focus();
      });
      if (reviewAgain) {
        const next = button("Review this revision", "note-button");
        next.addEventListener("click", () => reviewAgain());
        receipt.append(next);
      }
      receipt.append(undo);
      container.replaceChildren(receipt);
      container.classList.remove("has-editor-desk");
      title.focus({preventScroll:true});
      receipt.scrollIntoView({block:"start"});
    }, id => {
      const choice = profile.querySelector('[data-axis="' + id + '"].quality-row');
      profile.open = true;
      choice.click();
      const evidence = profile.querySelector(".quality-evidence");
      evidence.tabIndex = -1;
      evidence.focus();
    }, previous, options.revision);
  const facts=el("details",null,"review-section fact-panel");
  const lines = paragraphs(textarea.value);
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
    const previousGroups = new Map(Array.from(list.querySelectorAll("details[data-game]"),
      group => [group.dataset.game, group.open]));
    const gameGroups = new Map();
    list.replaceChildren();
    let conflicts=0, pending=0, unchecked=0, advice=0, possibleDifferences=0;
    for (const note of reading.facts) {
      const kind=currentFinding(note).kind;
      const proposedDifference = note.game && kind === "source-match" && note.proposal?.kind === "contradicted";
      if (proposedDifference) possibleDifferences++;
      if(kind==="contradicted") conflicts++;
      if(kind==="source-match") pending++;
      if(kind==="advice" && note.decision!=="kept") advice++;
      const needsCheck = ["fact-to-check", "unconfirmed", "needs-recheck"].includes(kind);
      if (needsCheck) unchecked++;
      const item=el("li"); const open=button("", "fact-link");
      const label = kind==="advice" && note.decision==="kept" ? "Advice kept" : factLabels[kind];
      const state=el("span",proposedDifference ? "Possible " + note.game.field.toLowerCase() + " difference" : label || "Needs review","fact-state");
      state.classList.toggle("unchecked", needsCheck || kind === "source-match");
      state.classList.toggle("contradicted",kind === "contradicted");
      const quote = note.quote || "Removed passage";
      open.append(el("span",note.game ? note.game.field + " · " + quote : quote),state);
      open.addEventListener("click",()=>openPassage(note));
      item.append(open);
      if (note.game) {
        const key = String(note.game.headingParagraph);
        let group = gameGroups.get(key);
        if (!group) {
          const entry = el("li");
          const details = el("details");
          const rows = el("ul",null,"fact-list");
          details.dataset.game = key;
          details.open = previousGroups.get(key) ?? false;
          details.append(el("summary",note.game.name),rows);
          entry.append(details);
          list.append(entry);
          group = {details,rows};
          gameGroups.set(key,group);
        }
        if (proposedDifference && !previousGroups.has(key)) group.details.open = true;
        group.rows.append(item);
      } else list.append(item);
    }
    const count=reading.facts.length;
    const parts=[];
    if (reading.factCheckIncomplete) parts.push("Incomplete");
    if(conflicts) parts.push(conflicts+(conflicts===1?" contradiction":" contradictions"));
    if(possibleDifferences) parts.push(possibleDifferences+(possibleDifferences===1?" possible game listing difference":" possible game listing differences"));
    if(pending) parts.push(pending+(pending===1?" source match to confirm":" source matches to confirm"));
    if (unchecked) parts.push(unchecked + (unchecked === 1 ? " claim to check" : " claims to check"));
    if (advice) parts.push(advice + (advice === 1 ? " piece of advice to weigh" : " pieces of advice to weigh"));
    if(!parts.length) parts.push(count ? count+(count===1?" passage":" passages") : "No claims identified");
    status.textContent=parts.join(" · ");
    status.classList.toggle("incomplete", !!reading.factCheckIncomplete);
    status.classList.toggle("has-conflict",conflicts > 0);
    if (desk?.querySelector(".review-check")) showOpenReporting(desk,reading,lines,openPassage);
    const revisionPanel=desk?.querySelector(".revision-reporting");
    if (revisionPanel) revisionReporting(revisionPanel,options.revision.change,reading,openPassage);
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
      desk?.replaceWith(overview);
      desk = null;
      container.classList.remove("has-editor-desk");
      updateFacts(); onEdit();
    }});
  updateFacts();
  const overview = el("div", null, "editor-overview");
  overview.append(scopeLine, facts, profile);
  desk.querySelector(".review-body").append(overview);
  container.append(desk);
  if (structure) container.append(structure);
  if (decisions) {
    decisions.append(el("summary","Review passage decisions (" + reading.findings.length + ")"),title,notes);
    container.append(decisions);
  } else if (reading.findings.length) container.append(title,notes);
}
