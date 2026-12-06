import { readArticle, articleSize } from "./article-review.mjs";
import { showArticle } from "./article-view.mjs";
import { setupArticleIntake, isArticleLink } from "./draft-intake.mjs";
import { installPageCapture } from "./page-capture.mjs";
import { receiveComparisonDraft, sendToComparison } from "./compare-transfer.mjs";
import "./providers.js";
import { editorialRecord, checkWording, paragraphs, UnreadableReview } from "./writer-review.mjs";
import { reporterFeedback, showWritingNotes } from "./writer-view.mjs";
import { rubricVersion } from "./review-contract.mjs";

const MANIFEST_URL =
  "https://raw.githubusercontent.com/synthesisengineering/synthesis-skills/main/tools/slop-detection/manifest.md";

const SKILL_CACHE_KEY = "slopcheck.skill-cache.v2";
const SKILL_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const STORAGE = {
  key: {
    session: "slopcheck.api-key.session",
    persistent: "slopcheck.api-key.persistent",
  },
  provider: "slopcheck.provider",
  model: "slopcheck.model",
  tier: "slopcheck.tier",
};

let el = {};
let skillContentCache = null; // { manifestText, skillContent: { [relativePath]: text }, timestamp }
let currentTier = "hosted";
let activeRun = null;
let sourcedReading = null;
let sponsor = null;
let sponsorRead = null;
let refreshTimer;
let availabilityRead = false;
let fundingPausedUntil = 0;
let articleIntake;
let comparisonDraftId;
const reviewUrl = new URL("api/review", import.meta.url);
async function refreshSponsor() {
  if (sponsorRead) return sponsorRead;
  sponsorRead = (async () => {
    try {
      const response = await fetch(reviewUrl, {cache:"no-store", signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error("Hosted review is unavailable.");
      const config = await response.json();
      if (typeof config.provider !== "string" || !Number.isSafeInteger(config.maxCharacters)) throw new Error("Invalid review configuration.");
      if (sponsor && sponsor.provider !== config.provider) fundingPausedUntil = 0;
      const pause = Date.parse(config.fundingPausedUntil);
      if (pause > Date.now()) fundingPausedUntil = Math.max(fundingPausedUntil,pause);
      sponsor = config;
      const savedNav = $("saved-reviews-nav");
      savedNav.hidden = config.installation !== "self-hosted" || config.history?.enabled !== true;
      const eligibility = $("private-draft-eligibility");
      eligibility.hidden = savedNav.hidden || config.history.mode !== "standalone" || Boolean(articleIntake?.publisher);
      eligibility.textContent = !savedNav.hidden && config.history.mode === "standalone" ? "You can save a private review before you have a newsroom story link. Reviews with a reporting attachment are available to read here, but cannot be saved on this installation." : "";
      if (savedNav.hidden) savedNav.replaceChildren();
      else if (!savedNav.firstChild) {
        const saved = document.createElement("a");
        saved.href = new URL("saved-view.html", import.meta.url);
        saved.textContent = "Saved reviews";
        savedNav.append(saved);
      }
      updateReviewRoute();
      articleIntake?.syncInstallation();
      return config;
    } catch (error) {
      if (!sponsor) throw error;
      sponsor = {...sponsor, allowance:undefined};
      return sponsor;
    } finally {
      availabilityRead = true;
      sponsorRead = null;
      renderAllowance();
      scheduleAllowanceRead();
    }
  })();
  return sponsorRead;
}

function scheduleAllowanceRead() {
  clearTimeout(refreshTimer);
  if (document.hidden || currentTier !== "hosted" || (sponsor?.allowance?.limit === null && fundingPausedUntil <= Date.now())) return;
  const untilReset = Date.parse(sponsor?.allowance?.resetsAt) - Date.now();
  const delay = untilReset >= 0 ? Math.min(60000, untilReset + 100) : 60000;
  refreshTimer = setTimeout(() => refreshSponsor().catch(() => {}), delay);
}

function updateReviewButton() {
  const exhausted = currentTier === "hosted" && (sponsor?.allowance?.remaining === 0 || fundingPausedUntil > Date.now());
  el.analyzeButton.setAttribute("aria-disabled",String(Boolean(articleIntake?.reviewRestriction()) || (exhausted && !isArticleLink(el.content.value))));
}

function renderAllowance() {
  const panel = $("review-availability");
  panel.hidden = currentTier !== "hosted";
  updateReviewButton();
  if (panel.hidden) return;
  const quota = sponsor?.allowance;
  const isPublic = sponsor?.installation === "public";
  const limited = Number.isSafeInteger(quota?.limit) && quota.limit > 0;
  const known = limited && Number.isSafeInteger(quota.remaining) && quota.remaining >= 0 && quota.remaining <= quota.limit;
  const low = known && quota.remaining <= Math.ceil(quota.limit / 10);
  const fundingPaused = fundingPausedUntil > Date.now();
  let summary, detail = "";
  if (fundingPaused) {
    summary = "Sponsored reviews are paused.";
    detail = articleIntake?.publisher
      ? "This installation’s provider has reached its spending limit. Your draft stays in this tab. Ask your installation operator when reviews will resume."
      : "This site’s provider has reported a spending limit or exhausted credits. You can try the saved example or use another review option below.";
    if (known) detail += " " + quota.remaining + " of " + quota.limit + " daily slots remain.";
  } else if (known) {
    const reviews = isPublic ? "free reviews" : "hosted reviews";
    summary = quota.remaining === 0
      ? "All " + quota.limit + " " + reviews + " for today have been used."
      : quota.remaining + " of " + quota.limit + " " + reviews + " left today.";
    if (low) {
      detail = isPublic ? "This site pays the model provider for each review. " : "This installation shares a daily allowance. ";
      detail += "The allowance resets at midnight UTC.";
      const reset = new Date(quota.resetsAt);
      if (Number.isFinite(reset.getTime())) {
        detail += " In your time zone, that’s " + reset.toLocaleString(undefined,{weekday:"short",hour:"numeric",minute:"2-digit",timeZoneName:"short"}) + ".";
      }
    }
  } else if (quota?.limit === null && sponsor.installation === "self-hosted") {
    summary = "This installation has no daily review cap.";
  } else if (availabilityRead) {
    summary = "We couldn’t check how many hosted reviews remain.";
    detail = "You can still try a review. Your draft stays here if the service is unavailable.";
  } else {
    summary = "Checking today’s review availability…";
  }
  panel.classList.toggle("low-allowance", low || fundingPaused);
  if ($("allowance-summary").textContent !== summary) $("allowance-summary").textContent = summary;
  $("allowance-options").hidden = !detail;
  $("allowance-detail").textContent = detail;
  $("check-allowance").hidden = !fundingPaused && known && quota.remaining > 0;
}

function setupAllowance() {
  $("allowance-own-key").addEventListener("click", () => {
    el.settings.open = true;
    document.querySelector('input[name="tier"][value="byok"]').click();
    el.apiKey.focus();
  });
  const refresh = () => {
    if (!document.hidden && currentTier === "hosted") refreshSponsor().catch(() => {});
    else scheduleAllowanceRead();
  };
  $("check-allowance").addEventListener("click", refresh);
  el.content.addEventListener("input", updateReviewButton);
  window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  document.addEventListener("visibilitychange", refresh);
  refresh();
}

function $(id) {
  return document.getElementById(id);
}

function init() {
  el = {
    tierRadios: document.querySelectorAll('input[name="tier"]'),
    provider: $("provider"),
    model: $("model"),
    modelHelp: $("model-help"),
    apiKey: $("api-key"),
    toggleKeyVisibility: $("toggle-key-visibility"),
    rememberKey: $("remember-key"),
    clearKey: $("clear-key"),
    content: $("content"),
    charCount: $("char-count"),
    analyzeButton: $("analyze-button"),
    retryButton: $("retry-review"),
    detailedButton: $("detailed-button"),
    localButton: $("local-button"),
    route: $("review-route"),
    settings: $("review-settings"),
    status: $("status"),
    progressList: $("progress-list"),
    resultSection: $("result-section"),
    result: $("result"),
    resultHeading: $("result-heading"),
    summary: $("review-summary"),
    reportActions: $("report-actions"),
    copyResult: $("copy-result"),
    downloadResult: $("download-result"),
    byokOnlyEls: document.querySelectorAll(".byok-only"),
    hostedOnlyEls: document.querySelectorAll(".hosted-only"),
    hostedStatus: $("hosted-status"),
    hostedStatusText: $("hosted-status-text"),
  };

  setupTierSelect();
  setupProviderSelect();
  setupModelSelect();
  setupKeyPersistence();
  setupAllowance();
  $("article-genre").addEventListener("change", abandonReview);
  $("reader-assignment").addEventListener("input", () => {
    if (activeRun || !el.resultSection.hidden) abandonReview();
  });
  setupCharCount();
  articleIntake = setupArticleIntake({draft:el.content,submit:el.analyzeButton,status:setStatus,
    configuration:() => sponsor,usingHosted:() => currentTier === "hosted",
    chooseHosted:() => document.querySelector('input[name="tier"][value="hosted"]').click(),
    onSourceChange:updateSourceControls,clearReview:abandonReview,fetchPreview:async (url,signal) => {
    const config = sponsor || await refreshSponsor().catch(() => null);
    const token = await getTurnstileToken(signal, config?.siteKey || "").catch(cause => {
      throw Object.assign(new Error("The browser check stopped before SlopCheck requested the article. Choose Preview article to try again, or replace the link with the article text.", {cause}), {code:"browser_check"});
    });
    const response = await fetch(new URL("api/import",import.meta.url),{
      method:"POST",headers:{"Content-Type":"application/json","X-Turnstile-Token":token},
      body:JSON.stringify({url}),signal
    });
    const preview = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(preview.error || "Link preview stopped."), {code:preview.code});
    return preview;
  }});
  installPageCapture(el.content,setStatus);
  receiveComparisonDraft(input => {
    if (el.content.value) return;
    el.content.value = input.draft;
    el.content.dispatchEvent(new Event("input",{bubbles:true}));
    if (input.excerpt) articleIntake.markSelection();
    if (input.coverage) articleIntake.showCoverage(input.coverage);
    $("article-genre").value = input.genre || "Auto";
    $("source-name").value = input.source?.name || "";
    $("source-text").value = input.source?.text || "";
    $("source-text").dispatchEvent(new Event("input",{bubbles:true}));
    $("reader-assignment").value = input.assignment ?? "";
    comparisonDraftId = input.draftId;
    setStatus("Draft loaded from the comparison. Review it when you’re ready.");
  });
  for (const id of ["source-name", "source-text"]) {
    $(id).addEventListener("input", () => {
      if (activeRun || !el.resultSection.hidden) abandonReview();
    });
  }
  setupAnalyze();
  setupResultActions();
}

// ---------- Tier selection ----------

function setupTierSelect() {
  const savedTier = localStorage.getItem(STORAGE.tier) === "byok" ? "byok" : "hosted";
  currentTier = savedTier;
  el.tierRadios.forEach((r) => {
    r.checked = r.value === savedTier;
    r.addEventListener("change", () => {
      if (r.checked) {
        if (r.value === "byok" && articleIntake?.publisher) {
          document.querySelector('input[name="tier"][value="hosted"]').checked = true;
          currentTier = "hosted";
          applyTierUi();
          return;
        }
        currentTier = r.value;
        abandonReview();
        localStorage.setItem(STORAGE.tier, currentTier);
        applyTierUi();
        populateModelOptions();
        if (currentTier === "hosted") refreshSponsor().catch(() => {});
      }
    });
  });
  applyTierUi();
}

function applyTierUi() {
  el.byokOnlyEls.forEach((node) => {
    node.style.display = currentTier === "byok" ? "" : "none";
  });
  el.hostedOnlyEls.forEach((node) => {
    node.style.display = currentTier === "hosted" ? "" : "none";
    if (currentTier === "hosted") node.hidden = false;
  });

  if (currentTier === "hosted") el.hostedStatusText.textContent =
    "Your site provides the review. You can use your own provider key here if you prefer.";
  articleIntake?.syncInstallation();
  renderAllowance();
  scheduleAllowanceRead();
}

// ---------- Provider and model selects ----------

function setupProviderSelect() {
  el.provider.innerHTML = "";
  Object.entries(window.SLOPCHECK_PROVIDERS).forEach(([id, p]) => {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = p.name;
    el.provider.appendChild(opt);
  });

  const stored = localStorage.getItem(STORAGE.provider);
  const savedProvider = Object.hasOwn(window.SLOPCHECK_PROVIDERS, stored) ? stored : "openai";
  el.provider.value = savedProvider;

  el.provider.addEventListener("change", () => {
    abandonReview();
    localStorage.setItem(STORAGE.provider, el.provider.value);
    populateModelOptions();
  });

  populateModelOptions();
}

function updateReviewRoute() {
  if (articleIntake?.publisher) {
    el.route.textContent = currentTier === "hosted"
      ? "Review sends this edition, your edits and any reporting you attach to " + (sponsor?.provider || "the installation reviewer") + " if the publisher permits it."
      : "This edition requires the installation reviewer. Choose Use installation reviewer in the publisher preview.";
    return;
  }
  const provider = window.SLOPCHECK_PROVIDERS[el.provider.value];
  if (!provider) return;
  el.route.textContent = currentTier === "hosted"
    ? (sponsor ? "This review sends your draft, any audience note and any attached source to " + sponsor.provider + ". No personal API key required." : "The hosted review needs no personal API key.")
    : `This review sends your draft, any audience note and any attached source directly to ${provider.name} with your own key. You can switch to a free review in Review options.`;
}

function updateSourceControls(hasPublisher) {
  document.querySelector('input[name="tier"][value="byok"]').disabled = hasPublisher;
  el.byokOnlyEls.forEach(node => {
    node.style.display = !hasPublisher && currentTier === "byok" ? "" : "none";
  });
  el.detailedButton.disabled = Boolean(activeRun) || hasPublisher;
  $("allowance-alternatives").hidden = hasPublisher;
  el.hostedStatusText.textContent = hasPublisher ? "The publisher’s permission applies to this installation’s reviewer."
    : "Your site provides the review. You can use your own provider key here if you prefer.";
  $("private-draft-eligibility").hidden = hasPublisher || sponsor?.installation !== "self-hosted" ||
    sponsor.history?.enabled !== true || sponsor.history.mode !== "standalone";
  updateReviewRoute();
  updateReviewButton();
}

function populateModelOptions() {
  const provider = window.SLOPCHECK_PROVIDERS[el.provider.value];
  if (!provider) return;
  updateReviewRoute();
  el.model.innerHTML = "";

  // The operator selects the sponsored model. This selector is for personal keys.
  const eligibleModels = provider.models;
  eligibleModels.forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m.id;
    const contextStr = m.contextLimit ? ` [${(m.contextLimit / 1000).toFixed(0)}K context]` : "";
    opt.textContent = m.label + contextStr;
    el.model.appendChild(opt);
  });

  const savedModel = localStorage.getItem(STORAGE.model);
  const validModel = eligibleModels.find((m) => m.id === savedModel);
  if (validModel) {
    el.model.value = savedModel;
  } else {
    el.model.value = eligibleModels.find(m => m.id === provider.defaultModel)?.id || eligibleModels[0].id;
  }

  if (el.modelHelp) el.modelHelp.textContent = "";
}

