import {checkedCoverage} from "./article-coverage.mjs";
import {materialPanel} from "./material-view.mjs";

export function isArticleLink(value) {
  return /^https?:\/\/[^\s]+$/i.test(value.trim());
}

// Previewing a publisher's page and submitting prose are separate user actions.
export function setupArticleIntake({draft,submit,status,fetchPreview}) {
  const preview = document.getElementById("import-preview");
  const site = document.getElementById("import-site");
  const guidance = document.getElementById("import-guidance");
  const confirm = document.getElementById("import-complete");
  const material = document.getElementById("import-material");
  const sourceText = document.getElementById("source-text");
  const sourceName = document.getElementById("source-name");
  let current = null, excerpt = false, coverage;
  function renderMaterial() {
    material.replaceChildren();
    if (!coverage) return;
    const name = sourceText.value.trim() ? sourceName.value.trim() : "";
    material.append(materialPanel(coverage,draft.value,name));
  }
  function showCoverage(value) {
    coverage = checkedCoverage(value);
    renderMaterial();
  }
  sourceName.addEventListener("input",renderMaterial);
  sourceText.addEventListener("input",renderMaterial);
  draft.addEventListener("change",renderMaterial);
  let replacingAll = false;
  const refresh = () => {
    const linked = isArticleLink(draft.value);
    submit.textContent = linked ? "Preview article" : excerpt ? "Review this excerpt" : "Review my draft";
    document.getElementById("link-explanation").hidden = !linked;
    document.getElementById("provider-disclosure").hidden = linked;
  };
  draft.addEventListener("beforeinput",() => {
    replacingAll = draft.selectionStart === 0 && draft.selectionEnd === draft.value.length;
  });
  draft.addEventListener("input",() => {
    current?.abort();
    current = null;
    if (replacingAll || !draft.value.trim() || isArticleLink(draft.value)) {
      excerpt = false;
      showCoverage(undefined);
      preview.hidden = true;
    }
    replacingAll = false;
    refresh();
  });
  function markSelection() {
    if (isArticleLink(draft.value)) return;
    excerpt = true;
    site.parentElement.hidden = true;
    guidance.textContent = "The review will apply to this excerpt. To review the whole piece, first check that its opening and ending are here.";
    confirm.hidden = false;
    preview.hidden = false;
    refresh();
  }
  draft.addEventListener("slopcheck-selection",markSelection);
  confirm.addEventListener("click",() => {
    excerpt = false;
    confirm.hidden = true;
    guidance.textContent = "You marked this article as complete. You can still edit it before review.";
    refresh();
    submit.focus();
  });
  refresh();
  async function handleLink() {
    const url = draft.value.trim();
    if (!isArticleLink(url)) return false;
    if (current) return true;
    const request = new AbortController();
    current = request;
    submit.disabled = true;
    status("Looking for the article on the publisher’s page…");
    try {
      const result = await fetchPreview(url,request.signal);
      if (current !== request || draft.value.trim() !== url) return true;
      if (typeof result?.text !== "string" || !result.text.trim()) throw new Error("No article text was found. Paste your draft.");
      const captured = new URL(result.url);
      if (!["https:","http:"].includes(captured.protocol)) throw new Error("The publisher’s link could not be verified.");
      current = null;
      draft.value = [result.title,result.text].filter(Boolean).join("\n\n");
      draft.dispatchEvent(new Event("input",{bubbles:true}));
      site.href = captured.href;
      site.textContent = result.site || captured.hostname;
      site.parentElement.hidden = false;
      guidance.textContent = result.warning || "Check the opening and ending below. You can edit the text before review.";
      showCoverage(result.coverage);
      excerpt = Boolean(result.warning);
      confirm.hidden = !excerpt;
      preview.hidden = false;
      refresh();
      status("Article preview ready.");
      draft.focus({preventScroll:true});
      draft.setSelectionRange(0,0);
      draft.scrollTop = 0;
      preview.scrollIntoView({block:"nearest"});
    } catch (error) {
      if (current === request && !request.signal.aborted) status(error.message || "Could not load the article. Paste your draft instead.",true);
    } finally {
      if (current === request) current = null;
      if (!current) submit.disabled = false;
    }
    return true;
  }
  return {handleLink, markSelection, showCoverage, get coverage() { return coverage; }, get isExcerpt() { return excerpt; }};
}
