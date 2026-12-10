import { randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, EncryptJWT, jwtDecrypt, jwtVerify } from "jose";

const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const iapKeys = createRemoteJWKSet(new URL("https://www.gstatic.com/iap/verify/public_key-jwk"));
const googleIssuers = ["https://accounts.google.com", "accounts.google.com"];
const iapIssuer = "https://cloud.google.com/iap";
const loginCookie = "__Host-slopcheck-login";
const sessionCookie = "__Host-slopcheck-session";
const callbackPath = "/auth/google";
const policyTimeout = 3000;
const sessionSeconds = 3600;
const signInCsp = "default-src 'none'; script-src https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; style-src 'unsafe-inline' https://accounts.google.com/gsi/style; img-src https://accounts.google.com data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com";

function httpsURL(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(name + " requires an HTTPS URL."); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error(name + " requires an HTTPS URL without credentials or a fragment.");
  return url;
}

function list(value, pattern, name) {
  if (!value) return new Set();
  const entries = value.split(",").map(item => item.trim().toLowerCase());
  if (entries.some(item => !pattern.test(item))) throw new Error("Invalid entry in " + name + ".");
  return new Set(entries);
}

function accessSettings(env) {
  const mode = env.STORY_REVIEW_AUTH_MODE ?? "off";
  if (!["off","google","iap"].includes(mode)) throw new Error("Choose off, google or iap for STORY_REVIEW_AUTH_MODE.");
  if (mode === "off") {
    if (Object.keys(env).some(key => (key.startsWith("STORY_REVIEW_AUTH_") && key !== "STORY_REVIEW_AUTH_MODE") || key === "STORY_REVIEW_IAP_AUDIENCE")) throw new Error("Set STORY_REVIEW_AUTH_MODE when configuring sign-in.");
    return {mode};
  }
  const emails = list(env.STORY_REVIEW_AUTH_ALLOWED_EMAILS, /^[^\s,@*]+@[a-z0-9.-]+\.[a-z0-9-]+$/i, "STORY_REVIEW_AUTH_ALLOWED_EMAILS");
  const domains = list(env.STORY_REVIEW_AUTH_ALLOWED_DOMAINS, /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i, "STORY_REVIEW_AUTH_ALLOWED_DOMAINS");
  const policy = env.STORY_REVIEW_AUTH_POLICY_URL ? httpsURL(env.STORY_REVIEW_AUTH_POLICY_URL, "STORY_REVIEW_AUTH_POLICY_URL") : null;
  if (!emails.size && !domains.size && !policy) throw new Error("Configure allowed accounts, Workspace domains or an IAP access policy.");
  if (mode === "iap") {
    if (!env.STORY_REVIEW_IAP_AUDIENCE?.trim()) throw new Error("Set STORY_REVIEW_IAP_AUDIENCE to the protected service's signed-header audience.");
    return {mode,emails,domains,policy,audience:env.STORY_REVIEW_IAP_AUDIENCE};
  }
  if (policy) throw new Error("A signed IAP policy lookup requires iap mode.");
  const origin = httpsURL(env.STORY_REVIEW_AUTH_ORIGIN, "STORY_REVIEW_AUTH_ORIGIN");
  if (origin.pathname !== "/" || origin.search) throw new Error("Set STORY_REVIEW_AUTH_ORIGIN to the installation's HTTPS origin.");
  const clientId = env.STORY_REVIEW_AUTH_CLIENT_ID;
  if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId ?? "")) throw new Error("Set STORY_REVIEW_AUTH_CLIENT_ID to a Google web client ID.");
  const secret = env.STORY_REVIEW_AUTH_SESSION_SECRET ?? "";
  const key = Buffer.from(secret, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== secret) throw new Error("Use a 32-byte base64url STORY_REVIEW_AUTH_SESSION_SECRET.");
  return {mode,emails,domains,origin:origin.origin,clientId,key};
}