function setupModelSelect() {
  el.model.addEventListener("change", () => {
    abandonReview();
    localStorage.setItem(STORAGE.model, el.model.value);
  });
}

// ---------- API key handling ----------

function setupKeyPersistence() {
  const persistentKey = localStorage.getItem(STORAGE.key.persistent);
  const sessionKey = sessionStorage.getItem(STORAGE.key.session);

  if (persistentKey) {
    el.apiKey.value = persistentKey;
    el.rememberKey.checked = true;
  } else if (sessionKey) {
    el.apiKey.value = sessionKey;
  }

  el.apiKey.addEventListener("input", () => {
    const key = el.apiKey.value;
    if (el.rememberKey.checked) {
      localStorage.setItem(STORAGE.key.persistent, key);
      sessionStorage.removeItem(STORAGE.key.session);
    } else {
      sessionStorage.setItem(STORAGE.key.session, key);
      localStorage.removeItem(STORAGE.key.persistent);
    }
  });

  el.rememberKey.addEventListener("change", () => {
    const key = el.apiKey.value;
    if (el.rememberKey.checked) {
      localStorage.setItem(STORAGE.key.persistent, key);
      sessionStorage.removeItem(STORAGE.key.session);
    } else {
      sessionStorage.setItem(STORAGE.key.session, key);
      localStorage.removeItem(STORAGE.key.persistent);
    }
  });

  el.toggleKeyVisibility.addEventListener("click", () => {
    if (el.apiKey.type === "password") {
      el.apiKey.type = "text";
      el.toggleKeyVisibility.textContent = "Hide";
    } else {
      el.apiKey.type = "password";
      el.toggleKeyVisibility.textContent = "Show";
    }
  });

  el.clearKey.addEventListener("click", () => {
    el.apiKey.value = "";
    localStorage.removeItem(STORAGE.key.persistent);
    sessionStorage.removeItem(STORAGE.key.session);
    el.rememberKey.checked = false;
    setStatus("Stored key cleared.");
  });
}

