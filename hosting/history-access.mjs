import { createHmac } from "node:crypto";
import { readReviewJson } from "./sponsored-review.mjs";

export class HistoryError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
export const missing = () => new HistoryError(404,"This saved review or finding is unavailable to this account.");
export const invalid = () => new HistoryError(400,"Check the saved-review request and try again.");

function validId(value) {
  return typeof value==="string" && value.length>0 && value.length<=256
    && value.trim()===value && !/[\u0000-\u001f\u007f]/u.test(value);
}
export function canonicalStory(value) {
  const keys=["source","parent","id","version"];
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length!==keys.length ||
      !keys.every(k=>Object.hasOwn(value,k) && validId(value[k]))) return null;
  return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
function https(value) {
  if (typeof value!=="string" || value.length>2048) return null;
  try {
    const url=new URL(value);
    return url.protocol==="https:" && !url.username && !url.password && !url.hash ? url : null;
  } catch { return null; }
}
export function storyReference(value) {
  const tuple=canonicalStory(value);
  if (tuple) return tuple;
  const url=value && Object.keys(value).length===1 && https(value.url);
  if (url) return {url:url.href};
  throw new HistoryError(400,"Supply the newsroom story’s HTTPS link or its source, parent, story and version identifiers.");
}

function databaseIdentity(value) {
  let url;
  try { url=new URL(value); } catch { throw new Error("Supply a dedicated PostgreSQL history database."); }
  if (!["postgres:","postgresql:"].includes(url.protocol) || !url.pathname.slice(1)) throw new Error("Supply a dedicated PostgreSQL history database.");
  return [url.searchParams.get("host")||url.hostname,url.searchParams.get("port")||url.port||"5432",decodeURIComponent(url.pathname)].join("|");
}
export function historySettings(env) {
  const enabled=env.STORY_REVIEW_HISTORY_ENABLED??"false";
  if (!["true","false"].includes(enabled)) throw new Error("Set STORY_REVIEW_HISTORY_ENABLED to true or false.");
  if (enabled==="false") {
    if (Object.keys(env).some(key=>key.startsWith("STORY_REVIEW_HISTORY_") && key!=="STORY_REVIEW_HISTORY_ENABLED")) {
      throw new Error("Enable private saved reviews explicitly before configuring history.");
    }
    return null;
  }
  const authority=env.STORY_REVIEW_AUTH_MODE;
  if (env.STORY_REVIEW_HOST_ACCESS!=="private" || !["iap","google"].includes(authority)) throw new Error("Private saved reviews require authenticated private hosting.");
  const origin=https(env.STORY_REVIEW_HISTORY_ORIGIN ?? env.STORY_REVIEW_AUTH_ORIGIN);
  if (!origin || origin.pathname!=="/" || origin.search || (authority==="google" && origin.origin!==env.STORY_REVIEW_AUTH_ORIGIN)) {
    throw new Error("Supply the installation’s HTTPS origin for private saves.");
  }
  const mode=env.STORY_REVIEW_HISTORY_MODE??"cms";
  if (!["cms","standalone"].includes(mode)) throw new Error("Choose cms or standalone for STORY_REVIEW_HISTORY_MODE.");
  const policy=mode==="cms"?https(env.STORY_REVIEW_HISTORY_POLICY_URL):null;
  const token=mode==="cms"?env.STORY_REVIEW_HISTORY_POLICY_TOKEN:null;
  if (mode==="cms") {
    if (!policy) throw new Error("Configure an HTTPS story permission adapter for CMS saved reviews.");
    if (typeof token!=="string" || token.length<32 || token.length>4096 || /\s/u.test(token)) throw new Error("Supply the adapter’s service credential.");
  }
  const scope=env.STORY_REVIEW_HISTORY_SCOPE;
  if (!validId(scope)) throw new Error("Supply a distinct history scope for this installation.");
  const secret=env.STORY_REVIEW_HISTORY_RECEIPT_SECRET??"";
  const key=Buffer.from(secret,"base64url");
  if (key.length!==32 || key.toString("base64url")!==secret || secret===token || secret===env.STORY_REVIEW_AUTH_SESSION_SECRET ||
      token===env.STORY_REVIEW_API_TOKEN || token===env.STORY_REVIEW_REVIEW_KEY) throw new Error("Supply independent service and 32-byte base64url receipt secrets.");
  const retentionDays=Number(env.STORY_REVIEW_HISTORY_RETENTION_DAYS);
  if (!Number.isSafeInteger(retentionDays) || retentionDays<1 || retentionDays>36500) throw new Error("Choose a private history retention period of 1 to 36,500 days.");
  const database=env.STORY_REVIEW_HISTORY_DATABASE_URL;
  const db=databaseIdentity(database);
  if (env.STORY_REVIEW_USAGE_DATABASE_URL && db===databaseIdentity(env.STORY_REVIEW_USAGE_DATABASE_URL)) throw new Error("Keep editorial history in a separate database from metering and machine receipts.");
  const full=env.STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE ?? "false";
  if (!["true","false"].includes(full)) throw new Error("Set STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE to true or false.");
  return {origin:origin.origin,mode,policy:policy?.href??null,token,key,scope,authority,database,retentionDays,allowFullSource:mode==="cms" && full==="true",
    cursorKey:createHmac("sha256",key).update("saved-review-list-cursor-v1").digest()};
}

// The operator's adapter authenticates this installation and resolves the reporter's CMS
// reference. Published links, provider names and client-supplied emails do not identify a reader.
export function storyPolicy(config,fetcher=fetch) {
  return async (identity,action,story,draftHash,extra={}) => {
    let response,decision;
    try {
      response=await fetcher(config.policy,{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(3000),
        headers:{Authorization:"Bearer "+config.token,Accept:"application/json","Content-Type":"application/json","Cache-Control":"no-store"},
        body:JSON.stringify({version:1,installation:config.scope,authority:config.authority,subject:identity.subject,
          action,story,draftHash,...extra})});
      if (response.status===403 || response.status===404) return null;
      if (response.status!==200) throw new Error();
      decision=await readReviewJson(response,16384);
    } catch { throw new HistoryError(503,"The current story permission could not be checked. Try again later."); }
    if (decision?.allowed===false) return null;
    const canonical=canonicalStory(decision?.story);
    if (decision?.allowed!==true || !canonical || decision.draftHash!==draftHash ||
        (!story.url && Object.keys(canonical).some(k=>canonical[k]!==story[k])) ||
        (action==="share_finding" && !validId(decision.recipientSubject))) {
      throw new HistoryError(503,"The story permission service did not confirm this revision.");
    }
    return {story:canonical,recipientSubject:decision.recipientSubject};
  };
}
