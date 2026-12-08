import { factLabels, passageToKeep, reportingPriority, writerQuestionPanel } from "./article-view.mjs";
import { reportingRecords } from "./reporting-sources.mjs";

const endpoint = new URL("api/saved-reviews", import.meta.url);
const pageUrl = new URL("saved-view.html", import.meta.url);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(text, href) {
  const anchor = element("a", text);
  anchor.href = href;
  return anchor;
}

function button(text, type = "button") {
  const control = element("button", text, "note-button");
  control.type = type;
  return control;
}

function labeled(label, control) {
  const wrapper = element("label", label);
  wrapper.append(control);
  return wrapper;
}

function status() {
  const region = element("p");
  region.setAttribute("role", "status");
  return region;
}

function findingUrl(id, axis) {
  const url = new URL(pageUrl);
  url.searchParams.set("review", id);
  if (axis) url.searchParams.set("axis", axis);
  return url;
}

async function request(tail = "", method = "GET", body) {
  const address = new URL(endpoint);
  const [path, query = ""] = tail.split("?");
  address.pathname += path;
  address.search = query;
  const headers = {Accept:"application/json"};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(address, {method, headers, credentials:"same-origin", cache:"no-store", redirect:"error",
    body: body === undefined ? undefined : JSON.stringify(body)});
  if (!response.ok) {
    const error = new Error("Request for a saved review failed.");
    error.status = response.status;
    const body = await response.json().catch(() => null);
    error.mode = body?.mode;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

function errorMessage(error, task) {
  if (error.status === 401) return "Sign in to this installation again to use saved reviews.";
  if (task === "standalone-save" && [403,409,410,422].includes(error.status)) {
    return "This reading could not be saved. The receipt covers the original draft and expires 30 minutes after the review.";
  }
  if (task === "save" && [403,409,410,422].includes(error.status)) {
    return "The installation couldn’t confirm this story and its reviewed revision. Check the newsroom link and review the current draft again.";
  }
  if (task === "grant" && [400,403,404,422].includes(error.status)) {
    return "This colleague could not be given access. Check their work address and their permission to read the original story.";
  }
  if ([403,404,410].includes(error.status)) {
    if (error.mode === "standalone") return "Only the account that saved a private draft can reopen it. This review may also have expired or been deleted.";
    return "You can’t open this saved review. It may have expired, been removed, or be outside your current story access.";
  }
  return "The installation couldn’t complete that request. Try again when the service is available.";
}

function cmsReference() {
  const params = new URL(location.href).searchParams;
  const keys = {source:"storySource", parent:"storyParent", id:"storyId", version:"storyVersion"};
  const story = {};
  for (const [key, parameter] of Object.entries(keys)) {
    const values = params.getAll(parameter);
    if (values.length !== 1 || !values[0].trim()) return null;
    story[key] = values[0];
  }
  return story;
}

function reportingChoice(form, copy) {
  const records = reportingRecords(copy.input);
  if (!records.length) return () => ({mode:"none"});
  const choices = element("fieldset");
  choices.className = "saved-reporting";
  choices.append(element("legend", "Reporting to save"),
    element("p", "Your draft and editorial notes may repeat details from the reporting. These choices control the attachment and its quoted excerpts."));
  const excerpts = element("div");
  const notice = status();
  const entries = [];
  const modeFields = new Map();
  function option(type, labelText, parent) {
    const control = element("input");
    control.type = type;
    const label = element("label");
    label.append(control, document.createTextNode(labelText));
    parent.append(label);
    return control;
  }
  function addMode(id, name) {
    const radio = option("radio", name, choices);
    radio.name = "reporting-storage";
    radio.value = id;
    modeFields.set(id, radio);
  }
  addMode("none", "Save no reporting attachment");
  modeFields.get("none").checked = true;
  const seen = new Set();
  for (const evidence of [...copy.facts.map(note => note.evidence),copy.answerEvidence]) {
    if (!evidence?.quote) continue;
    const key = JSON.stringify([evidence.name,evidence.paragraph,evidence.quote]);
    if (seen.has(key)) continue;
    seen.add(key);
    const box = option("checkbox", (records.length > 1 ? evidence.name + " · " : "") + "Paragraph " + evidence.paragraph + " · “" + evidence.quote + "”", excerpts);
    entries.push({box, passage:{...(records.length > 1 ? {name:evidence.name} : {}),paragraph:evidence.paragraph,quote:evidence.quote}});
  }
  if (entries.length) {
    addMode("excerpts", "Choose quoted excerpts");
    choices.append(excerpts);
  }
  if (copy.settings.allowFullSource === true) addMode("full", "Save the full reporting attachment");
  choices.append(notice);
  form.append(choices);
  function selection() {
    if (modeFields.get("full")?.checked) return {mode:"full"};
    if (modeFields.get("excerpts")?.checked) return {mode:"excerpts",excerpts:entries.filter(entry=>entry.box.checked).map(entry=>entry.passage)};
    return {mode:"none"};
  }
  function update() {
    const choice = selection();
    excerpts.hidden = choice.mode !== "excerpts";
    notice.textContent = choice.mode === "full" ? "The entire reporting attachment will be saved." :
      choice.mode === "excerpts" ? choice.excerpts.length + (choice.excerpts.length === 1 ? " excerpt selected." : " excerpts selected.") :
      "No attachment or source quotations will be saved with the fact check.";
  }
  choices.addEventListener("change", update);
  update();
  return selection;
}

export function offerPrivateSave(container, copy) {
  if (!document.querySelector('link[data-saved-review-style]')) {
    const style = element("link");
    style.rel = "stylesheet";
    style.href = new URL("saved-review.css", import.meta.url);
    style.dataset.savedReviewStyle = "";
    document.head.append(style);
  }
  const standalone = copy.settings.mode === "standalone";
  container.hidden = false;
  if (standalone && reportingRecords(copy.input).length) {
    container.replaceChildren(element("p","This reading used a reporting attachment. You can read it here or copy a finding. This installation saves only drafts reviewed without an attachment."));
    return;
  }
  const open = button("Save a private review");
  container.replaceChildren(open);
  open.addEventListener("click", () => {
    const form = element("form");
    const notice = status();
    const story = standalone ? null : cmsReference();
    const address = element("input");
    const retention = copy.settings.retentionDays + (copy.settings.retentionDays === 1 ? " day" : " days");
    if (standalone) {
      form.append(element("p","Save this draft and its editorial reading for " + retention + ". You can save it before it has a newsroom story link. Only your signed-in account can open the review or its findings."));
    } else {
      form.append(element("p", "Save your article and this reading for " + retention + ". Only you can open the saved review. You can share an individual finding."));
    }
    if (!standalone && story) {
      form.append(element("p", "Your newsroom supplied the story link. This installation will check that the reviewed text matches that revision."));
    } else if (!standalone) {
      address.type = "url";
      address.required = true;
      address.placeholder = "https://";
      address.autocomplete = "off";
      form.append(labeled("Newsroom story link", address),
        element("p", "Use the address for this revision in your publishing system. The installation checks that it matches the reviewed article."));
    }
    const sourceChoice = reportingChoice(form, copy);
    const save = button("Save this reviewed revision", "submit");
    const cancel = button("Cancel");
    cancel.addEventListener("click", () => { offerPrivateSave(container, copy); container.querySelector("button").focus(); });
    form.append(save, cancel, notice);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled) return;
      const sourceRetention = sourceChoice();
      if (sourceRetention.mode === "excerpts" && !sourceRetention.excerpts.length) {
        notice.textContent = "Choose a source excerpt to save or select ‘Save no reporting attachment’.";
        form.querySelector('input[type="checkbox"]')?.focus();
        return;
      }
      save.disabled = true;
      notice.textContent = "Saving the reviewed revision…";
      try {
        const body = {receipt:copy.receipt, input:copy.input, text:copy.text};
        if (!standalone) Object.assign(body,{story:story || {url:address.value.trim()},sourceRetention});
        const record = await request("", "POST", body);
        const saved = link("Open saved review", findingUrl(record.id));
        container.replaceChildren(element("p", "Private review saved."), saved);
        saved.focus();
      } catch (error) { notice.textContent = errorMessage(error, standalone ? "standalone-save" : "save"); }
      finally { save.disabled = false; }
    });
    container.replaceChildren(form);
    (standalone || story ? save : address).focus();
  });
}

