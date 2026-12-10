// Names identify the reporter's records. A paragraph number is local to one record.
export const maxReportingRecords = 32;

// Destinations are provenance. Only the attached passage can support a claim.
export function reportingUrl(value, base) {
  if (typeof value !== "string" || !value.trim() || value.length > 4096 || value.trim().startsWith("#")) return null;
  if (!base && !/^https?:\/\//i.test(value.trim())) return null;
  try {
    const url = new URL(value,base);
    if (!["https:","http:"].includes(url.protocol) || url.username || url.password || url.href.length > 4096) return null;
    return url.href;
  } catch { return null; }
}

export function reportingLink(value, words, base) {
  const url = reportingUrl(value,base);
  const label = typeof words === "string" ? words.trim().replace(/\s+/gu," ") : "";
  return url && label ? {url,label} : null;
}

export function linksInText(root,base) {
  const links = [];
  for (const anchor of root.querySelectorAll("a[href]")) {
    if (anchor.closest("[hidden],[inert],[aria-hidden=true],template")) continue;
    const link = reportingLink(anchor.getAttribute("href"),anchor.textContent,base);
    if (link) links.push(link);
  }
  return links;
}

export function reportingRecords(input) {
  return input?.sources ?? (input?.source ? [input.source] : []);
}

export function reportingInput(records) {
  if (records.length > 1) return {sources:records};
  return {source:records[0] ?? null};
}

export function checkedReporting(input) {
  if (input.source != null && (typeof input.source !== "object" || Array.isArray(input.source))) {
    throw new TypeError("Supply a source with a name and text.");
  }
  if ((input.sources != null && input.source != null) ||
      (input.sources !== undefined && (!Array.isArray(input.sources) ||
       !input.sources.length || input.sources.length > maxReportingRecords))) {
    throw new TypeError("Supply individual named reporting records or one source.");
  }
  const names = new Set();
  const normalized = value => value.trim().replace(/\s+/gu," ");
  const draft = normalized(input.draft);
  return reportingRecords(input).map(record => {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        Object.keys(record).some(key => !["name","text","url"].includes(key)) ||
        typeof record.name !== "string" || !record.name.trim() || record.name.length > 180 ||
        typeof record.text !== "string" || !record.text.trim()) {
      throw new TypeError("Name the reporting record and paste its text.");
    }
    const name = record.name.trim();
    const key = normalized(name).toLowerCase();
    if (names.has(key)) throw new TypeError("Give each reporting record a distinct name so its citations can be traced.");
    if (normalized(record.text) === draft) throw new TypeError("Use an independent reporting record.");
    if (/^https?:\/\/\S+$/i.test(record.text.trim())) throw new TypeError("Paste words from the source to compare with your draft.");
    const url = reportingUrl(record.url);
    if (record.url !== undefined && !url) throw new TypeError("Use a full web address for the reporting record.");
    names.add(key);
    return {name,text:record.text,...(url ? {url} : {})};
  });
}
