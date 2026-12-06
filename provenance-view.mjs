import {declarations,declare,evidence,makeSubject,methods,outcomes,policySchema,statistical,validateEvidence,workflow} from "./provenance.mjs";
import {validReference} from "./involvement.mjs";

const el=id=>document.getElementById("p-"+id);
const state={records:[],text:null,file:null};
let policy={},reference=null;
const pending=new Set();
const element=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node;};
const status=text=>{el("status").textContent=text;};
function draw() {
  const root=el("results");root.replaceChildren();
  for(const item of state.records) {
    const card=document.createElement("article");
    card.tabIndex=-1;
    const title=item.method==="declaration"?methods.declaration.label:methods[item.method].label+" · "+outcomes[item.outcome];
    card.append(element("h3",title),element("p",item.reason));
    const scope={whole_draft:"Whole draft",selected_passage:"Selected passage",original_file:"Original file"}[item.subject.scope];
    card.append(element("p",scope+" · "+item.subject.length+" "+(item.subject.scope==="original_file"?"bytes":"characters")+
      " · Reported by "+item.reportedBy+" · "+new Date(item.at).toLocaleString()));
    if(item.details?.issuerReason) card.append(element("p","Issuer’s explanation: "+item.details.issuerReason));
    if(item.details?.action) card.append(element("p","Signed revision "+item.details.revision+" · "+item.details.eventIssuedAt));
    if(item.method==="file" && item.outcome==="recorded") {
      card.append(element("p","Signer: "+item.issuer+". Recorded actions: "+(item.details?.actions?.join(", ")||"none listed")+
        ". Verification used local trust anchors. Online revocation was not checked."));
    }
    if(item.outcome==="estimated") {
      const d=item.details;
      card.append(element("p",d.value+"/100 in "+d.population+" · 95% sampling interval "+d.interval95.join("–")+"%. "+
        d.calibration.model+" of "+(d.calibration.model+d.calibration.human)+" matching calibration texts were model-drafted. In the independent check, "+
        d.heldOut.model+" of "+(d.heldOut.model+d.heldOut.human)+" texts in the same band were model-drafted. "+
        "Reference "+d.referenceId+" · "+d.language+" · "+d.genre+" · "+d.source+"."));
    }
    const more=document.createElement("details");more.append(element("summary","Scope and handling"),
      element("p",item.scope),element("p",item.handling),element("p","Method "+item.version+" · Issuer or source: "+item.issuer+"."));
    card.append(more);root.append(card);
  }
}
function clear(type) {
  const old=state[type];state[type]=null;
  if(old) state.records=state.records.filter(r=>r.subject.id!==old.id);
  if(type==="text") {el("mistral-ok").checked=false;el("declaration").value="";el("match").value="";el("receipt").value="";}
  else el("file-ok").checked=false;
  draw();status(state.records.length?"Evidence for the previous input was cleared.":"No checks have run for this version.");
}
function input(type="text") {
  const value=type==="file"?el("file-input").files[0]:el("text").value;
  const size=type==="file"?value?.size:value.trim()?value.length:0;
  if(!size || size>(type==="file"?4194304:48000)) throw new Error(type==="file"?"Choose an original file up to 4 MiB.":"Enter the exact words you want to check.");
  state[type]??=makeSubject(type==="file"?"original_file":el("scope").value,size);
  return {subject:state[type],value,type};
}
function add(item,context) {
  if(state[context.type]?.id!==context.subject.id) return;
  if(!validateEvidence(item,context.subject)) throw new Error("This result could not be matched to your current input.");
  state.records.push(item);draw();status("A finding was added below.");
  const added=el("results").lastElementChild;
  added.focus({preventScroll:true});
  added.scrollIntoView({block:"nearest"});
}
function action(id,fn) {el(id).addEventListener("click",async()=>{
  if(pending.has(id)) return;
  pending.add(id);
  try{await fn();}catch(error){status(error.message||"The check could not finish.");}
  finally{pending.delete(id);}
});}
async function localJson(file) {
  try{
    const response=await fetch("./"+file,{cache:"no-store",redirect:"error",credentials:"same-origin"});
    return response.ok && response.headers.get("content-type")?.includes("application/json")?await response.json():null;
  }catch{return null;}
}
async function refresh() {
  const current=await localJson("provenance-policy.json");
  policy=current?.schema===policySchema?current.available||{}:{};
  for(const id of ["mistral","file","workflow"]) {
    const grant=policy[id],line=el(id+"-policy");
    line.replaceChildren();
    if(!grant) line.textContent={mistral:"This installation has no Mistral text-verification grant available to you.",
      file:"This installation has no offline file verifier available to you.",workflow:"This installation has no trusted workflow signer available to you."}[id];
    else {
      const terms=element("a","Read the applicable handling terms");terms.href=grant.terms;terms.rel="noreferrer";
      line.append(element("span",grant.purpose+" "+grant.handling+" "),terms);
    }
    el(id+"-controls").disabled=!grant;
    const select=el(id+"-class"),unpublished=select.querySelector('[value="cleared_unpublished"]');
    if(grant?.allowUnpublished && !unpublished) select.add(new Option("This unpublished input is cleared for the stated use","cleared_unpublished"));
    else if(!grant?.allowUnpublished) unpublished?.remove();
  }
}
for(const [id,label] of Object.entries(declarations)) el("declaration").add(new Option(label,id));
el("text").addEventListener("input",()=>clear("text"));
el("scope").addEventListener("change",()=>clear("text"));
el("file-input").addEventListener("change",()=>clear("file"));
action("record",()=>{const entry=input();add(declare(entry.subject,el("declaration").value),entry);});
action("estimate",()=>{
  const entry=input(), choice=el("match").value;
  if(reference && !choice) throw new Error("Choose how the draft fits this reference group.");
  add(statistical(entry.subject,entry.value,reference,{language:reference?.language,genre:reference?.genre,matchesReference:choice!=="other",mixed:choice==="mixed"}),entry);
});
action("workflow",async()=>{
  const entry=input(),receipt=el("receipt").value,grant=policy.workflow,visibility=el("workflow-class").value;
  if(!receipt.trim()) throw new Error("Paste the signed receipt from the writing system.");
  if(!grant || !visibility) throw new Error("Choose which material is cleared for this check.");
  await refresh();
  if(!policy.workflow || grant.consent!==policy.workflow.consent) {
    add(evidence("workflow",entry.subject,"unavailable","The installation’s signers or handling terms changed. Review the current permission."),entry);
    return;
  }
  if(el("workflow-class").value!==visibility || (visibility==="cleared_unpublished" && !policy.workflow.allowUnpublished)) return;
  add(await workflow(entry.subject,entry.value,receipt,policy.workflow?.signers),entry);
});
for(const method of ["mistral","file"]) action(method,async()=>{
  const entry=input(method==="file"?"file":"text"), before=policy[method], visibility=el(method+"-class").value;
  if(!before || !visibility || !el(method+"-ok").checked) throw new Error("Choose a permission and confirm the input and destination first.");
  await refresh();
  if(state[entry.type]?.id!==entry.subject.id) return;
  const grant=policy[method];
  if(!grant || grant.consent!==before.consent) {
    el(method+"-ok").checked=false;
    add(evidence(method,entry.subject,"unavailable","The installation’s policy changed. Check the current handling terms."),entry);return;
  }
  if(!el(method+"-ok").checked || el(method+"-class").value!==visibility) return;
  const headers={"Content-Type":method==="file"?entry.value.type:"text/plain;charset=utf-8","X-SlopCheck-Consent":grant.consent,
    "X-SlopCheck-Visibility":visibility,"X-SlopCheck-Subject":entry.subject.id,"X-SlopCheck-Scope":entry.subject.scope};
  el(method+"-ok").checked=false;status("Checking the selected input…");
  let response;
  try {
    response=await fetch("./api/provenance/"+method,{method:"POST",headers,body:entry.value,credentials:"same-origin",cache:"no-store",redirect:"error"});
    if(response.ok) {
      const item=await response.json();
      if(item.method!==method) throw new Error("Unexpected evidence method");
      return add(item,entry);
    }
  } catch { /* A transmission error carries no issuer verdict. */ }
  const denied=response?.status===401||response?.status===403;
  const unsupported=[413,415].includes(response?.status);
  add(evidence(method,entry.subject,denied?"unavailable":unsupported?"unsupported":"error",
    denied?"The current installation policy did not admit this check.":unsupported?"This input’s format or size is unsupported.":"The verifier returned no usable result."),entry);
});
await Promise.all([refresh(),localJson("involvement-profile.json").then(value=>{
  reference=validReference(value)?value:null;
  el("reference").textContent=reference?"Reference group: "+reference.description+" · "+reference.source:
    "This installation has no validated reference group. A numerical estimate is unavailable.";
})]);
