import {randomUUID} from "node:crypto";
import {mkdir,readFile,rename,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {axes} from "../article-review.mjs";
import {readRunSnapshot} from "./batch.mjs";
import {calibrateRuns} from "./calibration.mjs";
import {pointCounts} from "./point-scores.mjs";

const escape = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
function ratingLabel(reading) {
  if(reading.points!=null)return reading.word+" ("+reading.points+"/100)";
  return reading.position==null ? reading.word : reading.word+" ("+reading.position+"/5)";
}
function scorecardLine(card) {
  if(!card?.scored)return "No point scores recorded.";
  const mean=card.mean==null ? "Mean unavailable. Points were recorded for "+card.scored+" of 5 dimensions." : "Story mean "+card.mean+"/100.";
  const lowest=card.lowest.map(row=>row.label).join(", ");
  return mean+" Lowest among the scored dimensions · "+lowest+" ("+card.lowest[0].points+"/100).";
}
function assessment(reading) {
  return "<section><strong>"+escape(ratingLabel(reading))+"</strong><p>Paragraph "+
    reading.paragraph+"</p><blockquote>"+escape(reading.quote)+"</blockquote><p>"+escape(reading.reason)+"</p><p>"+escape(reading.advice)+"</p></section>";
}
const outcomeText={same:"Same reading",changed:"Different status or evidence",leftOnly:"Only in the first reading",rightOnly:"Only in the second reading"};
function claimEvidence(readings){
  if(!readings.length)return "<p>No finding at this exact passage.</p>";
  return readings.map(c=>"<p>"+escape(c.kind==="source-match"?"Proposed "+(c.proposal?.kind??"source match"):c.kind)+
    " · "+escape(c.reason)+"</p>"+(c.evidence?"<blockquote>"+escape(c.evidence.quote)+"</blockquote>":"")).join("");
}
export async function calibrationHtml(report) {
  const css=await readFile(new URL("../compare.css",import.meta.url),"utf8");
  const {left,right,type}=report.conditions,c=report.coverage,f=report.facts;
  const typeText={repeat:"Same reviewer configuration and rubric.","reviewer-or-settings-change":"Same rubric with a different reviewer or reviewing configuration.","rubric-change":"The rubric changed between runs."};
  const parts=['<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'">',
    "<title>Compare reviewer runs | Synthesis Story Review</title><style>"+css+
      "table{border-collapse:collapse;width:100%;}th,td{padding:.4rem;text-align:left;border-bottom:1px solid #bbb}.table-scroll{overflow:auto}</style>",
    '<body class="offline-comparison"><main><h1>Compare reviewer runs</h1><p>'+escape(typeText[type])+
    "</p><p><strong>First reviewer</strong> · "+escape(left.provider+" / "+left.model)+"<br><strong>Second reviewer</strong> · "+
    escape(right.provider+" / "+right.model)+"</p><p>Matched complete reviews for <strong>"+c.pairedReviews+" of "+c.planned+
    "</strong> planned drafts. "+c.leftOnly+" appeared only in the first run, "+c.rightOnly+" only in the second, "+
    c.changedInput+" changed inputs and "+c.missingReview+" had an unfinished reading. Generator identities are withheld.</p>",
    "<details><summary>Compare reviewer settings and rubric</summary><h3>First reading</h3><p>"+escape(left.runMode)+" · "+escape(left.rubricVersion)+"</p><pre>"+escape(JSON.stringify(left.settings,null,2))+
    "</pre><h3>Second reading</h3><p>"+escape(right.runMode)+" · "+escape(right.rubricVersion)+"</p><pre>"+escape(JSON.stringify(right.settings,null,2))+"</pre></details>",
    '<h2>Agreement on five-level ratings</h2><div class="table-scroll"><table><thead><tr><th>Quality</th><th>Rated by both</th><th>Same level</th><th>First higher</th><th>Second higher</th><th>Unrated</th><th>Missing</th><th>Same passage</th></tr></thead><tbody>'];
  for(const axis of axes){
    const a=report.axes[axis.id];
    parts.push("<tr><th>"+escape(axis.label)+"</th>"+[a.compared,a.same,a.higherInLeft,a.higherInRight,a.unrated,a.missing,a.samePassage].map(n=>"<td>"+n+"</td>").join("")+"</tr>");
  }
  parts.push("</tbody></table></div><h2>Agreement on point scores</h2>");
  if(axes.some(axis=>report.axes[axis.id].points?.compared)) {
    parts.push('<div class="table-scroll"><table><thead><tr><th>Quality</th><th>Scored by both</th><th>Same points</th><th>First higher</th><th>Second higher</th><th>Points unavailable</th><th>Missing review</th></tr></thead><tbody>');
    for(const axis of axes) {
      const p=report.axes[axis.id].points??pointCounts();
      parts.push("<tr><th>"+escape(axis.label)+"</th>"+[p.compared,p.ties,p.leftHigher,p.rightHigher,p.unavailable,p.missing].map(n=>"<td>"+n+"</td>").join("")+"</tr>");
    }
    parts.push("</tbody></table></div>");
  } else parts.push("<p>No dimension had point scores in both reviews. The word-rating comparison is shown above.</p>");
  parts.push("<h2>Source checks</h2><p>Across "+f.pairedDrafts+" paired drafts, "+
    f.exactAnchors+" claims used the same exact passage in both runs. "+f.changed+" of these differed in status or source evidence. "+
    f.leftOnly+" quoted passages appeared only in the first set of findings and "+f.rightOnly+
    " only in the second. Different quotes may address the same underlying claim. Read the sources before treating these counts as factual agreement.</p><h2>Read the differences</h2>");
  report.articles.forEach((article,i)=>{
    parts.push("<details><summary>Article "+(i+1)+" · "+escape(article.state==="pairedReviews"?"Matched drafts":article.state)+"</summary>");
    if(article.state!=="pairedReviews"){parts.push("<p>First run: "+escape(article.leftStatus)+". Second run: "+escape(article.rightStatus)+".</p></details>");return;}
    parts.push("<p><strong>First reading</strong> · "+escape(scorecardLine(article.scorecards?.left))+"</p><p><strong>Second reading</strong> · "+escape(scorecardLine(article.scorecards?.right))+"</p>");
    for(const axis of axes){
      const pair=article.axes[axis.id];
      parts.push("<details><summary>"+escape(axis.label)+" · "+escape(ratingLabel(pair.left))+" → "+escape(ratingLabel(pair.right))+" · "+
        (pair.samePassage?"same passage":"different passages")+'</summary><div class="comparison-columns">'+
        assessment(pair.left)+assessment(pair.right)+"</div></details>");
    }
    parts.push("<details><summary>Fact-check passages</summary>");
    for(const claim of article.factCheck.claims)parts.push("<h3>"+escape(outcomeText[claim.outcome])+"</h3><blockquote>"+
      escape(claim.quote)+'</blockquote><div class="comparison-columns"><section>'+claimEvidence(claim.left)+"</section><section>"+
      claimEvidence(claim.right)+"</section></div>");
    parts.push("</details></details>");
  });
  return parts.join("")+"</main></body></html>";
}
async function atomic(path,data){
  const scratch=path+"."+randomUUID()+".tmp";
  await writeFile(scratch,data,{flag:"wx",mode:0o600});await rename(scratch,path);
}
export async function compareRuns(argv) {
  const {values}=parseArgs({args:argv,options:{left:{type:"string"},right:{type:"string"},out:{type:"string"},help:{type:"boolean",short:"h"}}});
  const usage="node evaluation/compare-runs.mjs --left RUN_A --right RUN_B --out COMPARISON";
  if(values.help){console.log(usage);return;}
  if(!values.left||!values.right||!values.out)throw new Error(usage);
  const a=readRunSnapshot(resolve(values.left)),b=readRunSnapshot(resolve(values.right));
  const {report,key}=await calibrateRuns(a,b);
  const dir=resolve(values.out);await mkdir(dir,{recursive:true,mode:0o700});
  await atomic(join(dir,"calibration.json"),JSON.stringify(report,null,2)+"\n");
  await atomic(join(dir,"calibration-key.json"),JSON.stringify(key,null,2)+"\n");
  await atomic(join(dir,"calibration.html"),await calibrationHtml(report));
  console.log(JSON.stringify(report.coverage));console.log("Open "+join(dir,"calibration.html"));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  compareRuns(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
}