// ---------- Character count and URL-hash content prefill ----------

function updateDraftCount() {
  const value = el.content.value;
  const words = value.trim() ? value.trim().split(/\s+/u).length : 0;
  const count = paragraphs(value).length;
  el.charCount.textContent = words.toLocaleString() + (words === 1 ? " word" : " words") +
    (count ? " · " + count.toLocaleString() + (count === 1 ? " paragraph" : " paragraphs") : "");
}

function setupCharCount() {
  el.content.addEventListener("input", () => {
    if (activeRun || !el.resultSection.hidden) {
      abandonReview();
      setStatus("Draft changed. Review it again when you’re ready.");
    }
    updateDraftCount();
  });
  updateDraftCount();

  if (window.location.hash && window.location.hash.startsWith("#content=")) {
    try {
      const encoded = window.location.hash.slice("#content=".length);
      const decoded = decodeURIComponent(encoded);
      if (decoded && !el.content.value) {
        el.content.value = decoded;
        updateDraftCount();
        history.replaceState(null, "", window.location.pathname + window.location.search);
      }
    } catch (e) {
      // Ignore malformed hash; user can paste manually.
    }
  }
}

// ---------- Manifest and skill loading ----------

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return await response.text();
}

async function loadAllSkillFiles() {
  if (skillContentCache && Date.now() - skillContentCache.timestamp < SKILL_CACHE_TTL_MS) {
    return skillContentCache;
  }
  const fromStorage = readSkillCacheFromStorage();
  if (fromStorage) {
    skillContentCache = fromStorage;
    return fromStorage;
  }

  const manifestText = await fetchText(MANIFEST_URL);
  const urls = extractAllSkillUrls(manifestText);

  const entries = await Promise.all(urls.map(async (url) => {
    const text = await fetchText(url);
    const relativePath = relativePathFromUrl(url);
    return [relativePath, text];
  }));

  const skillContent = Object.fromEntries(entries);
  const payload = { manifestText, skillContent, timestamp: Date.now() };
  skillContentCache = payload;
  writeSkillCacheToStorage(payload);
  return payload;
}