function cookies(request, name) {
  return (request.headers.cookie ?? "").split(";").map(s=>s.trim()).filter(s=>s.startsWith(name+"=")).map(s=>s.slice(name.length+1));
}
function cookie(request,name) {
  const found=cookies(request,name);
  return found.length===1 ? found[0] : "";
}
function setCookie(name,value,seconds,crossSite=false) {
  return name+"="+value+"; Path=/; HttpOnly; Secure; SameSite="+(crossSite?"None":"Lax")+"; Max-Age="+seconds;
}
function equal(a,b) {
  if (typeof a!=="string" || typeof b!=="string" || !a || !b) return false;
  const left=Buffer.from(a),right=Buffer.from(b);
  return left.length===right.length && timingSafeEqual(left,right);
}
function response(status, message) {
  return Response.json({error:message},{status,headers:{"Cache-Control":"no-store"}});
}

async function seal(config, purpose, claims, seconds) {
  return new EncryptJWT(claims).setProtectedHeader({alg:"dir",enc:"A256GCM"}).setIssuer(config.origin)
    .setAudience(config.clientId+"/"+purpose).setIssuedAt().setExpirationTime(Math.floor(Date.now()/1000)+seconds).encrypt(config.key);
}
async function unseal(config, purpose, token) {
  if (!token) return null;
  try {
    const {payload}=await jwtDecrypt(token,config.key,{issuer:config.origin,audience:config.clientId+"/"+purpose,
      keyManagementAlgorithms:["dir"],contentEncryptionAlgorithms:["A256GCM"],requiredClaims:["iat","exp"]});
    return payload;
  } catch {return null;}
}
function allowed(config, claims) {
  if (typeof claims.sub!=="string" || !claims.sub || typeof claims.email!=="string" || !claims.email) return false;
  if (!config.emails.size && !config.domains.size) return Boolean(config.policy);
  return config.emails.has(claims.email.toLowerCase()) || (typeof claims.hd==="string" && config.domains.has(claims.hd.toLowerCase()));
}

