import {checkedCoverage} from "./article-coverage.mjs";
import {materialPanel} from "./material-view.mjs";
import {modelCatalog} from "./model-api.mjs";
import {setupDraftLinks} from "./draft-links.mjs";
import {reportingUrl} from "./reporting-sources.mjs";

export function isArticleLink(value) {
  return /^https?:\/\/[^\s]+$/i.test(value.trim());
}

const publicPreviewAccess = "The public editor reads public pages. Your subscription sign-in stays in your browser.";

const previewFailures = new Map([
  ["subscriber_only", ["The publisher marks this story as subscriber-only", "If you can share the article with this editor, paste the text or select a passage to review."]],
  ["refused", ["The publisher declined the request", "The site may limit automated readers. Open the link in your own browser to check what you can read."]],
  ["temporary", ["The page did not finish loading", "The connection may have been interrupted or the publisher may be temporarily unavailable. Try the link again."]],
  ["missing", ["Check the article address", "The publisher says the page is missing or has been removed. Check the link against the published story."]],
  ["unsupported", ["This page could not be imported", "Try the article’s web page or paste the text you want reviewed."]],
  ["browser_check", ["The browser check stopped the preview", "Synthesis Story Review could not complete its browser check. You can try the link again."]],
  ["publisher_access", ["This edition is unavailable here", "This installation’s publisher source could not provide the requested edition. Check the address or ask your installation operator about access."]],
  ["publisher_unavailable", ["The publisher connection is unavailable", "Try the link again or ask your installation operator to check the publisher connection."]],
  ["invalid_link", ["Check the article address", "Use the full address of a public article, beginning with https:// or http://."]],
  ["unreadable", ["No readable article appeared", "Open the page in your browser. If you can share its text with this editor, paste the article or the passage you want reviewed."]]
]);

const publisherReviewFailures = new Map([
  ["publisher_access","The publisher could not authorize this edition. Your draft is still here. Ask your installation operator about access."],
  ["publisher_unavailable","The publisher connection is unavailable. Your draft is still here. Try refreshing the edition again."],
  ["publisher_changed","The source has changed since your preview. Refresh from the publisher to see the new edition alongside your draft."],
  ["publisher_reviewer_denied","The publisher has not cleared this reviewer for the edition. Ask your installation operator which reviewer is permitted."],
  ["publisher_receipt_expired","This edition’s review permission has expired. Refresh from the publisher to check it again."]
]);

function sourceIdentity(source) {
  const details = [source.publication || source.id,source.edition];
  if (source.revision) details.push("Revision " + source.revision);
  if (source.byline) details.push("By " + source.byline);
  if (source.sourceId) details.push("Story " + source.sourceId);
  for (const [label,value] of [["Published",source.publishedAt],["Updated",source.updatedAt]]) {
    if (value && Number.isFinite(Date.parse(value))) {
      details.push(label + " " + new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(new Date(value)));
    }
  }
  return details.filter(Boolean).join(" · ");
}

function sourceScope(source) {
  const labels = {complete:"Complete publisher edition.",partial:"Partial publisher edition.",unknown:"The publisher could not verify the ending."};
  return [labels[source.completeness],...(Array.isArray(source.missing) ? source.missing : [])].filter(Boolean).join(" ");
}

function reviewPermission(source) {
  const reviewers = source.reviewers.map(({provider,model}) => {
    const name = modelCatalog[provider]?.name || (provider === "ollama" ? "Ollama" : provider);
    if (model === "*") return "any " + name + " model";
    const label = modelCatalog[provider]?.models.find(entry=>entry.id === model)?.label || model;
    return name + " (" + label + ")";
  });
  return [source.notice,reviewers.length ? "This edition can be reviewed with " + reviewers.join(", ") + "." : "The publisher has cleared this edition for preview only."].filter(Boolean).join(" ");
}

function previewText(result) {
  return [result.title,result.text].filter(Boolean).join("\n\n");
}