function extractAllSkillUrls(manifestText) {
  // Extract every skill-file URL in the manifest, regardless of section.
  // The web app uses the full methodology; the orchestrator decides how to apply it.
  const urlPattern =
    /https:\/\/raw\.githubusercontent\.com\/synthesisengineering\/synthesis-skills\/[^\s)]+\.md/g;
  const seen = new Set();
  const ordered = [];
  for (const url of manifestText.match(urlPattern) || []) {
    if (!seen.has(url)) {
      seen.add(url);
      ordered.push(url);
    }
  }
  return ordered;
}

function relativePathFromUrl(url) {
  // Convert https://raw.githubusercontent.com/.../main/<path> to <path>.
  const match = url.match(/\/main\/(.+)$/);
  return match ? match[1] : url;
}

function readSkillCacheFromStorage() {
  try {
    const raw = sessionStorage.getItem(SKILL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.timestamp > SKILL_CACHE_TTL_MS) {
      sessionStorage.removeItem(SKILL_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

function writeSkillCacheToStorage(payload) {
  try {
    sessionStorage.setItem(SKILL_CACHE_KEY, JSON.stringify(payload));
  } catch (e) {
    // sessionStorage may be at quota for very large payloads. Cache in memory is fine.
  }
}

// ---------- Analysis flow ----------

function setupAnalyze() {
  el.analyzeButton.addEventListener("click", () => runAnalysis("writing"));
  el.retryButton.addEventListener("click", () => runAnalysis("writing"));
  el.detailedButton.addEventListener("click", () => runAnalysis("detailed"));
  el.localButton.addEventListener("click", () => runAnalysis("wording"));
}

function abandonReview() {
  sourcedReading = null;
  $("private-review").replaceChildren();
  $("private-review").hidden = true;
  $("compare-reviewed").hidden = true;
  $("compare-reviewed").onclick = null;
  $("reading-record").hidden = true;
  $("reading-record").open = false;
  $("record-miss").value = "";
  activeRun?.abort();
  activeRun = null;
  el.analyzeButton.disabled = false;
  el.detailedButton.disabled = Boolean(articleIntake?.publisher);
  el.retryButton.hidden = true;
  el.resultSection.hidden = el.reportActions.hidden = el.progressList.hidden = true;
  el.result.replaceChildren();
  el.progressList.replaceChildren();
  el.summary.textContent = "";
  delete el.result.dataset.rawMarkdown;
  setStatus("");
}

function showWordingNotes(findings) {
  el.resultSection.hidden = false;
  el.resultHeading.textContent = "On-device wording check";
  const count = findings.length;
  const summary = count ? count + (count === 1 ? " passage to consider." : " passages to consider.")
    : "No matching wording patterns in this draft.";
  el.summary.textContent = "This check looks for common English phrases. " + summary;
  el.result.className = "writing-notes";
  showWritingNotes(el.result, el.content.value, findings, {
    textarea: el.content,
    onEdit: () => {
      updateDraftCount();
      setStatus("Edit saved to your draft.");
    },
  });
  setStatus("");
  el.resultHeading.focus();
}

function focusArticleReview() {
  const desk = el.result.querySelector(".editor-desk");
  desk.querySelector("h3").focus({preventScroll:true});
  desk.scrollIntoView({block:"start"});
}

function showFundingPause() {
  renderAllowance();
  scheduleAllowanceRead();
  setStatus("Sponsored reviews are paused. Your draft and any attached reporting are still in this tab.");
  $("allowance-summary").focus();
}

async function runAnalysis(kind, prior = null) {
  if (kind === "writing" && currentTier === "hosted" &&
      fundingPausedUntil > Date.now() && !isArticleLink(el.content.value)) {
    showFundingPause();
    return;
  }
  abandonReview();
  if (await articleIntake.handleLink()) return;
  const draft = el.content.value;
  if (!draft.trim()) {
    setStatus("Paste or write a draft to review.", true);
    el.content.focus();
    return;
  }
  if (kind === "wording") {
    showWordingNotes(checkWording(draft));
    return;
  }

  const publisher = articleIntake.publisher;
  if (publisher) {
    const restriction = kind === "detailed" ? "Use the installation reviewer for this publisher edition." : articleIntake.reviewRestriction();
    if (restriction) {
      setStatus(restriction,true);
      $("publisher-heading").focus();
      return;
    }
  }

  const tier = currentTier;
  if (kind === "detailed" && tier !== "byok") {
    el.settings.open = true;
    setStatus("Choose your own provider key for the detailed multi-pass report.", true);
    return;
  }
  const sourceText = kind === "writing" ? $("source-text").value.trim() : "";
  const sourceName = $("source-name").value.trim();
  if (sourceText && !sourceName) {
    setStatus("Give the record a name so the writer can trace the evidence.", true);
    $("source-name").focus();
    return;
  }
  const provider = window.SLOPCHECK_PROVIDERS[el.provider.value];
  const model = el.model.value;
  const apiKey = tier === "byok" ? el.apiKey.value.trim() : "";
  const mode = document.querySelector('input[name="mode"]:checked').value;
  if (tier === "byok" && !apiKey) {
    el.settings.open = true;
    setStatus("Enter your provider key or select Free hosted review.", true);
    el.apiKey.focus();
    return;
  }

  const audience = $("reader-assignment").value;
  const assignment = kind === "writing" && audience.trim() ? audience : "";
  const coverage = kind === "writing" ? articleIntake.coverage : undefined;
  const inputLength = articleSize({draft, source:sourceText ? {text:sourceText,name:sourceName} : null, assignment, coverage});
  if (tier === "hosted" && sponsor && inputLength > sponsor.maxCharacters) {
    const sizeHelp = publisher ? "Try a shorter reporting attachment or ask your installation operator about the article limit."
      : "Try a shorter source or use a provider key under Review options for a longer draft.";
    const notice = "The hosted review takes up to " + sponsor.maxCharacters.toLocaleString() + " characters across the draft, imported page material, audience note and source. " + sizeHelp + " If you submit an excerpt, the ratings apply only to that text.";
    setStatus(notice, true);
    el.content.focus();
    return;
  }

  const run = new AbortController();
  activeRun = run;
  el.analyzeButton.disabled = el.detailedButton.disabled = true;
  let deadline = kind === "writing" ? setTimeout(() => run.abort(), 90000) : null;
  let sentSponsoredReview = false;
  const analyze = async request => {
    run.signal.throwIfAborted();
    return provider.analyze({ ...request, model, apiKey, signal:run.signal });
  };

  try {
    if (kind === "writing") {
      setStatus("Reading your draft…");
      const input = {draft, genre:$("article-genre").value, source:sourceText ? {name:sourceName,text:sourceText} : null};
      if (articleIntake.isExcerpt) input.excerpt = true;
      if (coverage) input.coverage = coverage;
      if (assignment) input.assignment = assignment;
      let reviewer = tier === "byok" ? {provider:el.provider.value,model,settings:{}} : null;
      let privateCopy = null;
      const review = await readArticle(input, async request => {
        if (!publisher && tier === "byok") return analyze(request);
        const config = await refreshSponsor();
        run.signal.throwIfAborted();
        if (publisher && (articleIntake.publisher !== publisher || tier !== "hosted" || articleIntake.reviewRestriction())) {
          throw Object.assign(new Error("The installation cannot review this edition."),{code:"publisher_reviewer_denied"});
        }
        if (fundingPausedUntil > Date.now()) {
          const error = new Error("Sponsored reviews are paused.");
          error.code = "sponsor_funding_paused";
          error.fundingPausedUntil = new Date(fundingPausedUntil).toISOString();
          throw error;
        }
        if (config.allowance?.remaining === 0) {
          const error = new Error("Daily allowance used.");
          error.code = "daily_allowance_exhausted";
          throw error;
        }
        let token;
        try {
          token = await getTurnstileToken(run.signal, config.siteKey);
        } catch (error) {
          if (run.signal.aborted) throw error;
          const failure = new Error("The browser check stopped before your draft was sent.", {cause:error});
          failure.code = "browser_check";
          throw failure;
        }
        if (Number.isSafeInteger(config.timeoutMs) && config.timeoutMs > 0 && config.timeoutMs <= 3600000) {
          clearTimeout(deadline);
          deadline = setTimeout(() => run.abort(), config.timeoutMs + 5000);
        }
        sentSponsoredReview = true;
        const headers = {"Content-Type":"application/json","X-Turnstile-Token":token};
        if (publisher) headers["X-SlopCheck-Article-Source"] = publisher.receipt;
        const response = await fetch(reviewUrl,{method:"POST",signal:run.signal,headers,body:JSON.stringify(input)});
        if (!response.ok) {
          const failure = new Error("The sponsored review could not finish.");
          failure.status = response.status;
          const details = await response.json().catch(() => null);
          failure.code = details?.code;
          failure.fundingPausedUntil = details?.fundingPausedUntil;
          throw failure;
        }
        const answer = await response.json();
        reviewer = answer.reviewer || null;
        if (!publisher && config.installation === "self-hosted" && config.history?.enabled === true) {
          if (typeof answer.saveReceipt === "string" || (config.history.mode === "standalone" && input.source)) {
            privateCopy = {receipt:answer.saveReceipt, input, text:answer.text, settings:config.history};
          }
        }
        return answer.text;
      });
      if (activeRun !== run) return;
      el.resultSection.hidden = false;
      el.resultHeading.textContent = input.excerpt ? "Your excerpt review" : "Your article review";
      el.summary.textContent = review.takeaway;
      el.result.className = "writing-notes";
      if (review.sourceName && !publisher) {
        sourcedReading = review;
        $("reading-record").hidden = false;
        const scope = [review.factCheckIncomplete
          ? "The fact check is incomplete. Review outstanding claims against “" + review.sourceName + "”."
          : "Compared with “" + review.sourceName + "”. Other claims may still need reporting."];
        if (review.unmatchedEvidence) scope.push("Unmatched source citations: " + review.unmatchedEvidence + ".");
        if (review.omitted) scope.push("Omitted passage notes: " + review.omitted + ".");
        $("record-scope").textContent = scope.join(" ");
      }
      const sameReviewer = prior && reviewer && prior.reviewer &&
        prior.reviewer.provider === reviewer.provider && prior.reviewer.model === reviewer.model &&
        JSON.stringify(prior.reviewer.settings ?? {}) === JSON.stringify(reviewer.settings ?? {}) &&
        prior.input.genre === input.genre && prior.input.assignment === input.assignment &&
        prior.input.excerpt === input.excerpt && JSON.stringify(prior.input.source) === JSON.stringify(input.source) &&
        JSON.stringify(prior.input.coverage) === JSON.stringify(input.coverage);
      showArticle(el.result,review,el.content,(decision)=>{
        updateDraftCount();
        if (decision?.restored) {
          el.summary.textContent = review.takeaway;
          sourcedReading = review.sourceName && !publisher ? review : null;
          $("reading-record").hidden = !sourcedReading;
          $("compare-reviewed").textContent = "Compare a revision";
          setStatus("Original draft restored.");
          return;
        }
        if (decision?.fromPlan) {
          sourcedReading = null;
          $("reading-record").hidden = true;
        }
        el.summary.textContent = "Edit saved. The remaining notes refer to the reviewed draft.";
        $("compare-reviewed").textContent = "Compare the reviewed draft with a revision";
        setStatus("Edit saved to your draft.");
      }, {previous:sameReviewer ? prior.reading : null, reviewAgain:reading => runAnalysis("writing",{reading, reviewer, input})});
      if (!publisher) el.result.append(reporterFeedback(rubricVersion,sponsor));
      const compare = $("compare-reviewed");
      if (privateCopy) {
        // The history module is served only by an authenticated installation with storage enabled.
        try {
          const {offerPrivateSave} = await import("./saved-reviews.mjs");
          if (activeRun !== run) return;
          offerPrivateSave($("private-review"), {...privateCopy, facts:review.facts});
        } catch {
          if (activeRun !== run) return;
          $("private-review").hidden = false;
          $("private-review").textContent = "Saving is unavailable. You can still use this review.";
        }
      }
      compare.textContent = "Compare a revision";
      compare.hidden = Boolean(publisher);
      compare.onclick = publisher ? null : () => sendToComparison({...input,draftId:comparisonDraftId},review,reviewer)
        .catch(error=>setStatus(error.message,true));
      setStatus("");
      focusArticleReview();
    } else {
      setStatus("Loading the writing and fact-checking guides…");
      if (!document.getElementById("report-markdown-renderer")) {
        const script = document.createElement("script");
        script.id = "report-markdown-renderer";
        script.src = "https://cdn.jsdelivr.net/npm/marked/marked.min.js";
        document.head.append(script);
      }
      el.resultSection.hidden = el.progressList.hidden = false;
      el.resultHeading.textContent = "Detailed analysis";
      const skills = await loadAllSkillFiles();
      if (activeRun !== run) return;
      const orchestrator = new window.SLOPCHECK_ORCHESTRATOR_CLASS({
        provider: { ...provider, analyze }, model, apiKey, manifestSkillContent: skills.skillContent,
      });
      const report = await orchestrator.analyze({
        userContent: draft, mode,
        onProgress: event => { if (activeRun === run) handleProgress(event); },
      });
      if (activeRun !== run) return;
      renderResult(report);
      el.reportActions.hidden = false;
      setStatus("Analysis complete.");
      el.resultHeading.focus();
    }
  } catch (error) {
    if (activeRun !== run) return;
    if (kind === "writing") {
      if (publisher && articleIntake.refusePublisherReview(error.code)) return;
      let notice = "The service couldn’t complete the reading. Try again in a moment.";
      if (tier === "hosted" && error.code === "sponsor_funding_paused") {
        const reported = Date.parse(error.fundingPausedUntil);
        fundingPausedUntil = reported > Date.now() ? reported : Date.now() + 300000;
        showFundingPause();
        return;
      }
      if (tier === "hosted" && error.code === "daily_allowance_exhausted") {
        if (sponsor?.allowance?.limit > 0) sponsor.allowance.remaining = 0;
        renderAllowance();
        setStatus("Today’s hosted reviews have been used. Your draft is still in this tab.");
        $("allowance-summary").focus();
        return;
      }
      if (tier === "hosted" && error.status === 429) notice = "The hosted reviewer may be busy or at its provider limit. Try again later.";
      if (error.code === "browser_check") notice = "The browser check stopped before your draft was sent. Try again once the check can load.";
      if (tier === "hosted" && error.status === 403) notice = "The service couldn’t verify the browser check. Try again to start a fresh check.";
      if (tier === "hosted" && error.status === 413) notice = "This draft is longer than the free service can review. Choose a shorter excerpt.";
      if (error instanceof UnreadableReview) notice = "The reader couldn’t match its notes to your words. You can request a new reading.";
      if (run.signal.aborted || error.status === 504) notice = "The reading timed out. You can try again.";
      setStatus("");
      el.resultSection.hidden = false;
      el.resultHeading.textContent = "Your review couldn’t finish";
      el.summary.textContent = notice + " Your draft is still in this tab.";
      el.retryButton.hidden = false;
      el.resultHeading.focus();
    } else {
      setStatus(error.message || "The detailed report could not finish.", true);
      el.summary.textContent = "The detailed report could not finish. You can check wording on this device in Review options.";
    }
  } finally {
    clearTimeout(deadline);
    if (sentSponsoredReview) refreshSponsor().catch(() => {});
    if (activeRun === run) {
      activeRun = null;
      el.analyzeButton.disabled = false;
      el.detailedButton.disabled = Boolean(articleIntake.publisher);
    }
  }
}

// Each sponsored public review needs a fresh browser token.
let turnstileWidgetId = null;
let turnstileLoading;

function loadTurnstile() {
  if (window.turnstile?.render) return Promise.resolve();
  if (!turnstileLoading) {
    turnstileLoading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      const fail = () => {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        script.remove();
        turnstileLoading = null;
        reject(new Error("The free service could not start its browser check."));
      };
      const timer = setTimeout(fail, 15000);
      script.onload = () => {
        clearTimeout(timer);
        if (window.turnstile?.render) resolve();
        else fail();
      };
      script.onerror = fail;
      document.head.append(script);
    });
  }
  return turnstileLoading;
}

async function getTurnstileToken(signal, siteKey) {
  if (!siteKey) return ""; // Private installations and the local model use their own access boundary.
  const widgetContainer = document.getElementById("turnstile-widget");
  await loadTurnstile();
  signal.throwIfAborted();
  if (turnstileWidgetId !== null) window.turnstile.remove(turnstileWidgetId);
  return new Promise((resolve, reject) => {
    const finish = token => {
      clearTimeout(timer);
      signal.removeEventListener("abort", fail);
      if (token) resolve(token);
      else reject(new Error("The free service could not verify this browser."));
    };
    const fail = () => finish("");
    const timer = setTimeout(fail, 30000);
    signal.addEventListener("abort", fail, { once: true });
    try {
      turnstileWidgetId = window.turnstile.render(widgetContainer, {
        sitekey: siteKey,
        appearance: "interaction-only",
        execution: "execute",
        callback: finish,
        "error-callback": fail,
        "timeout-callback": fail,
      });
      window.turnstile.execute(turnstileWidgetId);
    } catch {
      fail();
    }
  });
}

function handleProgress(event) {
  if (!event) return;
  if (event.stage === "planning" || event.stage === "strategy") {
    setStatus(event.message);
    appendProgressItem(event.message);
    return;
  }
  if (event.stage === "pass") {
    setStatus(event.message);
    appendProgressItem(event.message);
    return;
  }
  if (event.stage === "pass-complete" && event.partial) {
    appendProgressItem(`✓ ${event.message}`);
    return;
  }
  if (event.stage === "complete") {
    setStatus(event.message);
    appendProgressItem(`✓ ${event.message}`);
    return;
  }
}

function appendProgressItem(message) {
  if (!el.progressList) return;
  const item = document.createElement("li");
  item.textContent = message;
  el.progressList.appendChild(item);
}

function renderResult(markdownText) {
  el.result.className = "result-content";
  if (window.marked && typeof el.result.setHTML === "function") {
    // setHTML sanitizes the provider's Markdown output before inserting it.
    el.result.setHTML(window.marked.parse(markdownText, { breaks: true, gfm: true }));
  } else {
    const pre = document.createElement("pre");
    pre.textContent = markdownText;
    el.result.replaceChildren(pre);
  }
  el.result.dataset.rawMarkdown = markdownText;
}

function setStatus(text, isError = false) {
  el.status.textContent = text || "";
  if (isError) {
    el.status.classList.add("error");
  } else {
    el.status.classList.remove("error");
  }
}

// ---------- Result actions ----------

function setupResultActions() {
  $("record-miss").addEventListener("input", () => {
    if (sourcedReading) sourcedReading.reportedMiss = $("record-miss").value;
  });
  $("download-record").addEventListener("click", () => {
    if (sourcedReading) downloadReport(JSON.stringify(editorialRecord(sourcedReading), null, 2), "application/json", "json");
  });
  el.copyResult.addEventListener("click", () => {
    const md = el.result.dataset.rawMarkdown || "";
    if (!md) return;
    navigator.clipboard.writeText(md).then(
      () => setStatus("Copied to clipboard."),
      () => setStatus("Copy failed.", true)
    );
  });

  el.downloadResult.addEventListener("click", () => {
    const md = el.result.dataset.rawMarkdown || "";
    if (md) downloadReport(md, "text/markdown", "md");
  });
}

function downloadReport(text, type, extension) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  a.href = url;
  a.download = `slopcheck-${timestamp}.${extension}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Boot ----------

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
