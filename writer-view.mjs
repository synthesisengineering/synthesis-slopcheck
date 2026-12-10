import { currentFinding, editPassage, setSourceMatch } from "./writer-review.mjs";
import { reportingUrl } from "./reporting-sources.mjs";

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label) {
  const node = element("button", label, "note-button");
  node.type = "button";
  return node;
}

// Draft comparisons use semantic insertions and deletions as well as visible version labels.
export function markChangedWords(quote, words, side) {
  quote.append(document.createTextNode(words.prefix));
  if(words[side]) quote.append(element(side==="after"?"ins":"del",words[side]));
  quote.append(document.createTextNode(words.suffix));
  return quote;
}

// Comments belong to one finding in this tab. They leave only through a writer's copy.
const noteDrafts = new WeakMap();

export function findingNote(item, describe) {
  const panel = element("details", "", "finding-note");
  panel.append(element("summary", "Copy finding"));
  panel.addEventListener("toggle", () => {
    if (!panel.open) return;
    const original = [...describe(),item.componentScope].filter(Boolean).join("\n\n");
    let draft = noteDrafts.get(item);
    if (draft?.original !== original) {
      draft = {original, text:original, comment:""};
      noteDrafts.set(item, draft);
    }
    const textLabel = element("label", "Text to copy");
    const text = element("textarea");
    text.rows = 4;
    text.value = draft.text;
    textLabel.append(text);
    const commentLabel = element("label", "Your comment (optional)");
    const comment = element("textarea");
    comment.rows = 2;
    comment.value = draft.comment;
    commentLabel.append(comment);
    const copy = button("Copy note");
    const status = element("p", "", "copy-status");
    status.setAttribute("role", "status");
    const manual = element("textarea");
    manual.setAttribute("aria-label", "Selected note to copy");
    manual.readOnly = true;
    manual.hidden = true;
    function changed() {
      draft.text = text.value;
      draft.comment = comment.value;
      copy.disabled = !text.value.trim() && !comment.value.trim();
      status.textContent = "";
      manual.hidden = true;
    }
    text.addEventListener("input", changed);
    comment.addEventListener("input", changed);
    const fields = [textLabel];
    if (item.evidence?.quote) {
      const add = button("Add cited excerpt");
      add.addEventListener("click", () => {
        if (!text.value.includes(item.evidence.quote)) {
          text.value += "\n\n" + [item.evidence.name, item.evidence.quote].filter(Boolean).join("\n");
          changed();
        }
      });
      fields.push(add);
    }
    copy.addEventListener("click", async () => {
      const note = [text.value, comment.value].filter(value => value.trim()).join("\n\n");
      try {
        await navigator.clipboard.writeText(note);
        status.textContent = "Note copied.";
      } catch {
        manual.value = note;
        manual.hidden = false;
        manual.focus();
        manual.select();
        status.textContent = "Text selected. Use your device’s Copy command.";
      }
    });
    panel.replaceChildren(panel.firstElementChild, ...fields, commentLabel, copy, status, manual);
    changed();
  });
  if (item.componentScope) {
    const group = document.createDocumentFragment();
    group.append(element("p",item.componentScope,"component-scope"),panel);
    return group;
  }
  return panel;
}