async function formBody(request) {
  if (request.headers["content-type"]?.split(";")[0].trim() !== "application/x-www-form-urlencoded") return null;
  const chunks=[]; let bytes=0;
  for await (const chunk of request) {
    bytes+=chunk.length;
    if (bytes>24576) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

function signInPage(config, nonce) {
  const title = "Sign in to " + (config.installation?.name || "Synthesis Story Review");
  const operator = config.installation ? '<p>Operated by ' + config.installation.operator + ' · Built with open-source Synthesis Story Review.</p>' : "";
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>'
    +'<style>body{font:1.1rem/1.6 system-ui,sans-serif;background:#faf9f5;color:#18382e;margin:0}main{max-width:30rem;margin:15vh auto;padding:2rem}h1{font:2.4rem/1.1 Georgia,serif}</style>'
    +'<main><h1>' + title + '</h1>' + operator + '<p>This installation is for approved accounts. Use your Google account to open the editor.</p>'
    +'<div id="g_id_onload" data-client_id="'+config.clientId+'" data-login_uri="'+config.origin+callbackPath+'" data-ux_mode="redirect" data-nonce="'+nonce+'" data-auto_prompt="false"></div>'
    +'<div class="g_id_signin" data-type="standard" data-text="signin_with"></div><noscript>Enable JavaScript to use Google sign-in.</noscript>'
    +'<script src="https://accounts.google.com/gsi/client" async></script></main></html>';
}
async function showSignIn(config,path) {
  const nonce=randomBytes(24).toString("base64url");
  const transaction=await seal(config,"login",{nonce,path},600);
  return new Response(signInPage(config,nonce),{status:401,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store",
    "Content-Security-Policy":signInCsp,"Referrer-Policy":"strict-origin-when-cross-origin",
    "Set-Cookie":setCookie(loginCookie,transaction,600,true)}});
}
async function finishSignIn(config,request,keys) {
  const denied=()=>response(401,"That sign-in could not be verified. Open the editor to sign in again.");
  const form=await formBody(request);
  const csrf=cookie(request,"g_csrf_token");
  if (!form || form.getAll("g_csrf_token").length!==1 || form.getAll("credential").length!==1 || !equal(csrf,form.get("g_csrf_token"))) return denied();
  const login=await unseal(config,"login",cookie(request,loginCookie));
  if (!login) return denied();
  let claims;
  try {
    ({payload:claims}=await jwtVerify(form.get("credential"),keys,{algorithms:["RS256"],issuer:googleIssuers,audience:config.clientId,
      requiredClaims:["exp","iat","sub","email","email_verified","nonce"],maxTokenAge:"10m",clockTolerance:30}));
  } catch {return denied();}
  if (claims.email_verified!==true || !equal(claims.nonce,login.nonce) || claims.azp && claims.azp!==config.clientId) return denied();
  // Google is authoritative for Gmail and verified hosted accounts. A consumer account can use an external email.
  if (typeof claims.email!=="string" || (!claims.hd && !claims.email.toLowerCase().endsWith("@gmail.com")) || !allowed(config,claims)) return response(403,"This account does not have access to this Synthesis Story Review installation.");
  const ttl=Math.min(sessionSeconds,claims.exp-Math.floor(Date.now()/1000));
  if (ttl<=0) return denied();
  const token=await seal(config,"session",{sub:claims.sub,email:claims.email,hd:claims.hd ?? null},ttl);
  const headers=new Headers({Location:login.path,"Cache-Control":"no-store"});
  headers.append("Set-Cookie",setCookie(loginCookie,"",0,true));
  headers.append("Set-Cookie",setCookie(sessionCookie,token,ttl));
  return new Response(null,{status:303,headers});
}

async function iapAccess(config,req,keys,fetchPolicy,admit) {
  const assertion=req.headers["x-goog-iap-jwt-assertion"];
  if (typeof assertion!=="string" || !assertion) return response(401,"Sign in through this installation’s Google gateway.");
  let claims;
  try {
    ({payload:claims}=await jwtVerify(assertion,keys,{algorithms:["ES256"],issuer:iapIssuer,audience:config.audience,
      requiredClaims:["exp","iat","sub","email"],clockTolerance:30,maxTokenAge:"10m"}));
  } catch {return response(401,"The Google gateway identity could not be verified.");}
  if (claims.aud!==config.audience || claims.exp<=claims.iat || claims.exp-claims.iat>660 || !allowed(config,claims)) return response(403,"This account does not have access to this Synthesis Story Review installation.");
  if (!config.policy) return admit(req,claims);
  try {
    const result=await fetchPolicy(config.policy,{method:"GET",headers:{Authorization:`Bearer ${assertion}`,Accept:"application/json"},
      redirect:"error",signal:AbortSignal.timeout(policyTimeout)});
    if (result.status===204) return admit(req,claims);
    if (result.status===200 && result.headers.get("content-type")?.includes("application/json")) {
      const decision=(await result.json())?.allowed;
      if (decision===true) return admit(req,claims);
      if (decision===false) return response(403,"This account does not have access to this Synthesis Story Review installation.");
    }
    if (result.status===401 || result.status===403) return response(403,"This account does not have access to this Synthesis Story Review installation.");
  } catch { /* Report the availability problem without exposing the assertion or private policy endpoint. */ }
  return response(503,"The access policy is unavailable. Try again later.");
}

export function googleAccess(env, {google=googleKeys,iap=iapKeys,fetchPolicy=fetch,installation=null}={}) {
  const config=accessSettings(env);
  config.installation=installation;
  const admitted = new WeakMap();
  function admit(req,claims) {
    admitted.set(req,{subject:claims.sub, email:claims.email.toLowerCase()});
    return null;
  }
  async function check(req,path,isPage) {
    admitted.delete(req);
    if (config.mode==="off") return null;
    if (config.mode==="iap") return iapAccess(config,req,iap,fetchPolicy,admit);
    if (path===callbackPath) return req.method==="POST" ? finishSignIn(config,req,google) : response(405,"Use the Google sign-in form.");
    if (path==="/auth/logout") {
      if (req.method!=="POST" || req.headers.origin!==config.origin) return response(403,"Use Sign out in the editor.");
      return new Response(null,{status:303,headers:{Location:"/","Cache-Control":"no-store","Set-Cookie":setCookie(sessionCookie,"",0)}});
    }
    const identity=await unseal(config,"session",cookie(req,sessionCookie));
    if (identity && allowed(config,identity)) return admit(req,identity);
    if (isPage && req.method==="GET") {
      // The server supplies the local allowlisted pathname. Keep the query of a private finding
      // link through sign-in without putting a client-supplied return address in Location.
      const search = path==="/saved-view.html" ? new URL(req.url || path,"http://localhost").search : "";
      return showSignIn(config,path+search);
    }
    return response(401,"Open the Synthesis Story Review editor and sign in with Google.");
  }
  return {mode:config.mode, check, identity:req=>admitted.get(req)};
}
