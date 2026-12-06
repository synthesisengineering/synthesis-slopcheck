import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readDraft, readWithRecord, editorialRecord, versionOfOriginal } from "../writer-review.mjs";

// A desk can call this when its originals become eligible, even if no rewrite exists.
export async function reviewOriginals(manifest, analyze, decisions = []) {
  if (!Array.isArray(manifest?.drafts)) throw new Error("Supply a drafts array.");
  const ids = new Set();
  for (const item of manifest.drafts) {
    if (typeof item?.id !== "string" || !item.id.trim() || ids.has(item.id)) throw new Error("Originals need unique, nonempty IDs.");
    if (typeof item.eligible !== "boolean") throw new Error("Set eligibility explicitly for " + item.id + ".");
    ids.add(item.id);
  }
  const byVersion = new Map();
  for (const record of decisions) {
    if (record?.format !== "slopcheck-editorial-record-1" || !/^[\da-f]{64}$/.test(record.version) || !Array.isArray(record.findings))
      throw new Error("A decision file is not a Synthesis Story Review editorial record.");
    if (byVersion.has(record.version)) throw new Error("Choose one editorial record per original version.");
    byVersion.set(record.version, record);
  }
  const results = [];
  for (const item of manifest.drafts) {
    const row = { id: item.id, status: "ineligible" };
    results.push(row);
    if (!item.eligible) continue;
    try {
      if (typeof item.text !== "string" || !item.text.trim()) throw new Error("Eligible original has no text.");
      const record = Object.hasOwn(item, "record") ? item.record : manifest.record;
      row.version = await versionOfOriginal(item.text, record);
      const decision = byVersion.get(row.version);
      if (decision) row.editorialDecision = decision;
      if (record) {
        const reading = await readWithRecord(item.text, record, analyze);
        row.reading = editorialRecord(reading);
        row.sourceCheck = reading.sourceName;
      } else {
        row.reading = await readDraft(item.text, analyze);
        row.sourceCheck = "No record supplied";
      }
      row.status = "reviewed";
    } catch (error) {
      row.status = "failed";
      row.error = error.message;
    }
  }
  return results;
}

async function localReader({ systemPrompt, userPrompt, maxTokens }) {
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(120000),
    body: JSON.stringify({ model: "gemma4:12b", stream: false, think: false, format: "json",
      options: { temperature: 0, seed: 7, num_predict: maxTokens },
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }] }),
  });
  if (!response.ok) throw new Error("Local writing assistant returned HTTP " + response.status + ".");
  return (await response.json()).message.content;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [manifestFile, ...decisionFiles] = process.argv.slice(2);
    if (!manifestFile) throw new Error("Supply a local manifest path, followed by any exported editorial records.");
    const json = async path => JSON.parse(await readFile(path, "utf8"));
    const results = await reviewOriginals(await json(manifestFile), localReader, await Promise.all(decisionFiles.map(json)));
    console.log(JSON.stringify({ model: "gemma4:12b", results }, null, 2));
    if (results.some(r => r.status === "failed")) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
