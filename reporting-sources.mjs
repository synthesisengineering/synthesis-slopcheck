// Names identify the reporter's records. A paragraph number is local to one record.
export const maxReportingRecords = 32;

export function reportingRecords(input) {
  return input?.sources ?? (input?.source ? [input.source] : []);
}

export function reportingInput(records) {
  if (records.length > 1) return {sources:records};
  return {source:records[0] ?? null};
}

export function checkedReporting(input) {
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
        Object.keys(record).some(key => key !== "name" && key !== "text") ||
        typeof record.name !== "string" || !record.name.trim() || record.name.length > 180 ||
        typeof record.text !== "string" || !record.text.trim()) {
      throw new TypeError("Name the reporting record and paste its text.");
    }
    const name = record.name.trim();
    const key = normalized(name).toLowerCase();
    if (names.has(key)) throw new TypeError("Give each reporting record a distinct name so its citations can be traced.");
    if (normalized(record.text) === draft) throw new TypeError("Use an independent reporting record.");
    names.add(key);
    return {name,text:record.text};
  });
}
