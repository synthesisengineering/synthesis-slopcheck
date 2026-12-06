import { randomUUID } from "node:crypto";
import { EncryptJWT, SignJWT, jwtDecrypt, jwtVerify } from "jose";
import { axes, readArticle } from "../article-review.mjs";
import { reviewInput, inputDigest, reviewMetadata, serializeReview, sha256 } from "../review-contract.mjs";
import { retainReporting } from "./source-retention.mjs";
import { reportingRecords } from "../reporting-sources.mjs";
import { json, readReviewJson } from "./sponsored-review.mjs";
import { HistoryError, invalid, missing, storyPolicy, storyReference } from "./history-access.mjs";

const base="/api/saved-reviews";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const axisIds=new Set(axes.map(axis=>axis.id));
const emailPattern=/^[^@\s,;<>*]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/i;
const pageSize=12;
const opaqueSubject=(config,subject)=>config.authority+":"+subject;
function publicMeta(row) {
  return {id:row.id,savedAt:row.savedAt,expiresAt:row.expiresAt};
}
async function payload(request,keys,limit,optional=[]) {
  try {
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") throw invalid();
    const data=await readReviewJson(request,limit);
    if (!data || typeof data!=="object" || Array.isArray(data) || Object.keys(data).some(key=>!keys.includes(key) && !optional.includes(key)) ||
        !keys.every(key=>Object.hasOwn(data,key))) throw invalid();
    return data;
  } catch(error) {
    if (error instanceof RangeError) throw new HistoryError(413,"This saved review exceeds the size limit.");
    throw invalid();
  }
}
function selectFinding(row) {
  const keys=["id","label","rating","points","paragraph","start","end","quote","reason","nextStep"];
  return Object.fromEntries(keys.map(key=>[key,row[key]??null]));
}

