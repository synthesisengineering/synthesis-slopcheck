import {readFile} from "node:fs/promises";
import {ratingScale} from "../article-review.mjs";
import {editorBallot,judgmentFormats} from "./study.mjs";

export async function loadReportAssets() {
  const [script,findings,css]=await Promise.all([readFile(new URL("./report-client.js",import.meta.url),"utf8"),
    readFile(new URL("./review-findings.js",import.meta.url),"utf8"),readFile(new URL("../compare.css",import.meta.url),"utf8")]);
  return {script,findings,css};
}
export async function renderReport(study) { return composeReport(study,await loadReportAssets()); }
export function composeReport(study,assets) {
  return composePage(study,assets,{
    title:"Blinded article comparison",editorLabel:"Editor name or initials",
    intro:"Read the anonymous drafts, record your notes, then reveal the reviewer’s findings. This offline comparison is for practice or a debrief. For a blind study, ask the coordinator for the independent editor ballot.",
    finish:"Reveal reviews for this assignment",hint:"Opening the reviews locks your independent marks. Empty ratings stay unassessed.",
    notice:"Your independent marks are locked for this assignment. Reviewer findings are now visible."
  },assets.findings);
}
export function composeBallot(study,assets,order="forward") {
  const ballot=editorBallot(study);
  if(order==="reverse") {
    ballot.cases.reverse();
    for(const assignment of ballot.cases) assignment.drafts.reverse();
  }
  ballot.order=order;
  return composePage(ballot,assets,{
    title:"Independent editor ballot",editorLabel:"Your editor label",
    intro:"Read the assignment and its reporting record, then judge each draft on its own words. Choose Finish this assignment when you are ready for its marks to count. You can leave any dimension unassessed. Download your judgments to save your work or return them to the coordinator. This ballot works offline.",
    finish:"Finish this assignment",hint:"Finish the assignment to lock the marks you entered. Empty ratings stay unassessed.",
    notice:"Your marks are locked for this assignment. You can download them or move to another assignment."
  },"");
}
function composePage(study,{script,css},ui,findings) {
  const json=JSON.stringify(study).replaceAll("<","\\u003c").replaceAll("\u2028","\\u2028").replaceAll("\u2029","\\u2029");
  const setup="const ballotUI="+JSON.stringify({...ui,scale:ratingScale,judgmentFormats})+";\n"+findings+"\n";
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>'+ui.title+' | Synthesis Story Review</title><style>'+css+'</style><body class="offline-comparison"><main id="workspace"></main>' +
    '<script type="application/json" id="study-data">'+json+'</script><script>'+setup+script+'</script></body></html>';
}
