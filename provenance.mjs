import {estimateInvolvement, methodVersion} from "./involvement.mjs";

export const schema = "slopcheck.provenance-evidence/1";
export const policySchema = "slopcheck.provenance-policy/1";
export const methods = {
  declaration:{kind:"declaration",label:"Writer’s declaration",issuer:"Writer",version:"declaration/1",scope:"What the writer reports about this wording.",handling:"Recorded in this tab until the text changes or the tab closes."},
  estimate:{kind:"statistical_estimate",label:"Statistical comparison",issuer:"SlopCheck",version:methodVersion,scope:"Comparable complete drafts from a named reference population.",handling:"Calculated in this browser. The draft is never sent for this comparison."},
  mistral:{kind:"issuer_watermark",label:"Mistral text watermark",issuer:"Mistral",version:"watermarking/detect v1",scope:"A Mistral mark in text from supported Mistral-hosted products. Translation or rewriting may also leave a mark.",handling:"Only the selected text is sent through this installation to Mistral."},
  file:{kind:"signed_file",label:"Embedded Content Credentials",issuer:"Content Credentials signer",version:"c2pa-python 0.39.1 / c2pa-rs 0.92.4",scope:"The signed actions and signer on this original PNG or JPEG under the installation’s trust policy.",handling:"The original file is checked in memory on the installation. Online lookups are disabled."},
  workflow:{kind:"workflow_event",label:"Signed workflow event",issuer:"Configured workflow signer",version:"slopcheck.workflow/1",scope:"One action recorded by the signer on these exact words.",handling:"The receipt and words stay in the browser during signature and revision checks."}
};
export const declarations = {
  "human-drafted":"I drafted the wording.",
  "model-drafted":"A model drafted the wording.",
  "assisted":"A model helped revise the wording.",
  "translated":"A model translated the wording.",
  "review-only":"A tool gave feedback. I retained control of the wording.",
  "unsure":"I do not know how the wording was produced."
};
export const outcomes={not_checked:"Not checked",declared:"Writer’s account",estimated:"Reference estimate",recorded:"Verified record",
  signal_detected:"Supported signal detected",no_supported_signal:"No supported signal detected",inconclusive:"Inconclusive",
  unsupported:"Unsupported input",unavailable:"Unavailable",error:"Check failed"};
