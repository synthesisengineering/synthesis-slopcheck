import {inputDigest, serializeReview, sha256} from "./review-contract.mjs";
import {portableDraft, portableFormat} from "./comparison-core.mjs";

const origin = location.origin;
let returnTarget=null, comparison=null;
const type = value => "slopcheck-compare-v1/"+value;

export async function checkedPacket(packet) {
  if(packet?.format!==portableFormat) throw new Error("Choose a Synthesis Story Review comparison draft.");
  const result=portableDraft(packet.input,packet.review);
  if(result.review && (result.review.draftHash!==await sha256(result.input.draft) ||
      result.review.inputHash!==await inputDigest(result.input))) throw new Error("The saved review belongs to another version of this draft or its source.");
  return result;
}
export function receiveComparisonDraft(onInput) {
  if(new URL(location.href).searchParams.get("from")!=="compare" || !window.opener) return;
  const opener=window.opener;
  const handler=event=>{
    if(event.origin!==origin || event.source!==opener || event.data?.type!==type("load-editor"))return;
    const {input,request}=event.data;
    if(typeof request!=="string" || typeof input?.draft!=="string")return;
    window.removeEventListener("message",handler);returnTarget={opener,request};onInput(input);
  };
  window.addEventListener("message",handler);
  opener.postMessage({type:type("editor-ready")},origin);
}
async function normalize(input,reading,reviewer) {
  const raw={draftId:input.draftId || crypto.randomUUID(), draft:input.draft,genre:input.genre||"Auto"};
  if(input.excerpt)raw.excerpt=true;
  if(input.coverage)raw.coverage=input.coverage;
  if(input.source)raw.source=input.source;
  if(input.sources)raw.sources=input.sources;
  if(input.assignment)raw.assignment=input.assignment;
  if(input.question)raw.question=input.question;
  const identity=reviewer?.model&&reviewer?.provider?reviewer:{provider:"unknown",model:"Reviewer not recorded",settings:{}};
  const review=reading.schemaVersion?reading:await serializeReview(raw,reading,identity);
  return checkedPacket(portableDraft(raw,review));
}
export async function sendToComparison(input,reading,reviewer,revised) {
  const paired = typeof revised === "string" && revised !== input.draft;
  if(!paired && returnTarget && !returnTarget.opener.closed){
    const packet=await normalize(input,reading,reviewer);
    returnTarget.opener.postMessage({type:type("return-review"),request:returnTarget.request,packet},origin);
    returnTarget.opener.focus();return;
  }
  // A pair opens an empty comparison and leaves any other drafts the writer has open intact.
  const existing=!paired && !!(comparison&&!comparison.closed);
  if (!existing) {
    const oldEditor = location.origin === "https://tools.synthesiswriting.org" && location.pathname.startsWith("/slopcheck/");
    const page = oldEditor ? "legacy-compare" : "compare.html";
    comparison = window.open(new URL(page + "#receive-v2", location.href), "_blank");
  }
  if(!comparison)throw new Error("Allow Synthesis Story Review to open the comparison in another tab.");
  const target=comparison;
  let listener, timer;
  const ready=new Promise((resolve,reject)=>{
    listener=event=>{
      if(event.origin===origin&&event.source===target&&event.data?.type===type("ready"))resolve();
    };
    window.addEventListener("message",listener);
    timer=setTimeout(()=>reject(new Error("The comparison tab did not respond. Open it again to share this draft.")),15000);
    if(existing)target.postMessage({type:type("ping")},origin);
  });
  try{
    const [packet]=await Promise.all([normalize(input,reading,reviewer),ready]);
    if (paired) {
      const revision = portableDraft({...packet.input, draftId:crypto.randomUUID(), draft:revised}, null);
      target.postMessage({type:type("add-pair"), earlier:packet, revision},origin);
    } else target.postMessage({type:type("add-review"),packet},origin);
    target.focus();
  } finally {clearTimeout(timer);window.removeEventListener("message",listener);}
}

export function connectComparison(onPacket,onFailure) {
  const pending=new Map(),opener=window.opener;
  // An editor opened before the move authenticates the comparison by its original web origin.
  if (opener && origin === "https://storyreview.synthesiswork.org" && location.hash === "#receive") {
    location.replace("https://tools.synthesiswriting.org/slopcheck/legacy-compare#receive");
    return;
  }
  const accept=async (packet,side)=>{
    try{await onPacket(await checkedPacket(packet),side);}catch(error){onFailure(error.message);}
  };
  window.addEventListener("message",event=>{
    if(event.origin!==origin)return;
    const message=event.data;
    if(event.source===opener&&opener){
      if(message?.type===type("ping"))opener.postMessage({type:type("ready")},origin);
      if(message?.type===type("add-review"))accept(message.packet,null);
      if(message?.type===type("add-pair")) {
        Promise.all([checkedPacket(message.earlier), checkedPacket(message.revision)])
          .then(async ([earlier, revision]) => { await onPacket(earlier,null); await onPacket(revision,null); })
          .catch(error => onFailure(error.message));
      }
    }
    const item=pending.get(event.source);
    if(!item)return;
    if(message?.type===type("editor-ready"))event.source.postMessage({type:type("load-editor"),input:item.input,request:item.request},origin);
    if(message?.type===type("return-review") && message.request===item.request)accept(message.packet,item.side);
  });
  if(opener && ["#receive", "#receive-v2"].includes(location.hash))opener.postMessage({type:type("ready")},origin);
  return (input,side)=>{
    for(const [win] of pending) if(win.closed)pending.delete(win);
    const editor=window.open(new URL("index.html?from=compare",location.href),"_blank");
    if(!editor)throw new Error("Allow Synthesis Story Review to open the editor in another tab.");
    pending.set(editor,{input:structuredClone(input),side,request:crypto.randomUUID()});
  };
}