export function savedReviewService(config,store,{fetchPolicy=fetch}={}) {
  const standalone=config.mode==="standalone";
  const mode=standalone?{mode:"standalone"}:{};
  const policy=standalone?null:storyPolicy(config,fetchPolicy);
  const audience=config.scope+(standalone?"/standalone-review-v1":"/saved-review-v1");
  const cursorAudience=config.scope+(standalone?"/standalone-page-v1":"/history-page-v1");
  async function receipt(identity,input,text,reviewer) {
    if (!identity?.subject) throw missing();
    if (standalone && reportingRecords(input).length) return undefined;
    const [inputHash,outputHash,metadata]=await Promise.all([inputDigest(input),sha256(text),reviewMetadata(reviewer)]);
    return new SignJWT({inputHash,outputHash,reviewer,engine:metadata.fingerprint}).setProtectedHeader({alg:"HS256"})
      .setIssuer(config.origin).setAudience(audience).setSubject(opaqueSubject(config,identity.subject))
      .setJti(randomUUID()).setIssuedAt().setExpirationTime("30m").sign(config.key);
  }
  async function save(request,identity) {
    const fields=standalone?["receipt","input","text"]:["receipt","input","text","story"];
    const data=await payload(request,fields,1024*1024,["sourceRetention"]);
    const reference=standalone?null:storyReference(data.story);
    const subject=opaqueSubject(config,identity.subject);
    if (typeof data.receipt!=="string" || data.receipt.length>8192 || typeof data.text!=="string" || !data.text.length ||
        !data.input || typeof data.input!=="object" || Array.isArray(data.input) || Object.hasOwn(data.input,"draftId")) throw invalid();
    let claims;
    try {
      ({payload:claims}=await jwtVerify(data.receipt,config.key,{algorithms:["HS256"],issuer:config.origin,
        audience,subject,requiredClaims:["iat","exp","jti"],maxTokenAge:"30m"}));
    } catch {throw new HistoryError(409,"This tab no longer has a valid receipt for this account and saved review.");}
    let input;
    try { input=reviewInput({...data.input,draftId:claims.jti}); }
    catch {throw invalid();}
    if (standalone && reportingRecords(input).length) {
      throw new HistoryError(422,"This installation can save only a draft reviewed without a reporting attachment.");
    }
    const [inputHash,outputHash,metadata,draftHash]=await Promise.all([
      inputDigest(input),sha256(data.text),reviewMetadata(claims.reviewer),sha256(input.draft)]);
    if (inputHash!==claims.inputHash || outputHash!==claims.outputHash || metadata.fingerprint!==claims.engine) {
      throw new HistoryError(409,"The draft, reporting or reviewer changed after this review. Use the matching reviewed revision.");
    }
    let story=null;
    if (policy) {
      const access=await policy(identity,"attach",reference,draftHash);
      if (!access) throw missing();
      story=access.story;
    }
    let review;
    try {
      const reading=await readArticle(input,async()=>data.text);
      review=await serializeReview(input,reading,claims.reviewer);
    } catch {throw new HistoryError(422,"The original reading could not be anchored to the submitted revision.");}
    const {draftId,...article}=input;
    const retained=retainReporting(article,review,data.sourceRetention,config.allowFullSource);
    const row=await store.save({id:draftId,receiptExpiry:claims.exp,subject,story,draftHash,...retained});
    if (!row) throw new HistoryError(409,"This receipt was already used for a different or deleted save.");
    return json(publicMeta(row),row.created?201:200);
  }

  async function list(identity,cursor) {
    const subject=opaqueSubject(config,identity.subject);
    let after=null;
    if (cursor) {
      try {
        const {payload:data}=await jwtDecrypt(cursor,config.cursorKey,{issuer:config.origin,audience:cursorAudience,
          subject,keyManagementAlgorithms:["dir"],contentEncryptionAlgorithms:["A256GCM"],requiredClaims:["exp"]});
        if (!uuid.test(data.id) || !Number.isFinite(Date.parse(data.time))) throw invalid();
        after={id:data.id,time:data.time};
      } catch {throw invalid();}
    }
    const rows=await store.list(subject,after,pageSize+1);
    const page=rows.slice(0,pageSize);
    const entries=await Promise.all(page.map(async row=>{
      if (policy && !await policy(identity,"read_review",row.story,row.draftHash)) return null;
      const preview=await store.preview(row.id,subject);
      return preview==null ? null : {...publicMeta(row),story:row.story,preview};
    }));
    let nextCursor=null;
    if (rows.length>pageSize) {
      const last=page.at(-1);
      nextCursor=await new EncryptJWT({id:last.id,time:last.savedAt.toISOString()})
        .setProtectedHeader({alg:"dir",enc:"A256GCM"}).setIssuer(config.origin).setAudience(cursorAudience)
        .setSubject(subject).setExpirationTime("30m").encrypt(config.cursorKey);
    }
    return json({...mode,items:entries.filter(Boolean),nextCursor});
  }
  async function checked(identity,id,axis,action,extra={}) {
    const subject=opaqueSubject(config,identity.subject);
    const row=await store.access(id,subject,axis);
    if (!row) throw missing();
    if (standalone) {
      if (!row.owner) throw missing();
      return;
    }
    const decision=await policy(identity,action,row.story,row.draftHash,{...(axis?{axis}:{}),...extra});
    if (!decision) throw missing();
    return decision;
  }
  async function read(identity,id,axis,exporting) {
    const subject=opaqueSubject(config,identity.subject);
    await checked(identity,id,axis,axis?"read_finding":exporting?"export":"read_review");
    if (axis) {
      const row=await store.finding(id,subject,axis);
      if (!row) throw missing();
      return json({...publicMeta(row),...mode,role:row.owner?"owner":"recipient",finding:selectFinding(row.finding)});
    }
    const row=await store.full(id,subject);
    if (!row) throw missing();
    const result={...publicMeta(row),...mode,role:"owner",story:row.story,input:row.input,review:row.review};
    if (!exporting) result.grants=row.grants;
    return json(result);
  }
  async function manage(request,identity,id,grantId) {
    if (standalone) throw missing();
    const subject=opaqueSubject(config,identity.subject);
    if (request.method==="POST" && !grantId) {
      const {email,axis}=await payload(request,["email","axis"],4096);
      if (typeof email!=="string" || email.length>254 || !emailPattern.test(email) || !axisIds.has(axis)) throw invalid();
      const recipientEmail=email.toLowerCase();
      const decision=await checked(identity,id,null,"share_finding",{axis,recipientEmail});
      if (decision.recipientSubject===identity.subject) throw new HistoryError(400,"The owner already has access.");
      const grant=await store.grant(id,subject,opaqueSubject(config,decision.recipientSubject),recipientEmail,axis);
      if (!grant) throw missing();
      return json(grant,201);
    }
    if (request.method==="DELETE" && grantId && uuid.test(grantId)) {
      await checked(identity,id,null,"revoke_finding");
      if (!await store.revoke(id,subject,grantId)) throw missing();
      return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
    }
    return json({error:"Use the documented method for this action."},405);
  }

  async function handle(request,identity) {
    try {
      if (!identity?.subject) return json({error:"Sign in to this private installation."},401);
      if (request.method!=="GET" && request.headers.get("origin")!==config.origin) {
        return json({error:"Make this change from the signed-in editor."},403);
      }
      const url=new URL(request.url);
      if (url.pathname===base) {
        if (request.method==="POST" && !url.search) return await save(request,identity);
        if (request.method==="GET" && [...url.searchParams.keys()].every(key=>key==="cursor") && url.searchParams.getAll("cursor").length<=1) {
          return await list(identity,url.searchParams.get("cursor"));
        }
        throw invalid();
      }
      if (!url.pathname.startsWith(base+"/")) throw missing();
      const [id,operation,grantId,...rest]=url.pathname.slice(base.length+1).split("/");
      if (!uuid.test(id) || rest.length) throw missing();
      if (!operation && request.method==="GET") {
        if ([...url.searchParams.keys()].some(key=>key!=="axis") || url.searchParams.getAll("axis").length>1) throw invalid();
        const axis=url.searchParams.get("axis");
        if (axis!==null && !axisIds.has(axis)) throw invalid();
        return await read(identity,id,axis,false);
      }
      if (url.search) throw invalid();
      if (operation==="export" && !grantId && request.method==="GET") return await read(identity,id,null,true);
      if (operation==="grants") return await manage(request,identity,id,grantId);
      if (!operation && request.method==="DELETE") {
        await checked(identity,id,null,"delete_review");
        if (!await store.erase(id,opaqueSubject(config,identity.subject))) throw missing();
        return new Response(null,{status:204,headers:{"Cache-Control":"no-store"}});
      }
      throw missing();
    } catch(error) {
      return error instanceof HistoryError ? json({...mode,error:error.message},error.status)
        : json({error:"Saved reviews are unavailable. Try again later."},503);
    }
  }
  return {receipt,handle};
}
