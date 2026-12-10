import { mkdir, readFile, writeFile, copyFile, readdir } from "node:fs/promises";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { articleRequest, genres } from "../../article-review.mjs";
import { libraryTrial } from "../../library-reading.mjs";
import { readArticle } from "../../article-review.mjs";
import { serializeReview } from "../../review-contract.mjs";

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv.length !== 3) throw new Error("Supply an output directory for the installable plugin.");
const out = resolve(process.argv[2]), repo = resolve(here,"../..");
if (out === repo || !relative(repo,out).startsWith("..")) throw new Error("Build outside the source tree.");
await mkdir(out,{recursive:true});
for (const part of ["assets","includes","engine"]) await mkdir(join(out,part),{recursive:true});
for (const name of ["synthesis-story-review.php","uninstall.php","readme.txt"]) await copyFile(join(here,name),join(out,name));
for (const part of ["assets","includes"]) {
  for (const name of await readdir(join(here,part))) await copyFile(join(here,part,name),join(out,part,name));
}
const template = data => articleRequest({draft:"Example paragraph.\n\nNext paragraph.",genre:"Auto",...data});
const basic=template({}), withQuestion=template({question:"What supports the claim?"});
const questionHeadings = "First question?\nAnswer one.\n\nSecond question?\nAnswer two.";
const groupedReader = assignment => {
  const {draft} = JSON.parse(template({draft:questionHeadings,assignment}).userPrompt);
  return {form:draft.form, editorialCheck:draft.editorialCheck};
};
const shape=JSON.parse(basic.userPrompt);
await writeFile(join(out,"includes","instructions.json"),JSON.stringify({
  standard:basic.systemPrompt, question:withQuestion.systemPrompt, maximumOutput:basic.maxTokens,
  auto:shape.genre, continuous:shape.readingSequence, excerpt:JSON.parse(template({excerpt:true}).userPrompt).scope,
  independent:groupedReader("Public FAQ"), unspecified:groupedReader(undefined), genres
}));
const modules=new Set();
async function ship(name) {
  if (modules.has(name)) return;
  modules.add(name);
  let source=await readFile(join(repo,name),"utf8");
  if (name==="article-edits.mjs") {
    const needle='import editorialRubric from "./editorial-rubric.json" with { type: "json" };';
    if (!source.includes(needle)) throw new Error("Update the portable rubric import.");
    source=source.replace(needle,'import editorialRubric from "./editorial-rubric.mjs";');
    await writeFile(join(out,"engine","editorial-rubric.mjs"),"export default "+await readFile(join(repo,"editorial-rubric.json"),"utf8")+";\n");
    modules.add("editorial-rubric.mjs");
  }
  await writeFile(join(out,"engine",name),source);
  for (const [,child] of source.matchAll(/from ["']\.\/([^"']+\.mjs)["']/gu)) await ship(child);
}
for (const entry of ["article-view.mjs","review-contract.mjs"]) await ship(entry);
await copyFile(join(repo,"LICENSE"),join(out,"LICENSE"));
await copyFile(join(repo,"style.css"),join(out,"engine","review.css"));
const reading=await readArticle(libraryTrial.input,async()=>JSON.stringify(libraryTrial.reply));
const input={draftId:"library-practice",...libraryTrial.input};
const saved=await serializeReview(input,reading,{provider:"example",model:"saved editorial reading"});
await writeFile(join(out,"assets","practice.json"),JSON.stringify({input,review:saved}));