// A new reading starts with an empty form. Draft and provider data never enter it.
export function reporterFeedback(rubric, installation) {
  const panel = element("details", "", "review-options");
  panel.id = "editor-feedback";
  panel.append(element("summary", "Give feedback on this reading"),
    element("p", "Did a suggestion help you make an edit, or did you have good reason to keep the original? Describe one decision. Your note stays in this tab until you copy it."));
  const typeLabel = element("label","How did the advice work?");
  const type = element("select");
  const placeholder=element("option","Choose one");
  placeholder.value="";
  type.append(placeholder);
  const outcomes = {helped:"An edit helped",miss:"The reviewer missed something",disagree:"I disagreed with a suggestion",unclear:"The advice was unclear"};
  for (const [value,name] of Object.entries(outcomes)) {
    const option = element("option",name);
    option.value = value;
    type.append(option);
  }
  typeLabel.append(type);
  function field(name,rows) {
    const label=element("label",name);
    const input=element("textarea");
    input.rows=rows;
    label.append(input);
    panel.append(label);
    return input;
  }
  panel.append(typeLabel);
  const judgment=field("What should the reviewer do here?",2);
  const example=field("Example you can share (optional)",2);
  panel.append(element("p","A published sentence or an invented example can show the editor’s choice. Leave out any names, notes or unpublished copy you want to keep private."));
  const preview=field("Feedback to copy",3);
  preview.readOnly=true;
  const copy=button("Copy feedback");
  const status=element("p","","copy-status");
  status.setAttribute("role","status");
  function update() {
    const decision=judgment.value.trim();
    const sample=example.value.trim();
    preview.value=decision && type.value ? [outcomes[type.value],decision,sample && "Example: "+sample,
      "Editor rubric: "+rubric].filter(Boolean).join("\n\n") : "";
    copy.disabled=!preview.value;
    status.textContent="";
  }
  for (const control of [type,judgment,example]) control.addEventListener("input",update);
  copy.addEventListener("click",async()=>{
    try {
      await navigator.clipboard.writeText(preview.value);
      status.textContent="Feedback copied.";
    } catch {
      preview.focus(); preview.select();
      status.textContent="Your feedback is selected. Use your device’s Copy command.";
    }
  });
  const publicSite=installation?.installation==="public";
  const destination=publicSite ? "https://github.com/synthesisengineering/synthesis-story-review/issues/new?template=editorial-feedback.md" : installation?.feedbackUrl;
  const where=element("p","You can send your copied note privately to your editor.");
  if (destination) {
    const link=element("a",publicSite ? "open a public issue on GitHub" : "open this installation’s feedback page");
    link.href=destination;
    link.target="_blank";
    link.rel="noopener noreferrer";
    where.append(document.createTextNode(" To suggest a change, "),link,document.createTextNode(" and paste the words you choose."));
  }
  panel.append(copy,status,where);
  update();
  return panel;
}

export function sourceReason(item) {
  const current = currentFinding(item);
  if (current.kind !== "source-match") return current.reason;
  return item.reportingQuestion || (item.proposal?.kind === "contradicted" && item.proposal.reason) || current.reason;
}

export function passageNote(item, paragraph) {
  return findingNote(item, () => {
    const current = currentFinding(item);
    const title = [item.game?.name, item.game?.field, current.title, "Paragraph " + paragraph].filter(Boolean).join(" · ");
    return [title, item.quote, sourceReason(item), item.decision === "edited" ? "" : item.revision];
  });
}

// Model text and draft excerpts are always text nodes, even when they contain HTML.
function excerpt(draft, { start, end, quote }) {
  const block = element("blockquote", "", "excerpt");
  if (!quote) {
    block.textContent = "Passage removed.";
    return block;
  }
  const paraStart = draft.lastIndexOf("\n", start - 1) + 1;
  const newline = draft.indexOf("\n", end);
  const paraEnd = newline < 0 ? draft.length : newline;
  let from = Math.max(paraStart, start - 68);
  let to = Math.min(paraEnd, end + 68);
  // Don't start or end the surrounding context halfway through a word.
  while (from > paraStart && from < start && !/\s/.test(draft[from - 1])) from++;
  while (to < paraEnd && to > end && !/\s/.test(draft[to])) to--;
  block.append((from > paraStart ? "…" : "") + draft.slice(from, start),
    element("mark", quote), draft.slice(end, to) + (to < paraEnd ? "…" : ""));
  return block;
}