function date(value) {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? "" : new Intl.DateTimeFormat(undefined,
    {dateStyle:"medium", timeStyle:"short"}).format(time);
}

function passage(finding) {
  const article = element("article", undefined, "saved-passage");
  article.append(element("h2", finding.label));
  const score = [finding.rating, finding.points == null ? "" : finding.points + "/100"].filter(Boolean).join(" · ");
  article.append(element("p", score + " · Paragraph " + finding.paragraph, "saved-score"),
    element("blockquote", finding.quote), element("p", finding.reason));
  if (finding.nextStep) article.append(element("p", finding.nextStep));
  return article;
}

function savedDecisions(review) {
  const section = element("section");
  section.setAttribute("aria-label", "Editing and reporting decisions");
  const plan = review.editing?.suggestions || [];
  const suggestions = plan.filter(note => note.kind !== "keep");
  if (suggestions.length) {
    section.append(element("h2", "Edits from this reading"));
    for (const [i, note] of suggestions.entries()) {
      const item = element(i ? "details" : "div");
      if (i) item.append(element("summary", note.direction));
      else item.append(element("h3", note.direction));
      item.append(element("blockquote", note.quote), element("p", note.reason));
      if (note.replacement) item.append(element("p", "Suggested wording: " + note.replacement));
      if (note.kind === "move") item.append(element("p", "Move paragraph " + note.paragraph + " before paragraph " + note.beforeParagraph + "."));
      section.append(item);
    }
  }
  const keep = passageToKeep(review.profile, plan, review.factCheck.claims, suggestions);
  if (keep) section.append(element("h2", "Worth keeping"), element("blockquote", keep.quote),
    element("p", keep.reason || keep.direction));
  const facts = review.factCheck;
  section.append(element("h2","Fact check"));
  if (facts.status === "no-source") section.append(element("p", "This reading had no separate reporting record."));
  else if (facts.sourceRetention === "none") section.append(element("p", "You checked this draft against a reporting record. You saved the editorial findings without the attachment or its cited passages."));
  else if (facts.sourceRetention === "excerpts") section.append(element("p", "You saved selected quotations from " + facts.sourceName + ". To check the rest, reopen your original reporting record."));
  else if (facts.sourceName) section.append(element("p", "Reporting record: " + facts.sourceName));
  if (facts.incomplete) section.append(element("p", "The fact check stopped early. Other claims in this revision may still need reporting."));
  if (!facts.claims.length) section.append(element("p", "This reading recorded no passage-level fact checks."));
  const claims = [...facts.claims].sort((a,b) => reportingPriority(a) - reportingPriority(b));
  for (const [i, claim] of claims.entries()) {
    const note = element(i ? "details" : "div");
    const label = claim.kind === "source-match" && claim.proposal?.kind === "contradicted" ? "Possible conflict with the record" :
      factLabels[claim.kind] || "Check this passage";
    note.append(element(i ? "summary" : "h3", label + " · Paragraph " + claim.paragraph),
      element("blockquote",claim.quote), element("p",claim.reason));
    if (claim.evidence) note.append(element("p", "From " + claim.evidence.name + ", paragraph " + claim.evidence.paragraph),
      element("blockquote", claim.evidence.quote));
    else if (claim.sourceQuoteOmitted) note.append(element("p", "The supporting quotation was left out of this saved copy."));
    section.append(note);
  }
  return section;
}

