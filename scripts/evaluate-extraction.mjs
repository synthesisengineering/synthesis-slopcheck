// Evaluate capture against the independent Scrapinghub article-extraction corpus.
// Only article identifiers and measurements are emitted. Use --trafilatura to compare a local Python installation.
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {gunzipSync} from "node:zlib";
import {execFileSync} from "node:child_process";
import {extractArticle} from "../article-input/extract.mjs";

const [dir, flag, python = "python3"] = process.argv.slice(2);
if (!dir || (flag && flag !== "--trafilatura")) throw new Error("Usage: node scripts/evaluate-extraction.mjs CORPUS [--trafilatura PYTHON]");
const gold = JSON.parse(await readFile(join(dir,"ground-truth.json"),"utf8"));
const words = text => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const candidates = Object.entries(gold).map(([id,item]) => ({id, ...item, domain:new URL(item.url).hostname, length:words(item.articleBody).length}))
  .filter(item => item.length > 0).sort((a,b) => a.length-b.length || a.id.localeCompare(b.id));
const pages = [], domains = new Set();
for (let group = 0; group < 5; group++) {
  const bin = candidates.slice(Math.floor(group*candidates.length/5),Math.floor((group+1)*candidates.length/5)).sort((a,b)=>a.id.localeCompare(b.id));
  let selected = 0;
  for (const item of bin) {
    if (domains.has(item.domain)) continue;
    pages.push(item);
    domains.add(item.domain);
    if (++selected === 5) break;
  }
  if (selected !== 5) throw new Error("The sample requires five distinct publishers in every length band.");
}
function measure(extracted, expected) {
  const actual = words(extracted), reference = words(expected);
  const available = new Map();
  for (const word of reference) available.set(word,(available.get(word) || 0)+1);
  let matches = 0;
  for (const word of actual) {
    const count = available.get(word);
    if (count > 0) { matches++; available.set(word,count-1); }
  }
  const padded = " "+actual.join(" ")+" ";
  return {precision:actual.length? matches/actual.length:0,recall:matches/reference.length,
    opening:padded.includes(" "+reference.slice(0,8).join(" ")+" "),ending:padded.includes(" "+reference.slice(-8).join(" ")+" ")};
}
const comparison = flag ? JSON.parse(execFileSync(python,["-c",[
  "import sys, gzip, json, pathlib, trafilatura",
  "root=pathlib.Path(sys.argv[1])",
  "print(json.dumps({k:trafilatura.extract(gzip.decompress((root/'html'/(k+'.html.gz')).read_bytes()),include_comments=False) or '' for k in json.load(sys.stdin)}))"
].join("\n"),dir],{input:JSON.stringify(pages.map(item=>item.id)),maxBuffer:5*1024*1024,encoding:"utf8"})) : null;
const rows = [];
for (const {id,domain,url,articleBody} of pages) {
  const bytes = gunzipSync(await readFile(join(dir,"html",id+".html.gz")));
  let text = "", warning = "";
  try { ({text,warning} = extractArticle(bytes.toString("utf8"),url)); }
  catch (error) { warning = error.message; }
  const row = {id,domain,preview:measure(text,articleBody),returned:!!text,guidance:warning || null};
  if (comparison) row.trafilatura = measure(comparison[id],articleBody);
  rows.push(row);
}
function summarize(sample) {
  const summary = {};
  for (const name of comparison ? ["preview","trafilatura"] : ["preview"]) {
    const count = sample.length, sum = key=>sample.reduce((total,row)=>total+Number(row[name][key]),0);
    summary[name] = {cases:count,meanPrecision:count ? sum("precision")/count : null,meanRecall:count ? sum("recall")/count : null,
      openingPreserved:sum("opening"),endingPreserved:sum("ending")};
  }
  return summary;
}
console.log(JSON.stringify({corpus:"scrapinghub/article-extraction-benchmark",sampling:"Five unique publishers in each article length quintile, ordered by fixture ID.",
  summary:summarize(rows),offeredForPreview:summarize(rows.filter(row => row.returned)),rows},null,2));