const allowedOutcomes={
  declaration:["declared"],
  estimate:["estimated","inconclusive","unsupported","unavailable","error"],
  mistral:["signal_detected","no_supported_signal","not_checked","inconclusive","unsupported","unavailable","error"],
  file:["recorded","no_supported_signal","not_checked","inconclusive","unsupported","unavailable","error"],
  workflow:["recorded","inconclusive","unsupported","unavailable","error"]
};
function validMethodOutcome(method,outcome) {
  return Object.hasOwn(allowedOutcomes,method) && allowedOutcomes[method].includes(outcome);
}
function validDetails(r) {
  const d=r.details;
  if(r.method==="declaration") return Object.hasOwn(declarations,d?.declaration);
  if(r.method==="estimate" && r.outcome==="estimated") {
    const counts=v=>v && [v.human,v.model].every(n=>Number.isSafeInteger(n) && n>=0);
    return Number.isInteger(d?.value) && d.value>=1 && d.value<=100 && Array.isArray(d.interval95) && d.interval95.length===2 &&
      d.interval95.every(n=>Number.isInteger(n) && n>=0 && n<=100) && d.interval95[0]<=d.value && d.interval95[1]>=d.value &&
      [d.referenceId,d.population,d.unit,d.source,d.language,d.genre].every(v=>typeof v==="string" && v.length) &&
      counts(d.calibration) && counts(d.heldOut);
  }
  if(r.method==="mistral" && ["signal_detected","no_supported_signal","not_checked"].includes(r.outcome)) {
    const expected={signal_detected:"true",no_supported_signal:"false",not_checked:null};
    return r.issuer==="Mistral" && r.reportedBy==="Mistral" && d?.issuerVerdict===expected[r.outcome] &&
      Object.keys(d).every(k=>["issuerVerdict","issuerReason"].includes(k));
  }
  if(r.method==="file" && r.outcome==="recorded") return typeof d?.trust==="string" && d.onlineRevocationChecked===false &&
    Array.isArray(d.actions) && d.actions.every(v=>typeof v==="string");
  if(r.method==="workflow" && r.outcome==="recorded") return Object.hasOwn(wordActions,d?.action) && typeof d.revision==="string" &&
    Number.isFinite(Date.parse(d.eventIssuedAt));
  return d===undefined;
}
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validSubject(s) {
  return !!s && idPattern.test(s.id) && ["whole_draft","selected_passage","original_file"].includes(s.scope) &&
    Number.isSafeInteger(s.length) && s.length>0 && s.length<=(s.scope==="original_file"?4194304:48000);
}
export function makeSubject(scope,length) {
  const subject={id:crypto.randomUUID(),scope,length};
  if(!validSubject(subject)) throw new TypeError("Choose a nonempty input within this method’s limit.");
  return subject;
}
export function evidence(method,subject,outcome,reason,{reportedBy="SlopCheck",issuer,handling,details,at}={}) {
  const def=methods[method];
  if(!validMethodOutcome(method,outcome) || !validSubject(subject) || typeof reason!=="string" || !reason)
    throw new TypeError("Incomplete evidence record.");
  return {schema,method,version:def.version,kind:def.kind,subject:{id:subject.id,scope:subject.scope,length:subject.length},
    issuer:issuer||def.issuer,reportedBy,at:at||new Date().toISOString(),scope:def.scope,handling:handling||def.handling,outcome,reason,
    ...(details?{details}:{})};
}
export function validateEvidence(r,subject) {
  return r?.schema===schema && Object.hasOwn(methods,r.method) && r.kind===methods[r.method].kind &&
    r.version===methods[r.method].version && validMethodOutcome(r.method,r.outcome) && validSubject(r.subject) && validSubject(subject) &&
    r.subject.id===subject.id && r.subject.scope===subject.scope && r.subject.length===subject.length &&
    Number.isFinite(Date.parse(r.at)) && [r.reportedBy,r.issuer,r.reason,r.scope,r.handling].every(s=>typeof s==="string" && s.length) &&
    validDetails(r);
}
export function declare(subject,label) {
  if(!Object.hasOwn(declarations,label) || subject.scope==="original_file") throw new TypeError("Choose a declaration for the submitted words.");
  return evidence("declaration",subject,"declared",declarations[label],{reportedBy:"Writer",details:{declaration:label}});
}
export function statistical(subject,draft,reference,scope) {
  if(subject.scope!=="whole_draft") return evidence("estimate",subject,"unsupported","The reference compares complete drafts.");
  const reading=estimateInvolvement(draft,reference,scope);
  if(reading.status!=="estimated") return evidence("estimate",subject,
    ["indeterminate","insufficient-text"].includes(reading.status)?"inconclusive":reading.status,reading.reason);
  return evidence("estimate",subject,"estimated","The value estimates the model-drafted share among similar reference texts.",
    {details:{value:reading.score,unit:"reference share on a 1–100 scale",interval95:reading.interval,referenceId:reading.referenceId,
      population:reference.description,source:reference.source,language:reference.language,genre:reference.genre,
      calibration:reading.matched,heldOut:reading.heldOut,overallModelShare:reading.referenceShare}});
}
const wordActions={drafted:"drafted the wording",edited:"edited the wording",translated:"translated the wording",reviewed:"reviewed the wording"};
function decode(part) {
  if(!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error();
  return Uint8Array.from(atob(part.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
}
export async function workflow(subject,draft,jws,grants,now=Date.now()) {
  const result=(outcome,reason,extra)=>evidence("workflow",subject,outcome,reason,extra);
  if(!grants?.length) return result("unavailable","This installation has no authorized workflow signer.");
  if(subject.scope==="original_file" || typeof jws!=="string" || jws.length>16384) return result("unsupported","Choose a compact signed workflow receipt and its exact text.");
  try {
    const parts=jws.trim().split(".");
    if(parts.length!==3) throw new Error();
    const read=part=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(decode(part)));
    const h=read(parts[0]),claims=read(parts[1]);
    if(h.alg!=="ES256" || h.typ!=="slopcheck-workflow+jwt" || Object.keys(h).some(k=>!["alg","typ","kid"].includes(k))) throw new Error();
    const signer=grants.find(s=>s.kid===h.kid && s.issuer===claims.iss && s.audience===claims.aud);
    if(!signer) return result("unavailable","This installation has no matching trusted signer for that receipt.");
    const key=await crypto.subtle.importKey("jwk",signer.jwk,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const bytes=new TextEncoder();
    if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,decode(parts[2]),bytes.encode(parts[0]+"."+parts[1]))) throw new Error();
    if(claims.schema!=="slopcheck.workflow/1" || !Object.hasOwn(wordActions,claims.action) || claims.scope!==subject.scope ||
      !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.iat>now/1000 || claims.exp<=now/1000 ||
      claims.exp<=claims.iat || !/^[a-zA-Z0-9._:-]{1,160}$/.test(claims.revision??"") ||
      !/^[a-f0-9]{64}$/.test(claims.sha256??"")) return result("inconclusive","The signed event is expired, incomplete or covers another kind of input.");
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes.encode(draft))),v=>v.toString(16).padStart(2,"0")).join("");
    if(digest!==claims.sha256) return result("inconclusive","The receipt was signed for different wording. Check the revision or passage.");
    return result("recorded",signer.label+" recorded that its workflow "+wordActions[claims.action]+".",
      {reportedBy:signer.label,issuer:signer.issuer,details:{action:claims.action,revision:claims.revision,eventIssuedAt:new Date(claims.iat*1000).toISOString()}});
  } catch { return result("error","The receipt’s format or signature could not be verified."); }
}
