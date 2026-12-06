import {changedReviewConditions, storyAverage} from "./article-edits.mjs";
import {writerQuestionPanel} from "./article-view.mjs";
import {changedParagraphs, changedWords, levelComparison, portableDraft} from "./comparison-core.mjs";
import {checkedPacket, connectComparison} from "./compare-transfer.mjs";
import {demoCases, workedJudge} from "./evaluation/library-pair.mjs";
import {markChangedWords} from "./writer-view.mjs";

const find=id=>document.getElementById(id);
const names=["Earlier draft","Revised draft"];
const slots=[null,null],editors=[],hints=[];
const controls=find("inputs"),result=find("comparison"),status=find("compare-status");
let changes=0;
function el(tag,text,cls) {
  const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;
}
function action(text,fn) {
  const b=el("button",text);b.type="button";b.addEventListener("click",async()=>{
    try{await fn();}catch(error){status.textContent=error.message;}
  });return b;
}
function fold(title,content,open=false) {
  const box=el("details");box.append(el("summary",title),content);box.open=open;return box;
}
function quote(text){return el("blockquote",text);}
function save(side) {
  if(!slots[side]?.review)throw new Error("Review this version first to save its ratings and passages.");
  const u=URL.createObjectURL(new Blob([JSON.stringify(slots[side],null,2)],{type:"application/json"}));
  const link=el("a");link.href=u;link.download=(side?"revised":"earlier")+"-slopcheck-review.json";link.click();
  setTimeout(()=>URL.revokeObjectURL(u),1000);
}
function setSide(side,packet) {
  slots[side]=packet;editors[side].value=packet.input.draft;
  const count=packet.input.draft.trim().split(/\s+/u).length;
  hints[side].textContent=count+" words"+(packet.review?" · Review attached":"");
}
async function incoming(packet,side) {
  if(side==null)side=editors.findIndex(text=>!text.value.trim());
  if(side<0) {
    const choice=find("incoming-choice");choice.replaceChildren(el("p","Both drafts already contain text. Which version should this review replace?"));
    names.forEach((name,i)=>choice.append(action("Replace "+name.toLowerCase(),()=>{choice.hidden=true;incoming(packet,i);})));
    choice.append(action("Keep both versions",()=>{choice.hidden=true;}));choice.hidden=false;return;
  }
  changes++;setSide(side,packet);
  if(editors.every(t=>t.value.trim()))draw();
  else {controls.open=true;status.textContent=names[side]+" received. Add the other version to compare.";}
}
const reviewInEditor=connectComparison(incoming,message=>{status.textContent=message;});
function current(side) {
  const text=editors[side].value;
  if(!text.trim())throw new Error("Paste the "+names[side].toLowerCase()+" first.");
  return slots[side]?.input.draft===text?slots[side]:portableDraft({draft:text},null);
}
for(const [i,name] of names.entries()) {
  const col=el("section",null,"comparison-card");
  const label=el("label",name);const area=el("textarea");area.rows=6;area.id=i?"revised-draft":"earlier-draft";label.append(area);
  editors.push(area);const hint=el("p","", "caption");hints.push(hint);
  let replacingDraft=false;
  area.addEventListener("beforeinput",()=>{
    replacingDraft=area.selectionStart===0 && area.selectionEnd===area.value.length;
  });
  area.addEventListener("input",()=>{
    changes++;
    const input={...slots[i]?.input,draft:area.value};
    if(replacingDraft) delete input.coverage;
    replacingDraft=false;
    slots[i]=area.value.trim()?portableDraft(input,null):null;
    hint.textContent=area.value.trim()?area.value.trim().split(/\s+/u).length+" words":"";
    result.replaceChildren();status.textContent="Choose Compare passages to update the comparison.";
  });
  const extras=el("div");
  const upload=el("input");upload.type="file";upload.accept="application/json,.json";
  const ul=el("label","Open a saved Synthesis Story Review review");ul.append(upload);
  upload.addEventListener("change",async()=>{
    try{const file=upload.files[0];if(file){const packet=await checkedPacket(JSON.parse(await file.text()));await incoming(packet,i);}}
    catch(error){status.textContent=error.message;}
    finally{upload.value="";}
  });
  extras.append(ul,action("Review "+name.toLowerCase()+" in editor",()=>reviewInEditor(current(i).input,i)),
    action("Download "+name.toLowerCase()+" review",()=>save(i)));
  col.append(label,hint,fold("Review options for "+name.toLowerCase(),extras));find("versions").append(col);
}

