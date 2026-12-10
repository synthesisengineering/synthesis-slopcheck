import {linksInText,reportingUrl} from "./reporting-sources.mjs";

// Keep the destination attached to the same visible words as the reporter types.
// An edit inside the linked words drops that candidate. An attached record is
// independent evidence and remains in the reporter's source fields.
function editRange(before,after,selection) {
  if (selection) {
    const [start,end] = selection;
    if (after.length >= start + before.length - end &&
        after.startsWith(before.slice(0,start)) && after.endsWith(before.slice(end))) return [start,end];
  }
  let start = 0, end = before.length, tail = after.length;
  while (start < end && start < tail && before[start] === after[start]) start++;
  while (end > start && tail > start && before[end-1] === after[tail-1]) { end--; tail--; }
  return [start,end];
}

function locate(links,text,offset) {
  const ranges = [];
  let cursor = 0;
  for (const link of links) {
    const url = reportingUrl(link?.url), label = link?.label;
    if (!url || typeof label !== "string" || !label.trim()) continue;
    let start = text.indexOf(label,cursor), length = label.length;
    if (start < 0 && /\s/u.test(label)) {
      const parts = label.trim().split(/\s+/u).map(word => word.replace(/[-/\\^$*+?.()|[\]{}]/g,"\\$&"));
      const pattern = new RegExp(parts.join("\\s+"),"gu");
      pattern.lastIndex = cursor;
      const match = pattern.exec(text);
      if (match) { start = match.index; length = match[0].length; }
    }
    if (start < 0) continue;
    cursor = start + length;
    ranges.push({label,url,start:offset+start,end:offset+cursor});
  }
  return ranges;
}

export function setupDraftLinks({draft,reporting,fetchPreview,pasteBase}) {
  const panel = document.getElementById("draft-links");
  const list = document.getElementById("draft-link-list");
  const items = new Map();
  let previous = draft.value, selection, pasted, ranges = [];

  function itemFor(link) {
    const row = document.createElement("li");
    const anchor = document.createElement("a");
    anchor.href = link.url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    const action = document.createElement("button");
    const manual = document.createElement("button");
    const note = document.createElement("span");
    for (const button of [action,manual]) {
      button.type = "button";
      button.className = "link-button";
    }
    note.className = "form-help";
    note.setAttribute("role","status");
    manual.textContent = "Paste a source passage";
    manual.hidden = true;
    row.append(anchor,action,manual,note);
    list.append(row);
    const entry = {row,anchor,action,manual,note,request:null};
    function attach(name,text,partial=false) {
      reporting.attach({name,text,url:link.url,partial});
      manual.hidden = true;
    }
    manual.addEventListener("click",() => {
      try {
        attach(entry.label,"");
        note.textContent = "Paste the passage you have permission to share in the reporting field.";
      } catch (error) { note.textContent = error.message; }
    });
    action.addEventListener("click",async () => {
      if (reporting.hasSource(link.url)) { attach(entry.label,""); return; }
      const request = new AbortController();
      entry.request = request;
      action.disabled = true;
      manual.hidden = true;
      note.textContent = "Reading the linked page…";
      try {
        const result = await fetchPreview(link.url,request.signal);
        if (request.signal.aborted) return;
        if (result && Object.hasOwn(result,"publisher")) throw Object.assign(new Error(),{code:"publisher_access"});
        if (typeof result?.text !== "string" || !result.text.trim()) throw new Error();
        const title = typeof result.title === "string" ? result.title.trim() : "";
        attach(title || entry.label,result.text,Boolean(result.excerpt || result.warning));
        note.textContent = result.excerpt || result.warning
          ? "Part of the source was available. Check the attached passage before reviewing."
          : "Source attached. You can edit the passage before reviewing.";
      } catch (error) {
        if (request.signal.aborted) return;
        if (error instanceof RangeError) { note.textContent = error.message; return; }
        const restricted = error.code === "publisher_access" || error.code === "publisher_unavailable";
        manual.hidden = restricted;
        note.textContent = restricted
          ? "This installation manages access to that edition. Ask your operator how to use it as reporting."
          : "The page could not be attached. Open the source and paste a passage you have permission to share.";
      } finally {
        if (!request.signal.aborted) {
          entry.request = null;
          action.disabled = false;
        }
      }
    });
    return entry;
  }

  function render() {
    const present = new Map(ranges.map(link => [link.url,link]));
    for (const [url,item] of items) {
      if (present.has(url)) continue;
      item.request?.abort();
      item.row.remove();
      items.delete(url);
    }
    for (const [url,link] of present) {
      if (!items.has(url)) items.set(url,itemFor(link));
      const item = items.get(url);
      item.label = link.label;
      item.anchor.textContent = link.label + " (" + new URL(url).hostname + ")";
      item.action.textContent = reporting.hasSource(url) ? "Show reporting passage" : "Add as reporting";
    }
    panel.hidden = items.size === 0;
  }
  draft.addEventListener("paste",event => {
    pasted = undefined;
    const html = event.clipboardData?.getData("text/html");
    if (!html) return;
    const template = document.createElement("template");
    template.innerHTML = html;
    const base = reportingUrl(template.content.querySelector("base[href]")?.getAttribute("href")) || pasteBase();
    const paste = {links:linksInText(template.content,base),
      text:event.clipboardData.getData("text/plain").replace(/\r\n?/gu,"\n"),
      selection:[draft.selectionStart,draft.selectionEnd]};
    pasted = paste;
    // Some browsers supply ordinary text input for a paste. Limit that fallback
    // to the same edit so a canceled paste can't attach a link to later typing.
    setTimeout(() => { if (pasted === paste) pasted = undefined; },0);
  });
  draft.addEventListener("beforeinput",() => { selection = [draft.selectionStart,draft.selectionEnd]; });
  draft.addEventListener("input",event => {
    const next = draft.value;
    const [start,end] = editRange(previous,next,selection ?? pasted?.selection);
    const delta = next.length - previous.length;
    ranges = ranges.flatMap(link => {
      if (link.end <= start) return [link];
      if (link.start >= end) return [{...link,start:link.start+delta,end:link.end+delta}];
      return [];
    });
    const inserted = next.slice(start,end+delta);
    if (pasted && (event.inputType === "insertFromPaste" || inserted === pasted.text)) {
      ranges.push(...locate(pasted.links,inserted,start));
    }
    selection = pasted = undefined;
    previous = next;
    render();
  });
  reporting.container.addEventListener("reporting-change",render);
  return {replace(links) {
    ranges = locate(links,draft.value,0);
    previous = draft.value;
    render();
  }};
}
