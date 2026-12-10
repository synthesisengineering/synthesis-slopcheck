import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {isAbsolute} from "node:path";
import {evidence, policySchema, validSubject} from "../provenance.mjs";
import {privateAdmissions} from "./private-usage.mjs";
import {validScope} from "./usage.mjs";

const endpoint="https://api.mistral.ai/v1/watermarking/detect";
const maxFile=4*1024*1024;
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"}});
const limited=(v,n=400)=>typeof v==="string" && !!v.trim() && v.length<=n;
const strictOrigin=v=>{try{const url=new URL(v);return url.protocol==="https:" && url.origin===v;}catch{return false;}};
const httpsLink=v=>{try{const url=new URL(v);return url.protocol==="https:" && !url.username && !url.password;}catch{return false;}};
export const noMethods={schema:policySchema,available:{}};
const helper=fileURLToPath(new URL("provenance-file.py",import.meta.url));

async function bounded(stream,limit) {
  if(!stream) throw new RangeError();
  const reader=stream.getReader(),parts=[];
  let length=0;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.byteLength;
      if(length>limit) {await reader.cancel();throw new RangeError();}
      parts.push(value);
    }
  } finally {reader.releaseLock();}
  return Buffer.concat(parts,length);
}
function offlineVerifier(env,mime,data,signal) {
  return new Promise((resolve,reject)=>{
    const child=spawn(env.STORY_REVIEW_C2PA_PYTHON,["-I",helper,env.STORY_REVIEW_C2PA_ANCHORS,mime],
      {stdio:["pipe","pipe","ignore"],env:{PATH:process.env.PATH},signal,timeout:10000,killSignal:"SIGKILL"});
    const chunks=[];let length=0;
    child.on("error",reject);
    child.stdout.on("data",chunk=>{
      length+=chunk.length;
      if(length>8192) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.stdin.on("error",()=>{});
    child.on("close",code=>{
      if(code || length>8192) return reject(new Error("Verifier unavailable"));
      try {resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));} catch {reject(new Error("Verifier failed"));}
    });
    child.stdin.end(data);
  });
}
function grantsFor(config,identity,now) {
  if(!identity?.subject || config?.schema!==policySchema || !strictOrigin(config.origin) ||
      !Array.isArray(config.allowedSubjects) || !config.allowedSubjects.includes(identity.subject) || !limited(config.revision,80)) return {};
  const grants={};
  for(const method of ["mistral","file","workflow"]) {
    const grant=config[method];
    if(!grant || !limited(grant.purpose) || !limited(grant.handling) || !httpsLink(grant.terms) ||
        !Number.isFinite(Date.parse(grant.expires)) || Date.parse(grant.expires)<=now || typeof grant.allowUnpublished!=="boolean") continue;
    if(method==="mistral" && (!validScope(grant.counterScope) || !Number.isSafeInteger(grant.dailyLimit) || grant.dailyLimit<=0)) continue;
    if(method==="workflow" && (!Array.isArray(grant.signers) || !grant.signers.length || grant.signers.length>32 ||
      !grant.signers.every(s=>limited(s?.label,120) && limited(s.issuer,200) && limited(s.kid,64) && s.audience===config.origin &&
        s.jwk?.kty==="EC" && s.jwk.crv==="P-256" && !("d" in s.jwk) && [s.jwk.x,s.jwk.y].every(v=>/^[A-Za-z0-9_-]{43}$/.test(v))))) continue;
    const view={purpose:grant.purpose,terms:grant.terms,handling:grant.handling,expires:grant.expires,allowUnpublished:grant.allowUnpublished};
    if(method==="workflow") view.signers=grant.signers.map(({label,issuer,kid,audience,jwk})=>({label,issuer,kid,audience,jwk:{kty:jwk.kty,crv:jwk.crv,x:jwk.x,y:jwk.y}}));
    view.consent=createHash("sha256").update(JSON.stringify([config.revision,config.origin,method,view])).digest("base64url");
    grants[method]=view;
  }
  return grants;
}
export async function mistralFinding(text,subject,grant,{key,fetcher=fetch,signal}) {
  const result=(outcome,reason,extra)=>evidence("mistral",subject,outcome,reason,{handling:grant.handling,...extra});
  try {
    const response=await fetcher(endpoint,{method:"POST",redirect:"error",credentials:"omit",referrerPolicy:"no-referrer",
      headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({text}),
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000)});
    if(!response.ok) {
      await response.body?.cancel();
      if([401,403,429].includes(response.status)) return result("unavailable","Mistral did not admit this check. No verdict was returned.");
      return result("error","Mistral could not complete this request.");
    }
    const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await bounded(response.body,16384)));
    if(!["true","false",null].includes(data?.watermarked)) return result("error","Mistral returned an unrecognized verdict.");
    const info={reportedBy:"Mistral",details:{issuerVerdict:data.watermarked}};
    if(limited(data.watermarked_reason,400)) info.details.issuerReason=data.watermarked_reason;
    if(data.watermarked===null) return result("not_checked","Mistral returned no text-watermark verdict.",info);
    return data.watermarked==="true" ? result("signal_detected","Mistral reports a supported mark in these words. Drafting, translation or revision could account for it.",info)
      : result("no_supported_signal","Mistral reports no supported mark in these words. Their authorship remains unknown.",info);
  } catch {return result("error","The verifier did not return a usable result. No watermark conclusion is available.");}
}