// Previewing a publisher's page and submitting prose are separate user actions.
export function setupArticleIntake({draft,submit,status,fetchPreview,configuration,usingHosted,chooseHosted,onSourceChange,clearReview,reporting}) {
  const preview = document.getElementById("import-preview");
  const site = document.getElementById("import-site");
  const guidance = document.getElementById("import-guidance");
  const confirm = document.getElementById("import-complete");
  const material = document.getElementById("import-material");
  const excerptHelp = document.getElementById("excerpt-help");
  const recovery = document.getElementById("link-recovery");
  const recoveryTitle = document.getElementById("link-recovery-title");
  const retry = document.getElementById("retry-import");
  const byId = id => document.getElementById(id);
  const sourcePanel = byId("publisher-edition");
  const candidatePanel = byId("publisher-candidate");
  const publisherRefresh = byId("publisher-refresh");
  let current = null, excerpt = false, coverage;
  let replacement = null;
  let sourceResult = null;
  let requestedUrl = "";
  let candidate = null;
  let blocked = "";
  let fetchingEdition = false;
  let knownIncompleteText = null;
  let settingPreview = false;
  const draftLinks = setupDraftLinks({draft,reporting,fetchPreview,
    pasteBase:() => ["article","passage"].includes(replacement) ? reportingUrl(draft.value.trim()) : undefined});

  function reviewRestriction() {
    if (!sourceResult) return "";
    if (candidate) return "Choose whether to use the refreshed publisher edition or keep your draft.";
    if (blocked) return blocked;
    if (isArticleLink(draft.value)) return "Start a different draft to preview another link.";
    if (!usingHosted()) return "Use the installation reviewer to review this publisher edition.";
    const reviewer = configuration()?.reviewer;
    if (!reviewer) return "The installation could not identify its reviewer. Ask your operator to check the setup.";
    if (!sourceResult.publisher.reviewers.some(item => item.provider === reviewer.provider && (item.model === "*" || item.model === reviewer.model))) {
      return publisherReviewFailures.get("publisher_reviewer_denied");
    }
    return "";
  }

  function renderPublisher() {
    sourcePanel.hidden = !sourceResult;
    candidatePanel.hidden = !candidate;
    onSourceChange?.(Boolean(sourceResult));
    if (!sourceResult) return;
    const source = sourceResult.publisher;
    byId("publisher-identity").textContent = sourceIdentity(source);
    byId("publisher-scope").textContent = sourceScope(source);
    byId("publisher-rights").textContent = reviewPermission(source);
    byId("publisher-review-status").textContent = reviewRestriction();
    byId("publisher-use-site").hidden = usingHosted();
    if (candidate) {
      byId("publisher-candidate-info").textContent = sourceIdentity(candidate.publisher);
      byId("publisher-candidate-scope").textContent = sourceScope(candidate.publisher);
      byId("publisher-candidate-rights").textContent = reviewPermission(candidate.publisher);
      byId("publisher-candidate-text").value = previewText(candidate);
    } else byId("publisher-candidate-text").value = "";
  }

  function syncInstallation() {
    const settings = configuration();
    const connected = settings?.publisherSources?.configured === true;
    byId("link-explanation").textContent = connected
      ? "This installation checks matching links with its publisher sources. Other links use public pages. Previewing sends nothing for scoring."
      : settings?.installation === "public"
      ? publicPreviewAccess + " You can edit the preview before sending it for review."
      : "Preview fetches the publisher’s public page. You can edit the article before sending it for review.";
    renderPublisher();
  }

  function refusePublisherReview(code) {
    if (!sourceResult || !publisherReviewFailures.has(code)) return false;
    blocked = publisherReviewFailures.get(code);
    renderPublisher();
    byId("publisher-heading").focus();
    return true;
  }
  function renderMaterial() {
    material.replaceChildren();
    const name = reporting.names().join(" · ");
    const panel = materialPanel(coverage,draft.value,name);
    if (panel) material.append(panel);
  }
  function showCoverage(value) {
    coverage = checkedCoverage(value);
    renderMaterial();
  }
  reporting.container.addEventListener("reporting-change",renderMaterial);
  draft.addEventListener("change",renderMaterial);
  let replacingAll = false;
  const refresh = () => {
    const linked = !sourceResult && isArticleLink(draft.value);
    submit.textContent = linked ? "Preview article" : excerpt ? "Review this excerpt" : "Review my draft";
    submit.setAttribute("aria-describedby",linked ? "link-explanation" : "provider-disclosure allowance-summary");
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
    if (!fetchingEdition) {
      current?.abort();
      current = null;
    }
    const mode = replacement;
    replacement = null;
    if (!recovery.hidden) status("");
    recovery.hidden = true;
    if (!sourceResult && !settingPreview && ((replacingAll && knownIncompleteText === null) || !draft.value.trim() || isArticleLink(draft.value))) {
      excerpt = false;
      knownIncompleteText = null;
      showCoverage(undefined);
      preview.hidden = true;
    }
    if (!sourceResult && knownIncompleteText !== null) confirm.hidden = draft.value.trim().length <= knownIncompleteText.length;
    replacingAll = false;
    if (mode === "passage" && draft.value.trim() && !isArticleLink(draft.value)) markSelection();
    if (sourceResult && !settingPreview) renderPublisher();
    refresh();
  });
  function markSelection() {
    if (isArticleLink(draft.value)) return;
    excerpt = true;
    site.parentElement.hidden = !sourceResult;
    guidance.textContent = "The review will apply to this excerpt. To review the whole piece, first check that its opening and ending are here.";
    excerptHelp.hidden = true;
    confirm.hidden = Boolean(sourceResult) || knownIncompleteText !== null;
    preview.hidden = false;
    refresh();
  }
  draft.addEventListener("slopcheck-selection",markSelection);
  confirm.addEventListener("click",() => {
    if (sourceResult || (knownIncompleteText !== null && draft.value.trim().length <= knownIncompleteText.length)) return;
    excerpt = false;
    knownIncompleteText = null;
    confirm.hidden = true;
    excerptHelp.hidden = true;
    guidance.textContent = "You marked this article as complete. You can still edit it before review.";
    refresh();
    submit.focus();
  });
  function acceptPreview(result,url) {
    requestedUrl = result.publisher ? url : "";
    sourceResult = result.publisher ? result : null;
    candidate = null;
    blocked = "";
    const captured = new URL(result.url);
    settingPreview = true;
    draft.value = previewText(result);
    draft.dispatchEvent(new Event("input",{bubbles:true}));
    draftLinks.replace(!sourceResult && Array.isArray(result.links) ? result.links : []);
    settingPreview = false;
    site.href = captured.href;
    site.textContent = result.site || captured.hostname;
    site.parentElement.hidden = false;
    excerpt = result.excerpt === true || Boolean(result.warning) || Boolean(sourceResult && result.publisher.completeness !== "complete");
    knownIncompleteText = result.knownIncomplete === true ? draft.value.trim() : null;
    guidance.textContent = excerpt ? "Excerpt. " + (result.warning || "The review will cover only the text shown here.")
      : "Check the opening and ending below. You can edit the text before review.";
    if (excerpt && !sourceResult && configuration()?.installation === "public") {
      guidance.textContent += " Compare the ending here with the publisher’s. You can paste missing text you have permission to share or review just this excerpt.";
    }
    showCoverage(result.coverage);
    excerptHelp.hidden = !excerpt;
    excerptHelp.href = sourceResult ? "faq.html#publisher-edition-help" : "faq.html#link-preview-help";
    confirm.hidden = !excerpt || Boolean(sourceResult) || knownIncompleteText !== null;
    preview.hidden = false;
    byId("publisher-discard").hidden = true;
    renderPublisher();
    refresh();
    status("Article preview ready.");
    draft.focus({preventScroll:true});
    draft.setSelectionRange(0,0);
    draft.scrollTop = 0;
    preview.scrollIntoView({block:"nearest"});
  }

  async function requestPreview(url,refreshing) {
    if (current) return true;
    replacement = null;
    fetchingEdition = refreshing;
    if (refreshing) {
      clearReview();
      candidate = null;
      renderPublisher();
    }
    const request = new AbortController();
    current = request;
    submit.disabled = true;
    retry.disabled = true;
    publisherRefresh.disabled = true;
    status("Looking for the article on the publisher’s page…");
    try {
      const result = await fetchPreview(url,request.signal);
      if (current !== request || (!refreshing && draft.value.trim() !== url)) return true;
      const sourceExpected = refreshing || (result && Object.hasOwn(result,"publisher"));
      if (typeof result?.text !== "string" || !result.text.trim() || !URL.canParse(result.url) ||
          !["https:","http:"].includes(new URL(result.url).protocol)) {
        throw Object.assign(new Error("No readable article preview was returned."),{code:sourceExpected ? "publisher_unavailable" : "unreadable"});
      }
      if (sourceExpected) {
        const source = result.publisher;
        if (!source || typeof source.receipt !== "string" || !source.receipt.trim() ||
            typeof source.editionFingerprint !== "string" || !source.editionFingerprint ||
            !["complete","partial","unknown"].includes(source.completeness) || !Array.isArray(source.reviewers) ||
            source.reviewers.some(item=>!item || typeof item.provider !== "string" || typeof item.model !== "string")) {
          throw Object.assign(new Error("The publisher edition could not be verified."),{code:"publisher_access"});
        }
      }
      current = null;
      recovery.hidden = true;
      if (refreshing) {
        candidate = result;
        if (!sameEdition(candidate)) blocked = publisherReviewFailures.get("publisher_changed");
        renderPublisher();
        status("Refreshed publisher edition ready. Your draft is still in the editor.");
        byId("publisher-candidate-heading").focus();
      } else acceptPreview(result,url);
    } catch (error) {
      if (current === request && !request.signal.aborted) {
        const code = error.code || (error instanceof TypeError ? "temporary" : "unreadable");
        if (refreshing) {
          refusePublisherReview(publisherReviewFailures.has(code) ? code : "publisher_unavailable");
          status("The publisher refresh stopped. Your draft is still in the editor.", true);
          return true;
        }
        const [title,detail] = previewFailures.get(code) || previewFailures.get("unreadable");
        recoveryTitle.textContent = title;
        document.getElementById("link-recovery-detail").textContent = detail;
        retry.hidden = !["temporary","browser_check","publisher_unavailable"].includes(code);
        const publisherProblem = code === "publisher_access" || code === "publisher_unavailable";
        const openPage = byId("open-import-page");
        openPage.removeAttribute("href");
        const address = ["refused","subscriber_only"].includes(code) && reportingUrl(url);
        openPage.hidden = !address;
        if (address) openPage.href = address;
        byId("paste-import-article").hidden = byId("paste-import-passage").hidden = publisherProblem;
        const help = byId("link-recovery-help");
        help.href = publisherProblem ? "faq.html#publisher-edition-help" : "faq.html#link-preview-help";
        help.textContent = publisherProblem ? "Help with publisher editions" : "Help with article links";
        const host = configuration()?.installation;
        document.getElementById("link-access-guidance").textContent = code === "publisher_access"
          ? "When asking for help, give the operator the article link and the edition you were looking for."
          : configuration()?.publisherSources?.configured
          ? "This installation uses approved publisher sources for matching links. Ask your operator which publications are connected."
          : host === "public"
          ? publicPreviewAccess + " If your newsroom offers publisher access, look for its editor in your internal tools directory."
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
        fetchingEdition = false;
        publisherRefresh.disabled = false;
        retry.disabled = false;
        submit.disabled = false;
      }
    }
    return true;
  }

  function sameEdition(other) {
    return sourceResult?.publisher.editionFingerprint === other.publisher.editionFingerprint;
  }

  function handleLink() {
    const url = draft.value.trim();
    return !sourceResult && isArticleLink(url) ? requestPreview(url,false) : false;
  }
  publisherRefresh.addEventListener("click",() => { if (sourceResult) requestPreview(requestedUrl,true); });
  byId("publisher-accept").addEventListener("click",() => { if (candidate) acceptPreview(candidate,requestedUrl); });
  byId("publisher-keep").addEventListener("click",() => {
    if (!candidate) return;
    if (sameEdition(candidate)) {
      sourceResult = candidate;
      blocked = "";
    }
    candidate = null;
    renderPublisher();
    status("Your draft is still in the editor.");
    draft.focus();
  });
  byId("publisher-use-site").addEventListener("click",() => {
    chooseHosted();
    renderPublisher();
    submit.focus();
  });
  byId("publisher-new-draft").addEventListener("click",() => {
    byId("publisher-discard").hidden = false;
    byId("publisher-cancel").focus();
  });
  byId("publisher-cancel").addEventListener("click",() => {
    byId("publisher-discard").hidden = true;
    byId("publisher-new-draft").focus();
  });
  byId("publisher-clear").addEventListener("click",() => {
    current?.abort();
    current = sourceResult = candidate = knownIncompleteText = null;
    fetchingEdition = excerpt = false;
    requestedUrl = blocked = "";
    reporting.replace([]);
    for (const field of [draft,byId("reader-assignment"),byId("writer-question")]) {
      field.value = "";
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }
    renderPublisher();
    status("Ready for another draft.");
    draft.focus();
  });
  syncInstallation();
  refresh();
  return {handleLink,markSelection,showCoverage,syncInstallation,reviewRestriction,refusePublisherReview,
    get publisher() { return sourceResult?.publisher; }, get coverage() { return coverage; }, get isExcerpt() { return excerpt; }};
}
