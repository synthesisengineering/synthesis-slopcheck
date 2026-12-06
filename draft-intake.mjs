import {checkedCoverage} from "./article-coverage.mjs";
import {materialPanel} from "./material-view.mjs";

export function isArticleLink(value) {
  return /^https?:\/\/[^\s]+$/i.test(value.trim());
}

const previewFailures = new Map([
  ["subscriber_only", ["The publisher marks this story as subscriber-only", "If you can share the article with this editor, paste the text or select a passage to review."]],
  ["refused", ["The publisher declined the request", "The site may limit automated readers. Open the link in your own browser to check what you can read."]],
  ["temporary", ["The page did not finish loading", "The connection may have been interrupted or the publisher may be temporarily unavailable. Try the link again."]],
  ["missing", ["Check the article address", "The publisher says the page is missing or has been removed. Check the link against the published story."]],
  ["unsupported", ["This page could not be imported", "Try the article’s web page or paste the text you want reviewed."]],
  ["browser_check", ["The browser check stopped the preview", "SlopCheck could not complete its browser check. You can try the link again."]],
  ["invalid_link", ["Check the article address", "Use the full address of a public article, beginning with https:// or http://."]],
  ["unreadable", ["No readable article appeared", "Open the page in your browser. If you can share its text with this editor, paste the article or the passage you want reviewed."]]
]);

// Previewing a publisher's page and submitting prose are separate user actions.
export function setupArticleIntake({draft,submit,status,fetchPreview,installation}) {
  const preview = document.getElementById("import-preview");
  const site = document.getElementById("import-site");
  const guidance = document.getElementById("import-guidance");
  const confirm = document.getElementById("import-complete");
  const material = document.getElementById("import-material");
  const excerptHelp = document.getElementById("excerpt-help");
  const recovery = document.getElementById("link-recovery");
  const recoveryTitle = document.getElementById("link-recovery-title");
  const retry = document.getElementById("retry-import");
  const sourceText = document.getElementById("source-text");
  const sourceName = document.getElementById("source-name");
  let current = null, excerpt = false, coverage;
  let replacement = null;
  function renderMaterial() {
    material.replaceChildren();
    const name = sourceText.value.trim() ? sourceName.value.trim() : "";
    const panel = materialPanel(coverage,draft.value,name);
    if (panel) material.append(panel);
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
  function replaceLink(mode) {
    replacement = mode;
    draft.focus();
    draft.select();
    status(mode === "link" ? "Check or replace the address, then choose Preview article."
      : mode === "passage" ? "Paste the passage you want reviewed over the selected link."
      : "Paste the article you can share with this editor over the selected link.");
  }
  document.getElementById("edit-import-link").addEventListener("click",() => replaceLink("link"));
  document.getElementById("paste-import-article").addEventListener("click",() => replaceLink("article"));
  document.getElementById("paste-import-passage").addEventListener("click",() => replaceLink("passage"));
  retry.addEventListener("click",handleLink);
  draft.addEventListener("keydown",event => {
    if (event.key === "Escape" && replacement) {
      replacement = null;
      recoveryTitle.focus();
    }
  });
  draft.addEventListener("beforeinput",() => {
    replacingAll = draft.selectionStart === 0 && draft.selectionEnd === draft.value.length;
  });
  draft.addEventListener("input",() => {
    current?.abort();
    current = null;
    const mode = replacement;
    replacement = null;
    if (!recovery.hidden) status("");
    recovery.hidden = true;
    if (replacingAll || !draft.value.trim() || isArticleLink(draft.value)) {
      excerpt = false;
      showCoverage(undefined);
      preview.hidden = true;
    }
    replacingAll = false;
    if (mode === "passage" && draft.value.trim() && !isArticleLink(draft.value)) markSelection();
    refresh();
  });
  function markSelection() {
    if (isArticleLink(draft.value)) return;
    excerpt = true;
    site.parentElement.hidden = true;
    guidance.textContent = "The review will apply to this excerpt. To review the whole piece, first check that its opening and ending are here.";
    excerptHelp.hidden = true;
    confirm.hidden = false;
    preview.hidden = false;
    refresh();
  }
  draft.addEventListener("slopcheck-selection",markSelection);
  confirm.addEventListener("click",() => {
    excerpt = false;
    confirm.hidden = true;
    excerptHelp.hidden = true;
    guidance.textContent = "You marked this article as complete. You can still edit it before review.";
    refresh();
    submit.focus();
  });
  refresh();
  async function handleLink() {
    const url = draft.value.trim();
    if (!isArticleLink(url)) return false;
    if (current) return true;
    replacement = null;
    const request = new AbortController();
    current = request;
    submit.disabled = true;
    retry.disabled = true;
    status("Looking for the article on the publisher’s page…");
    try {
      const result = await fetchPreview(url,request.signal);
      if (current !== request || draft.value.trim() !== url) return true;
      if (typeof result?.text !== "string" || !result.text.trim() || !URL.canParse(result.url)) {
        throw new Error("No readable article preview was returned.");
      }
      const captured = new URL(result.url);
      if (!["https:","http:"].includes(captured.protocol)) throw new Error("The publisher’s link could not be verified.");
      current = null;
      draft.value = [result.title,result.text].filter(Boolean).join("\n\n");
      draft.dispatchEvent(new Event("input",{bubbles:true}));
      site.href = captured.href;
      site.textContent = result.site || captured.hostname;
      site.parentElement.hidden = false;
      excerpt = result.excerpt === true || Boolean(result.warning);
      guidance.textContent = excerpt ? "Excerpt. " + (result.warning || "Check the ending against the published article.")
        : "Check the opening and ending below. You can edit the text before review.";
      showCoverage(result.coverage);
      excerptHelp.hidden = !excerpt;
      confirm.hidden = !excerpt;
      preview.hidden = false;
      refresh();
      status("Article preview ready.");
      draft.focus({preventScroll:true});
      draft.setSelectionRange(0,0);
      draft.scrollTop = 0;
      preview.scrollIntoView({block:"nearest"});
    } catch (error) {
      if (current === request && !request.signal.aborted) {
        const code = error.code || (error instanceof TypeError ? "temporary" : "unreadable");
        const [title,detail] = previewFailures.get(code) || previewFailures.get("unreadable");
        recoveryTitle.textContent = title;
        document.getElementById("link-recovery-detail").textContent = detail;
        retry.hidden = code !== "temporary" && code !== "browser_check";
        const host = installation?.();
        document.getElementById("link-access-guidance").textContent = host === "public"
          ? "The public editor reads public pages. If your newsroom offers publisher access, look for its editor in your internal tools directory."
          : host === "self-hosted"
          ? "This installation’s link reader requests public pages. Ask your operator which newsroom tools have publisher access."
          : "The link reader requests public pages. Your newsroom’s tools directory can tell you whether it offers publisher access.";
        recovery.hidden = false;
        status(code === "browser_check" ? error.message : "Preview stopped. Your draft is still here.",true);
        recoveryTitle.focus();
      }
    } finally {
      if (current === request) current = null;
      if (!current) {
        retry.disabled = false;
        submit.disabled = false;
      }
    }
    return true;
  }
  return {handleLink, markSelection, showCoverage, get coverage() { return coverage; }, get isExcerpt() { return excerpt; }};
}
