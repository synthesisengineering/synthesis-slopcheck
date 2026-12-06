import {ballotInvitation, ballotLimits, ballotNextStep, components, componentReference, missingTableRows} from "./article-coverage.mjs";
import {paragraphs} from "./writer-review.mjs";

function element(tag,text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function locationFor(item,lines) {
  if (!item.near) return "At the start of the published article";
  const found = lines.filter(line => line.text.includes(item.near));
  return found.length === 1 ? "Near paragraph " + (1 + lines.indexOf(found[0])) :
    "On the published page near “" + item.near + "”";
}

export function materialPanel(coverage,draft,sourceName) {
  const lines = paragraphs(draft);
  const references = [];
  for (const [index,line] of lines.entries()) {
    const kind = componentReference(line.text,coverage);
    const ballot = ballotInvitation(line.text,coverage);
    if (kind && kind !== "poll") references.push({kind, number:index+1});
    if (kind === "poll" || ballot) references.push({kind:"poll", number:index+1, ballot});
  }
  if (!coverage && !references.length) return null;
  const section = element("section");
  section.className = "page-material";
  section.setAttribute("aria-label","What the reviewer could inspect");
  section.append(element("h4","What the reviewer could inspect"));
  const list = element("ul");
  const visibleEmptyTables = coverage?.components.slice(0,2).filter(item=>item.kind==="table" && !item.text) ?? [];
  let explainedMissingRows = visibleEmptyTables.length > 0;
  if (coverage) {
    const groups = new Map();
    for (const {kind} of coverage.components) groups.set(kind,(groups.get(kind) ?? 0)+1);
    const types = [...groups].map(([kind,n])=> n+" "+(n===1 ? components[kind][0].toLowerCase() :
      ({audio:"audio recordings",quiz:"quizzes",interactive:"interactives"}[kind] || components[kind][0].toLowerCase()+"s")));
    section.append(element("p","Found on the published page: " + types.join(", ") + ". The review uses the readable text listed here."));
    let rest;
    for (const [i,item] of coverage.components.entries()) {
      const entry = element("li");
      entry.append(element("strong",components[item.kind][0] + (item.label ? " · " + item.label : "")),
        element("small",locationFor(item,lines)));
      if (item.text) entry.append(element("p",item.text));
      const guidance = item.kind === "table" && !item.text ? missingTableRows : components[item.kind][1];
      entry.append(element("p",(item.clipped ? "Only part of the label or text is shown. " : "") + guidance));
      if (i < 2) list.append(entry);
      else {
        if (!rest) rest = element("ul");
        rest.append(entry);
      }
    }
    section.append(list);
    if (rest) {
      const more = element("details");
      more.append(element("summary","See the other " + rest.children.length + (rest.children.length===1 ? " item" : " items")),rest);
      section.append(more);
    }
    if (coverage.additional) section.append(element("p","Another " + coverage.additional + " items exceeded the preview limit. Check those on the published page."));
  }
  for (const ref of references.slice(0,4)) {
    const name = components[ref.kind][0].toLowerCase();
    if (ref.kind === "table") {
      if (visibleEmptyTables.some(item=>item.near && lines[ref.number-1].text.includes(item.near))) continue;
      if (!coverage?.components.some(item=>item.kind==="table")) {
        section.append(element("p","Paragraph " + ref.number + " refers to a table. " + missingTableRows));
        explainedMissingRows = true;
        continue;
      }
    }
    if (ref.ballot && !ref.ballot.readable) {
      section.append(element("p","Paragraph " + ref.number + " invites readers to vote. " + ballotLimits + " " + ballotNextStep));
      continue;
    }
    const action = coverage?.components.some(item=>item.kind===ref.kind)
      ? "Check any claim that depends on what the " + name + " displayed or did." : components[ref.kind][1];
    section.append(element("p","Paragraph " + ref.number + " refers to the " + name + ". " + action));
  }
  if (references.length > 4) section.append(element("p","Other references appear in paragraphs " + references.slice(4).map(r=>r.number).join(", ") + "."));
  if (sourceName || !explainedMissingRows) {
    const record = element("p",sourceName ? "Separate reporting record: " + sourceName + "." :
      "If a claim turns on material you can see, add a named transcript, data row or results sheet under Reporting source.");
    record.className = "material-source";
    section.append(record);
  }
  return section;
}