async function copyFinding(notice, address) {
  try {
    await navigator.clipboard.writeText(address.href);
    notice.textContent = "Finding link copied. The recipient must sign in and have access to this story.";
  } catch {
    const input = element("input");
    input.value = address.href;
    input.readOnly = true;
    notice.replaceChildren(labeled("Select and copy this finding link", input));
    input.focus(); input.select();
  }
}

function accessPanel(record) {
  const section = element("section", undefined, "saved-access");
  section.append(element("h2", "Share one finding"),
    element("p", "Your colleague will see the selected rating, quoted passage and advice. They must sign in with a work account that already has access to this story."));
  const form = element("form");
  const axis = element("select");
  for (const row of record.review.profile) {
    const option = element("option", row.label); option.value = row.id; axis.append(option);
  }
  const email = element("input");
  email.type = "email"; email.autocomplete = "off"; email.required = true;
  const share = button("Give access to this finding", "submit");
  const notice = status();
  form.append(labeled("Choose a finding", axis), labeled("Colleague’s work email", email), share);
  const list = element("ul", undefined, "saved-list");
  const grants = [...record.grants];
  function draw() {
    list.replaceChildren();
    for (const grant of grants) {
      const name = record.review.profile.find(row => row.id === grant.axis)?.label || grant.axis;
      const item = element("li");
      const actions = element("div");
      const copy = button("Copy finding link");
      const revoke = button("Revoke access");
      revoke.setAttribute("aria-label","Revoke access for " + grant.email + " to " + name);
      copy.addEventListener("click", () => copyFinding(notice, findingUrl(record.id, grant.axis)));
      revoke.addEventListener("click", async () => {
        revoke.disabled = true;
        try {
          await request("/" + encodeURIComponent(record.id) + "/grants/" + encodeURIComponent(grant.id), "DELETE");
          const index = grants.findIndex(entry => entry.id === grant.id);
          if (index >= 0) grants.splice(index, 1);
          draw();
          notice.textContent = "Access revoked for " + grant.email + ".";
          share.focus();
        } catch (error) { notice.textContent = errorMessage(error, "revoke"); }
        finally { revoke.disabled = false; }
      });
      actions.append(copy, revoke);
      item.append(element("span", name + " · " + grant.email), actions); list.append(item);
    }
  }
  draw();
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (share.disabled) return;
    share.disabled = true;
    try {
      const grant = await request("/" + encodeURIComponent(record.id) + "/grants", "POST",
        {email:email.value.trim(),axis:axis.value});
      if (!grants.some(entry => entry.id === grant.id)) grants.push(grant);
      draw(); email.value = "";
      notice.textContent = "Access is ready. Copy the finding link and give it to your colleague.";
    } catch (error) { notice.textContent = errorMessage(error, "grant"); }
    finally { share.disabled = false; }
  });
  section.append(form, list, notice);
  return section;
}