export function showWritingNotes(container, draft, findings, { textarea, onEdit, onDecision, passageControls, paginate = false, recordText = "", sourceRecords } = {}) {
  container.replaceChildren();
  const refreshCards = [];
  for (const item of findings) {
    const card = element("article", "", "writing-note");
    const heading = element("h3");
    const passage = element("div", "", "note-passage");
    const reason = element("p", item.reason);
    const revision = element("p", item.revision);
    revision.prepend(element("strong", "Try this. "));
    const controls = element("div", "", "note-actions");
    const edit = button("Edit passage");
    const keep = button("Keep as written");
    if (passageControls) controls.append(passageControls(item));
    else controls.append(edit, keep);

    const editor = element("div", "", "passage-editor");
    editor.hidden = true;
    const label = element("label", "Your wording");
    const input = element("textarea");
    input.rows = 3;
    label.append(input);
    const save = button("Save edit to draft");
    const cancel = button("Cancel");
    editor.append(label, save, cancel);
    card.append(heading, passage, reason, revision, controls, editor);
    let sourceActions, reconsider;
    if (item.kind) {
      const detail = element("details", "", "review-options");
      const record = sourceRecords?.find(row => row.name === item.evidence?.name);
      detail.append(element("summary", recordText ? "Full record and editor’s note" : "Editor’s note"));
      if (record) detail.append(element("strong",record.name),element("p",record.text,"excerpt"));
      else if (recordText) detail.append(element("p", recordText, "excerpt"));
      if (item.evidence) {
        const source = element("div", "", "note-passage");
        const sourceHeading = item.game?.sourceHeading?.name;
        const sourceLabel = [item.evidence.name,sourceHeading,"Paragraph " + item.evidence.paragraph].filter(Boolean).join(" · ");
        source.append(element("strong",sourceLabel));
        const origin = reportingUrl(record?.url);
        if (origin) {
          const link = element("a", "Open source at " + new URL(origin).hostname);
          link.href = origin;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          source.append(document.createTextNode(" · "),link);
        }
        const citation = element("blockquote", "", "excerpt");
        const at = item.evidence.context.indexOf(item.evidence.quote);
        citation.append(item.evidence.context.slice(0, at), element("mark", item.evidence.quote),
          item.evidence.context.slice(at + item.evidence.quote.length));
        source.append(citation);
        if (item.sourceMatch) {
          sourceActions = element("div", "", "note-actions");
          const isView = item.kind === "viewpoint";
          const matches = button(isView ? "Attribution matches" : item.independentClaim ? "Supports this claim" : "This source applies");
          const choices = [[matches, "confirmed"]];
          if (item.independentClaim) choices.push([button("Contradicts this claim"), "contradicted"]);
          choices.push([button("Different or unclear"), "uncertain"]);
          sourceActions.append(...choices.map(([control]) => control));
          reconsider = button(isView ? "Reconsider attribution" : "Reconsider source match");
          source.append(sourceActions, reconsider);
          for (const [control, match] of [...choices, [reconsider, "pending"]]) {
            control.addEventListener("click", () => {
              setSourceMatch(item, match);
              refresh();
              onDecision?.();
              (match === "pending" ? matches : reconsider).focus();
            });
          }
        }
        card.insertBefore(source, controls);
      }
      const decisionLabel = element("label", "Why make or keep this choice? (optional)");
      const explanation = element("textarea");
      explanation.rows = 2;
      explanation.value = item.editorReason || "";
      explanation.addEventListener("input", () => { item.editorReason = explanation.value; });
      decisionLabel.append(explanation);
      detail.append(decisionLabel);
      card.append(detail);
    }
    container.append(card);

    const refresh = () => {
      const before = draft.slice(0, item.start);
      const previousLines = before.slice(0, before.lastIndexOf("\n") + 1);
      const current = currentFinding(item);
      const edited = item.decision === "edited";
      heading.textContent = current.title || "Paragraph " + (1 + previousLines.split("\n").filter(line => line.trim()).length);
      if (item.game) heading.textContent = item.game.name + " · " + item.game.field + " · " + heading.textContent;
      reason.textContent = current.reason;
      const oldNote = card.querySelector(".finding-note");
      const note = passageNote(item, 1 + previousLines.split("\n").filter(line => line.trim()).length);
      if (oldNote) oldNote.replaceWith(note);
      else card.append(note);
      if (sourceActions) {
        const pending = !edited && item.sourceMatch === "pending";
        sourceActions.hidden = !pending;
        reconsider.hidden = edited || pending;
        controls.hidden = (!passageControls && pending && item.kind !== "viewpoint") || !editor.hidden;
      }
      passage.replaceChildren(excerpt(draft, item));
      if (item.evidence) passage.prepend(element("strong", item.kind === "advice" ? "Your advice" : "Your passage"));
      if (edited && !item.kind) heading.textContent += " · Edited in draft";
      reason.hidden = edited && !item.kind;
      revision.hidden = edited || !item.revision;
      keep.hidden = edited;
      keep.setAttribute("aria-pressed", String(item.decision === "kept"));
      keep.textContent = item.decision === "kept" ? "Kept as written" : "Keep as written";
    };
    refreshCards.push(refresh);
    keep.addEventListener("click", () => {
      item.decision = item.decision === "kept" ? "open" : "kept";
      refresh();
      onDecision?.();
    });
    const finishEditing = () => {
      editor.hidden = true;
      controls.hidden = false;
      refresh();
      if (controls.hidden) sourceActions?.querySelector("button")?.focus();
      else edit.focus();
    };
    edit.addEventListener("click", () => {
      input.value = item.quote;
      controls.hidden = true;
      editor.hidden = false;
      input.focus();
      input.select();
    });
    cancel.addEventListener("click", finishEditing);
    save.addEventListener("click", () => {
      if (textarea && textarea.value !== draft) {
        textarea.dispatchEvent(new Event("input"));
        textarea.focus();
        return;
      }
      draft = editPassage(draft, findings, item, input.value);
      if (textarea) textarea.value = draft;
      onEdit?.(item);
      refreshCards.forEach(update => update());
      finishEditing();
    });
    refresh();
  }
  const pairedView = findings.length === 2 && findings.filter(n => n.kind === "viewpoint").length === 1 &&
    findings.some(n => ["fact-to-check", "source-match", "supported", "contradicted", "unconfirmed"].includes(n.kind));
  if ((paginate || recordText || pairedView) && findings.length > 1) {
    const cards = Array.from(container.children);
    const nav = element("nav", "", "note-actions");
    nav.setAttribute("aria-label", "Passage notes");
    if (pairedView) {
      const choices = findings.map((note, i) => {
        const choice = button(note.kind === "viewpoint" ? "Attributed view" : "Fact check");
        if (container.id) {
          cards[i].id = container.id + "-passage-" + (i + 1);
          choice.setAttribute("aria-controls", cards[i].id);
        }
        choice.addEventListener("click", () => select(i));
        return choice;
      });
      const select = active => choices.forEach((choice, i) => {
        cards[i].hidden = i !== active;
        choice.setAttribute("aria-pressed", String(i === active));
      });
      nav.append(...choices);
      container.prepend(nav);
      select(findings.findIndex(n => n.kind !== "viewpoint"));
      return item => { const at = findings.indexOf(item); if (at >= 0) select(at); };
    }
    const back = button("Previous passage");
    const next = button("Next passage");
    const position = element("span");
    position.setAttribute("role", "status");
    let index = 0;
    const select = at => {
      index = at;
      cards.forEach((card, i) => { card.hidden = i !== index; });
      back.disabled = index === 0;
      next.disabled = index === cards.length - 1;
      position.textContent = "Passage " + (index + 1) + " of " + cards.length;
    };
    back.addEventListener("click", () => select(index - 1));
    next.addEventListener("click", () => select(index + 1));
    nav.append(position, back, next);
    container.prepend(nav);
    select(0);
    return item => { const at = findings.indexOf(item); if (at >= 0) select(at); };
  }
}