function pairedPassage(row) {
  const container=el("section");
  const title=row.kind==="changed"?"Changed passage":row.kind==="added"?"Added paragraph":"Removed paragraph";
  container.append(el("h3",title,"change-heading"));
  const columns=el("div",null,"comparison-columns");
  const words=row.kind==="changed"?changedWords(row.left,row.right):null;
  for(const [i,side] of ["left","right"].entries()){
    const block=el("div",null,"quote-panel");
    block.append(el("p",names[i]+(row[side+"Number"]?" · Paragraph "+row[side+"Number"]:""),"caption"));
    const q=quote();
    if(words) markChangedWords(q,words,i?"after":"before");
    else if(row[side])q.textContent=row[side];
    else q.textContent="No corresponding paragraph.";
    block.append(q);columns.append(block);
  }
  container.append(columns);return container;
}
function axisPanel(row,comparable) {
  const sections=el("div",null,"comparison-columns");
  const hasPoints=row.left.points != null && row.right.points != null;
  const positions=data=>hasPoints ? data.points+"/100" : data.position==null ? data.rating : data.position+"/5";
  [row.left,row.right].forEach((data,side)=>{
    const panel=el("div",null,"quote-panel");
    panel.append(el("h3",names[side]),el("p",data.rating+(data.position==null?"":" ("+positions(data)+")")+" · Paragraph "+data.paragraph,"caption"),
      quote(data.quote),el("p",data.reason));
    const advice=data.recommendation?.text || data.nextStep;
    if(advice)panel.append(el("p",advice));sections.append(panel);
  });
  const title=row.label+" · "+positions(row.left)+" → "+positions(row.right);
  const view=fold(title,sections,comparable && row.outcome!=="tie" && row.outcome!=="unrated");
  view.classList.add("review-axis");return view;
}
function claimLabel(c){
  if(c.kind==="source-match")return c.proposal?.kind==="contradicted"?"Possible conflict with source":"Proposed source match";
  return ({"unconfirmed":"Needs checking","advice":"Advice to evaluate","viewpoint":"Viewpoint","needs-recheck":"Recheck edited claim","unsupported":"Needs evidence"})[c.kind]??c.kind;
}
function factPanel(packets) {
  const columns=el("div",null,"comparison-columns");
  packets.forEach((packet,i)=>{
    const block=el("section");block.append(el("h3",names[i]));
    const f=packet.review.factCheck;
    block.append(el("p",f.status==="no-source"?"No independent source supplied.":f.status==="partial"?"Partial check. Some claims still need checking.":"Source compared · "+f.sourceName));
    for(const c of f.claims) {
      block.append(el("p",claimLabel(c)+" · Paragraph "+c.paragraph,"caption"),quote(c.quote),el("p",c.reason));
      if(c.evidence)block.append(el("p","Source · Paragraph "+c.evidence.paragraph,"caption"),quote(c.evidence.quote));
    }
    if(!f.claims.length)block.append(el("p","No claim findings were returned."));columns.append(block);
  });
  return fold("Fact check · compare the claims and their sources",columns);
}
function draw() {
  const packets=[current(0),current(1)];const diff=changedParagraphs(packets[0].input.draft,packets[1].input.draft);
  const changed=diff.filter(row=>row.kind!=="same"),unchanged=diff.filter(row=>row.kind==="same");
  result.replaceChildren(el("h2","What changed"));
  if(changed.length) {
    const count=changed.length+" changed passage"+(changed.length===1?"":"s");
    result.append(el("p",count+" · "+unchanged.length+" unchanged paragraph"+(unchanged.length===1?"":"s"),"caption"),pairedPassage(changed[0]));
    if(changed.length>1){
      const rest=el("div");for(const row of changed.slice(1))rest.append(pairedPassage(row));
      result.append(fold("Read "+(changed.length-1)+" more changed passage"+(changed.length===2?"":"s"),rest));
    }
  }else result.append(el("p","The paragraph text is identical in both drafts."));
  const ending=diff.at(-1);
  if(unchanged.length){
    const retained=ending.kind==="same"?ending:unchanged[0];
    const kept=el("section",null,"quote-panel");
    kept.append(el("h3",ending===retained?"The ending you kept":"An unchanged passage","change-heading"),
      el("p","Earlier paragraph "+retained.leftNumber+" · revised paragraph "+retained.rightNumber,"caption"),quote(retained.right));
    result.append(kept);
  }
  if(packets.every(p=>p.review)){
    result.append(el("h2","What the two reviews found"));
    const [a,b]=packets;
    const [earlier,later] = packets.map(({input,review}) => ({input,
      reviewer:review.reviewer?.provider === "unknown" ? null : review.reviewer}));
    const differences = changedReviewConditions(earlier,later);
    const matchedReviewer = typeof a.review.fingerprint === "string" && a.review.fingerprint === b.review.fingerprint;
    if (!matchedReviewer && !differences.some(change => change.startsWith("reviewer"))) differences.push("review configuration");
    const same = !differences.length;
    result.append(el("p",same?("The same reviewer ("+a.review.reviewer.model+") used the same five criteria for both drafts. Each row shows the earlier rating first, then the revised rating. Open a row to read both passages."):
      "Read both passages before comparing the scores. Differences to take into account include " + differences.join(", ") + ".","caption"));
    if (a.input.question || b.input.question) {
      result.append(el("h3","Your question across drafts"));
      const columns = el("div",null,"comparison-columns");
      for (const [i,packet] of packets.entries()) {
        const column = el("div");
        column.append(el("h4",names[i]));
        column.append(packet.review.writerAnswer ? writerQuestionPanel(packet.review.writerAnswer) : el("p","No question was asked about this draft."));
        columns.append(column);
      }
      result.append(columns);
    }
    if (same) {
      const before=storyAverage(a.review.profile), after=storyAverage(b.review.profile);
      if (before != null && after != null) result.append(el("p","Story quality · "+before+"/100 → "+after+"/100"));
    }
    for(const axis of levelComparison(a.review.profile,b.review.profile,{points:true}))result.append(axisPanel(axis,same));
    result.append(factPanel(packets));
  } else result.append(el("p","For ratings and separate fact checks, open Review options under each draft. You can bring a saved review or ask the editor to read that version."));
  controls.open=false;status.textContent="Comparison ready.";result.focus({preventScroll:true});
}
find("compare-text").addEventListener("click",()=>{try{draw();result.scrollIntoView({block:"start"});}catch(error){status.textContent=error.message;}});
async function library(recorded=false) {
  const turn=++changes;
  try{
    const judge=recorded ? (await import("./evaluation/recorded-pair.mjs")).recordedJudge : row=>workedJudge(row,{pointScores:true});
    const rows=demoCases(),packets=await Promise.all(rows.map(async row=>portableDraft(row,await judge(row))));
    if(turn!==changes)return;
    packets.forEach((p,i)=>setSide(i,p));draw();status.textContent=recorded
      ? "Two saved model readings · gemma4:31b. A library gate counted entries. The first draft says twice as many people came. The revision reports what the gate could count. Open Clarity to compare the passages the reviewer chose."
      : "Worked library example · two editorial readings supplied with the story. The first opening counts people. The revised opening counts entries, including return visits. Open Clarity to inspect that edit.";
  }catch(error){status.textContent=error.message;}
}
function chooseLibrary(recorded) {
  if(editors.some(t=>t.value.trim())){
    const choice=find("incoming-choice");choice.replaceChildren(el("p","Replace the drafts in this tab with the library example?"),
      action("Use library drafts",()=>{choice.hidden=true;return library(recorded);}),action("Keep my drafts",()=>{choice.hidden=true;}));choice.hidden=false;
  }else library(recorded);
}
find("try-library").addEventListener("click",()=>chooseLibrary(false));
find("recorded").addEventListener("click",()=>chooseLibrary(true));
if(location.hash==="#library"||location.hash==="#recorded")library(location.hash==="#recorded");