function exportPrivateDraft(id) {
  const section = element("div");
  const download = button("Download review as JSON");
  const notice = status();
  download.addEventListener("click", async () => {
    download.disabled = true;
    try {
      const saved = await request("/"+encodeURIComponent(id)+"/export");
      const file = URL.createObjectURL(new Blob([JSON.stringify(saved,null,2)],{type:"application/json"}));
      const anchor = link("Download",file);
      anchor.download = "slopcheck-private-review.json";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(file), 10000);
      notice.textContent = "The download contains your draft and its review.";
    } catch (error) { notice.textContent = errorMessage(error,"export"); }
    finally { download.disabled = false; }
  });
  section.append(download,notice);
  return section;
}

function ownerView(record) {
  const fragment = document.createDocumentFragment();
  const standalone = record.mode === "standalone";
  const section = element("section");
  section.setAttribute("aria-label","Saved findings");
  section.append(element("h2","Your five findings"),element("p","Open a rating to read the original passage and the editor’s reasoning."));
  if (record.review.editing?.mean != null) {
    section.append(element("p","Average of the five ratings · " + record.review.editing.mean + "/100", "saved-score"));
  }
  const items = element("ul", undefined, "saved-findings");
  for (const row of record.review.profile) {
    const item = element("li");
    item.append(link(row.label + " · " + row.rating + (row.points == null ? "" : " ("+row.points+"/100)"),
      findingUrl(record.id, row.id)));
    items.append(item);
  }
  section.append(items);
  if (record.review.writerAnswer) section.append(writerQuestionPanel(record.review.writerAnswer));
  const original = element("details");
  original.append(element("summary", "Read the reviewed article"), element("p", record.input.draft, "saved-draft"));
  for (const source of reportingRecords(record.input)) {
    original.append(element("h3",source.name),element("p",source.text,"saved-draft"));
  }
  const remove = element("div");
  const deleteButton = button("Delete saved review");
  const deleteNotice = status();
  deleteButton.addEventListener("click", () => {
    const confirm = button("Permanently delete this review");
    const cancel = button("Keep review");
    remove.replaceChildren(element("p",standalone ? "This removes the stored draft and its reading from your saved reviews."
      : "Deleting this saved revision also closes every shared finding link for it."),confirm,cancel,deleteNotice);
    cancel.focus();
    cancel.addEventListener("click", () => { remove.replaceChildren(deleteButton); deleteButton.focus(); });
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      try {
        await request("/"+encodeURIComponent(record.id), "DELETE");
        location.replace(pageUrl);
      } catch (error) { deleteNotice.textContent = errorMessage(error,"delete"); confirm.disabled=false; }
    });
  });
  remove.append(deleteButton);
  if (standalone) {
    fragment.append(element("p","Only your signed-in account can open this saved draft and its findings."),
      section, savedDecisions(record.review), original, exportPrivateDraft(record.id), remove);
  } else {
    const sharing = accessPanel(record);
    sharing.id = "share-a-finding";
    fragment.append(link("Share one finding", "#share-a-finding"), section, savedDecisions(record.review), original, sharing, remove);
  }
  return fragment;
}

