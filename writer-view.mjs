import { editPassage } from "./writer-review.mjs";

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

// Model text and draft excerpts are always text nodes, even when they contain HTML.
function excerpt(draft, { start, end, quote }, wholeDraft) {
  const block = element("blockquote", "", "excerpt");
  if (wholeDraft) {
    block.append(draft.slice(0, start), element("mark", quote), draft.slice(end));
    return block;
  }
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

export function showWritingNotes(container, draft, findings, { textarea, onEdit, wholeDraft = false } = {}) {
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
    controls.append(edit, keep);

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
    container.append(card);

    const refresh = () => {
      const before = draft.slice(0, item.start);
      const previousLines = before.slice(0, before.lastIndexOf("\n") + 1);
      heading.textContent = item.title || "Paragraph " + (1 + previousLines.split("\n").filter(line => line.trim()).length);
      passage.replaceChildren(excerpt(draft, item, wholeDraft));
      const edited = item.decision === "edited";
      if (edited) heading.textContent += " · Edited in draft";
      reason.hidden = revision.hidden = keep.hidden = edited;
      keep.setAttribute("aria-pressed", String(item.decision === "kept"));
      keep.textContent = item.decision === "kept" ? "Kept as written" : "Keep as written";
    };
    refreshCards.push(refresh);
    keep.addEventListener("click", () => {
      item.decision = item.decision === "kept" ? "open" : "kept";
      refresh();
    });
    const finishEditing = () => {
      editor.hidden = true;
      controls.hidden = false;
      edit.focus();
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
      onEdit?.();
      refreshCards.forEach(update => update());
      finishEditing();
    });
    refresh();
  }
}