export function provenanceService(env,{authenticated=false,now=Date.now,fetcher=fetch,runFile=offlineVerifier,openAdmissions=privateAdmissions}={}) {
  let usage,usageKey="",activeFiles=0,probe,probeUntil=0;
  function meter(config) {
    const key=JSON.stringify([config.counterScope,config.dailyLimit]);
    if(key!==usageKey) {
      const old=usage;
      usage=openAdmissions({STORY_REVIEW_USAGE_DATABASE_URL:env.STORY_REVIEW_PROVENANCE_DATABASE_URL,
        STORY_REVIEW_USAGE_SCOPE:config.counterScope,STORY_REVIEW_DAILY_LIMIT:String(config.dailyLimit)});
      usageKey=key;
      if(old) void old.then(pool=>pool.close?.()).catch(()=>{});
    }
    return usage;
  }
  function fileReady() {
    if(!probe || now()>=probeUntil) {
      probeUntil=now()+30000;
      probe=runFile(env,"--ready",null).then(r=>r.ready===true).catch(()=>false);
    }
    return probe;
  }
  async function load(identity) {
    if(!authenticated || !identity?.subject || !env.STORY_REVIEW_PROVENANCE_CONFIG) return {available:{}};
    try {
      const config=JSON.parse(await readFile(env.STORY_REVIEW_PROVENANCE_CONFIG,"utf8"));
      const available=grantsFor(config,identity,now());
      if(available.mistral && (!env.STORY_REVIEW_MISTRAL_DETECTOR_KEY || !env.STORY_REVIEW_PROVENANCE_DATABASE_URL ||
        config.mistral.counterScope===env.STORY_REVIEW_USAGE_SCOPE)) delete available.mistral;
      if(available.mistral) {try{if(!await (await meter(config.mistral)).ready()) delete available.mistral;}catch{delete available.mistral;}}
      if(available.file) {
        if(![env.STORY_REVIEW_C2PA_PYTHON,env.STORY_REVIEW_C2PA_ANCHORS].every(v=>v && isAbsolute(v))) delete available.file;
        else if(!await fileReady()) delete available.file;
      }
      return {config,available};
    } catch {return {available:{}};}
  }
  async function reserve(config) {
    try{return await (await meter(config)).reserve();}catch{return false;}
  }
  return async function(request,identity) {
    const path=new URL(request.url).pathname;
    const {config,available}=await load(identity);
    if(path==="/provenance-policy.json") return request.method==="GET" ? reply({schema:policySchema,available}):reply({error:"Use GET."},405);
    if(request.method!=="POST") return reply({error:"Choose a check from the evidence page."},405);
    const method=path==="/api/provenance/mistral"?"mistral":path==="/api/provenance/file"?"file":null;
    const grant=available[method];
    if(!grant || request.headers.get("Origin")!==config.origin || request.headers.get("X-SlopCheck-Consent")!==grant.consent)
      return reply({error:"This check is unavailable under the current installation policy. Reopen the evidence page."},403);
    const visibility=request.headers.get("X-SlopCheck-Visibility");
    if(visibility!=="published" && !(visibility==="cleared_unpublished" && grant.allowUnpublished)) return reply({error:"This input is outside the agreed handling policy."},403);
    const type=(request.headers.get("Content-Type")||"").split(";")[0].trim().toLowerCase();
    if(method==="file"?!["image/png","image/jpeg"].includes(type):type!=="text/plain") return reply({error:"Choose a supported input format."},415);
    const capacity=method==="file"?maxFile:48000*4;
    const declaredSize=Number(request.headers.get("Content-Length")||0);
    if(declaredSize>capacity) return reply({error:"The input exceeds the size limit."},413);
    let bytes,text;
    try{
      bytes=await bounded(request.body,capacity);
      if(method==="mistral") text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
    } catch{return reply({error:"The input is too large or could not be read."},400);}
    const subject={id:request.headers.get("X-SlopCheck-Subject"),scope:request.headers.get("X-SlopCheck-Scope"),length:method==="file"?bytes.length:text.length};
    if(!validSubject(subject) || (method==="file")!==(subject.scope==="original_file") || (method==="mistral" && !text.trim())) return reply({error:"Choose a current, nonempty revision or passage."},400);
    const local=(outcome,reason)=>reply(evidence(method,subject,outcome,reason,{handling:grant.handling}));
    if(method==="mistral") {
      if(text.trim().split(/\s+/u).length<100) return local("inconclusive","Synthesis Story Review withheld this short sample. Mistral notes short passages may carry too little signal.");
      if(!await reserve(config.mistral)) return local("unavailable","The installation’s verifier allowance is exhausted or unavailable.");
      return reply(await mistralFinding(text,subject,grant,{key:env.STORY_REVIEW_MISTRAL_DETECTOR_KEY,fetcher,signal:request.signal}));
    }
    if(activeFiles>=2) return local("unavailable","The local file verifier is busy. Try again shortly.");
    activeFiles++;
    try {
      const result=await runFile(env,type,bytes,request.signal);
      if(!["recorded","no_supported_signal","inconclusive","not_checked","unsupported","error","unavailable"].includes(result.outcome)) throw new Error();
      return reply(evidence("file",subject,result.outcome,result.reason,{handling:grant.handling,issuer:result.issuer,
        reportedBy:"Installation’s offline C2PA verifier",details:result.details}));
    } catch{return local("error","The offline file verifier could not complete the check.");}
    finally{activeFiles--;}
  };
}