async function listReviews(container, message, active) {
  const list = element("ul", undefined, "saved-list");
  const more = button("Show more saved reviews");
  const notice = status();
  let cursor = null;
  async function load() {
    more.disabled = true;
    const data = await request(cursor ? "?"+new URLSearchParams({cursor}) : "");
    if (!active()) return;
    for (const item of data.items) {
      const li = element("li");
      li.append(link(item.preview || "Review saved " + date(item.savedAt), findingUrl(item.id)));
      li.append(element("small", "Saved " + date(item.savedAt) + " · Available until " + date(item.expiresAt), "saved-date"));
      list.append(li);
    }
    cursor = data.nextCursor;
    more.hidden = !cursor;
    more.disabled = false;
    message.textContent = list.childElementCount ? "Choose a revision to see its findings." :
      (cursor ? "There are more revisions to check." : "You have no saved reviews available. You can save a revision after reviewing a draft in this installation.");
    if (data.mode === "standalone") {
      message.textContent += " This list holds only your drafts reviewed without a reporting attachment.";
    }
  }
  more.addEventListener("click", () => load().catch(error => { more.disabled = false; notice.textContent = errorMessage(error); }));
  await load();
  if (active()) container.append(list, more, notice);
}

const main = document.getElementById("saved-main");
if (main) {
  const heading = main.querySelector("h1");
  const body = document.getElementById("saved-content");
  const message = document.getElementById("saved-status");
  let generation = 0;
  function clear() {
    generation++;
    body.replaceChildren();
    heading.textContent = "Saved reviews";
    message.textContent = "Checking access…";
  }
  async function openPage() {
    clear();
    const current = generation;
    const active = () => generation === current;
    const params = new URL(location.href).searchParams;
    const id = params.get("review");
    const axis = params.get("axis");
    try {
      if (!id) { await listReviews(body, message, active); return; }
      const tail = "/"+encodeURIComponent(id)+(axis ? "?"+new URLSearchParams({axis}) : "");
      const record = await request(tail);
      if (!active()) return;
      heading.textContent = axis ? "Saved finding" : "Saved review";
      message.textContent = "Saved " + date(record.savedAt) + " · Available until " + date(record.expiresAt);
      if (axis && record.finding) body.append(passage(record.finding));
      else if (record.role === "owner") body.append(ownerView(record));
      else throw new Error("Unavailable reading");
      body.append(link("My saved reviews",pageUrl));
    } catch (error) {
      if (!active()) return;
      body.replaceChildren(link("Return to the editor",new URL("index.html",pageUrl)));
      message.textContent = errorMessage(error);
    }
  }
  window.addEventListener("pagehide", clear);
  window.addEventListener("pageshow", event => { if (event.persisted) openPage(); });
  openPage();
}
