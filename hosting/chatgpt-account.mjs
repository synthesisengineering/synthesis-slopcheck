import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { EventSourceParserStream } from "eventsource-parser/stream";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const direct = "chatgpt.tokens.use.direct";
const signInWindowMs = 30 * 60_000;
const expiredSignIn = "This local sign-in closed after 30 minutes. Return to the Story Review tab with your draft and choose Connect ChatGPT again.";
const random = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("base64url");

export class AccountError extends Error {
  constructor(message, status = 400, code = "personal_account") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function registrationStore(directory) {
  await mkdir(directory, {recursive:true, mode:0o700});
  const hostFile = join(directory,"installation");
  try { await writeFile(hostFile,"urn:uuid:" + randomUUID(),{flag:"wx",mode:0o600}); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const host = await readFile(hostFile,"utf8");
  if (!/^urn:uuid:[a-f0-9-]{36}$/.test(host)) throw Error("Unreadable Story Review installation ID.");
  const registrations = new Map();
  for (const name of await readdir(directory)) {
    if (!/^registration-[\w-]{43}\.json$/.test(name)) continue;
    const item = JSON.parse(await readFile(join(directory,name),"utf8"));
    if (name !== "registration-" + digest(item.clientId) + ".json") throw Error("Unreadable ChatGPT registration.");
    registrations.set(item.clientId,item);
  }
  async function save(item) {
    const file = join(directory,"registration-" + digest(item.clientId) + ".json");
    const tmp = file + "." + random();
    await writeFile(tmp,JSON.stringify(item),{mode:0o600,flag:"wx"});
    await rename(tmp,file);
    registrations.set(item.clientId,item);
  }
  return {host,registrations,save};
}

function authURL(value) {
  const url = new URL(value);
  if (url.origin !== issuer || url.username || url.password) throw Error("Unexpected OpenAI identity endpoint.");
  return url;
}

const responseLimit = 1_000_000;

function responseProblem(response, reason, status = 502, code = "personal_account") {
  const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const id = response.headers.get("x-request-id");
  const details = ["HTTP " + response.status];
  if (type && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)) details.push(type);
  if (code !== "personal_account") details.push(code);
  if (id && /^req_[a-zA-Z0-9_-]{1,96}$/.test(id)) details.push("request " + id);
  return new AccountError(reason + " (" + details.join(", ") + ")", status, code);
}

function planFailure(response, problem) {
  const code = problem?.code;
  if (code === "subscription_sharing_usage_limit_exceeded")
    return responseProblem(response, "ChatGPT reached a plan usage limit. Check Manage usage in your account.", 429, code);
  if (code === "subscription_sharing_usage_unavailable")
    return responseProblem(response, "OpenAI could not check plan usage. Your account is still connected.", 503, code);
  if (code === "subscription_sharing_unsupported_capability")
    return responseProblem(response, "The ChatGPT plan does not support a requested review option.", 400, code);
  return responseProblem(response, "OpenAI returned an error before the review finished.");
}

async function* reviewEvents(response) {
  let body = response.body;
  if (!body) throw responseProblem(response, "OpenAI returned an empty response.");
  const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "text/event-stream") {
    // Some intermediaries buffer the events or replace their media type. Only a
    // terminal provider event can complete a plan review, regardless of framing.
    let buffered = "";
    for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
      if (buffered.length + chunk.length > 4 * responseLimit)
        throw responseProblem(response, "The provider response exceeded the local reader's limit.");
      buffered += chunk;
    }
    const content = buffered.trimStart();
    if (content.startsWith("<")) throw responseProblem(response, "OpenAI returned an HTML page instead of review events.");
    if (content.startsWith("{")) {
      let packet;
      try { packet = JSON.parse(content); }
      catch { throw responseProblem(response, "OpenAI returned an unreadable JSON response."); }
      if (packet.error) throw planFailure(response, packet.error);
      if (typeof packet.type === "string") { yield packet; return; }
      if (packet.object === "response" && ["completed","incomplete","failed","queued","in_progress","cancelled"].includes(packet.status))
        throw responseProblem(response, "OpenAI returned a " + packet.status + " response object without the requested stream completion event.");
      throw responseProblem(response, "OpenAI returned JSON without a review completion event.");
    }
    if (!/^(?:data:|event:|id:|retry:|:)/.test(content))
      throw responseProblem(response, "OpenAI returned no readable review events.");
    body = new Response(content).body;
  }
  const stream = body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({maxBufferSize:2 * responseLimit}));
  for await (const frame of stream) {
    if (frame.data === "[DONE]") return;
    let event;
    try { event = JSON.parse(frame.data); }
    catch { throw responseProblem(response, "OpenAI returned an unreadable review event."); }
    yield event;
  }
}

export async function completedText(response) {
  let text = "";
  for await (const event of reviewEvents(response)) {
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") text += event.delta;
    if (text.length > responseLimit) throw new AccountError("The review exceeded the response limit.",502);
    if (event.type === "error" || event.type === "response.failed") throw planFailure(response, event.response?.error ?? event.error ?? event);
    if (event.type === "response.incomplete") break;
    if (event.type === "response.completed") {
      if (event.response?.status !== "completed" || event.response.error) break;
      if (!text.trim()) text = (event.response?.output ?? []).flatMap(item => item.content ?? [])
        .filter(part => part.type === "output_text" && typeof part.text === "string").map(part => part.text).join("");
      if (text.length > responseLimit) throw new AccountError("The review exceeded the response limit.",502);
      if (text.trim()) return text;
      break;
    }
  }
  throw new AccountError("ChatGPT did not finish this review. Your draft is still in the editor.",502);
}

export function chatgptAccount(store, {fetcher = fetch, verificationKeys} = {}) {
  let keys=verificationKeys, metadata, pending, active, refreshing, notice = "", generation=0;
  const network = (url,options = {}) => fetcher(url,{signal:AbortSignal.timeout(15000),...options,redirect:"error"});
  async function discovery() {
    if (!metadata) {
      const response = await network(issuer + "/.well-known/openid-configuration");
      if (!response.ok) throw new AccountError("OpenAI sign-in is unavailable.",502);
      const item = await response.json();
      if (item.issuer !== issuer) throw Error("Unexpected OpenAI issuer.");
      metadata = item;
    }
    return metadata;
  }
  async function identity(token, clientId, nonce) {
    keys ??= createRemoteJWKSet(authURL((await discovery()).jwks_uri));
    const {payload} = await jwtVerify(token,keys,{issuer,audience:clientId,algorithms:["RS256"],
      requiredClaims:["sub","iat","exp","nonce"]});
    if (payload.nonce !== nonce || typeof payload.sub !== "string" || !payload.sub ||
        (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId) ||
        (payload.azp && payload.azp !== clientId)) throw Error("ChatGPT identity could not be verified.");
    return payload;
  }
  async function exchange(fields) {
    const response = await network(issuer+"/api/accounts/oauth/token",{method:"POST",body:new URLSearchParams({...fields,resource})});
    if (!response.ok) throw new AccountError(fields.grant_type === "authorization_code"
      ? "OpenAI could not complete this sign-in. Return to the tab with your draft and choose Connect ChatGPT again."
      : "ChatGPT could not renew this connection. Sign in again.",401);
    const grant = await response.json();
    if (typeof grant.access_token !== "string" || !grant.access_token ||
        !Number.isFinite(grant.expires_in) || grant.expires_in <= 0) throw Error("Incomplete ChatGPT token response.");
    return grant;
  }
  function applyGrant(session, grant, previousScope = "") {
    session.token = grant.access_token;
    session.refresh = grant.refresh_token ?? session.refresh;
    session.expires = Date.now() + grant.expires_in * 1000;
    session.scope = typeof grant.scope === "string" ? grant.scope : previousScope;
  }
  async function token(session) {
    if (!session || active !== session || !session.scope.split(/\s+/).includes(direct))
      throw new AccountError("Connect a ChatGPT account and allow plan usage for Story Review.",403);
    if (session.expires > Date.now() + 30000) return session.token;
    if (!session.refresh) throw new AccountError("Your connection expired. Sign in again.",401);
    if (!refreshing || refreshing.session !== session) {
      const task = exchange({grant_type:"refresh_token",client_id:session.clientId,refresh_token:session.refresh})
        .then(grant => {
          if (active !== session) throw new AccountError("Your ChatGPT connection changed.",409);
          applyGrant(session,grant,session.scope);
          if (!session.scope.split(/\s+/).includes(direct)) throw new AccountError("Allow ChatGPT plan usage to continue.",403);
          return session.token;
        }).catch(error=>{ if(active===session && error.status===401) {active=null;notice=error.message;} throw error; })
        .finally(()=>{if(refreshing?.session===session) refreshing=null;});
      refreshing={session,task};
    }
    return refreshing.task;
  }
  async function request(session,path,options) {
    const access = await token(session);
    const response = await network(resource+path,{...options,headers:{Authorization:"Bearer "+access,...options?.headers}});
    if (response.status === 401) {
      if(active === session) {active=null;notice="ChatGPT requires a fresh sign-in.";}
      throw new AccountError("ChatGPT requires a fresh sign-in.",401);
    }
    if (response.status === 403) throw new AccountError("This ChatGPT account has not granted access to this model or plan usage.",403);
    if (response.status === 429) throw new AccountError("ChatGPT reached a usage limit. Check Manage usage in your account.",429);
    if (!response.ok) throw new AccountError("ChatGPT could not complete the request. Your draft stays in this tab.",502);
    return response;
  }

  function status() {
    const expired = pending && Date.now() >= pending.expires;
    return {connected:Boolean(active),sharing:Boolean(active?.scope.split(/\s+/).includes(direct)),
      label:active?.label,registration:active?.clientId,models:active?.models ?? [],
      pendingUntil:expired ? null : pending?.expires ?? null,notice:expired ? expiredSignIn : notice,
      registrations:Array.from(store.registrations.values(), r => ({id:r.clientId,label:r.label ?? "Resume sign-in"}))};
  }
  function begin(callback, id) {
    const saved = id ? store.registrations.get(id) : null;
    if (id && !saved) throw new AccountError("Choose a saved account or add a new one.");
    const verifier = random(), state = random(), nonce = random();
    pending = {callback,verifier,state,nonce,saved,generation:++generation,expires:Date.now()+signInWindowMs};
    const url = new URL(issuer+"/api/accounts/authorize");
    url.search = new URLSearchParams({client_id:saved?.clientId ?? "dynamic_agent_client",ext_agent_host_id:store.host,
      ...(saved ? {} : {agent_name_hint:"Synthesis Story Review"}),response_type:"code",redirect_uri:callback,scope,resource,state,nonce,
      code_challenge_method:"S256",code_challenge:digest(verifier)}).toString();
    notice="";
    return url.href;
  }
  async function finish(params) {
    const attempt=pending;
    if (!attempt) throw new AccountError("This editor has no sign-in waiting. Return to the tab with your draft and choose Check connection. If it shows no connection, choose Connect ChatGPT.", 409, "signin_inactive");
    if (attempt.state !== params.get("state")) throw new AccountError("This reply does not match the sign-in currently open in the editor. Return to your draft and finish sign-in in the most recent OpenAI tab.", 409, "signin_mismatch");
    pending=null;
    if (Date.now() >= attempt.expires) {
      notice = expiredSignIn;
      throw new AccountError(notice, 410, "signin_expired");
    }
    if (params.has("error")) {
      notice = "OpenAI did not authorize this connection. Return to your draft and choose Connect ChatGPT if you want to try again.";
      throw new AccountError(notice);
    }
    const clientId=params.get("client_id") || attempt.saved?.clientId, code=params.get("code");
    if (!code || !clientId || clientId==="dynamic_agent_client" || clientId.length>512 ||
        (attempt.saved && clientId !== attempt.saved.clientId)) throw new AccountError("OpenAI did not return the expected registration.");
    const saved=store.registrations.get(clientId);
    if (!saved) await store.save({clientId});
    const grant=await exchange({grant_type:"authorization_code",client_id:clientId,code,
      code_verifier:attempt.verifier,redirect_uri:attempt.callback});
    if (typeof grant.id_token !== "string") throw new AccountError("OpenAI did not confirm the account identity.",401);
    const who=await identity(grant.id_token,clientId,attempt.nonce);
    if(generation!==attempt.generation) throw new AccountError("A newer sign-in replaced this attempt.",409);
    if (saved?.subject && saved.subject !== who.sub) throw new AccountError("This sign-in belongs to a different account.",403);
    const label=(typeof who.email === "string" && who.email_verified === true) ? who.email : "ChatGPT account " + clientId.slice(-6);
    await store.save({clientId,subject:who.sub,label});
    if(generation!==attempt.generation) throw new AccountError("A newer sign-in replaced this attempt.",409);
    const session={clientId,label,models:[]};
    applyGrant(session,grant);
    active=session;
    if (status().sharing) await discoverModels();
    else notice="Signed in. Allow ChatGPT plan usage to run a review.";
  }
  async function discoverModels() {
    const session=active;
    const response=await request(session,"/models");
    const body=await response.json();
    if(!Array.isArray(body.models)) throw new AccountError("ChatGPT did not supply the models available to this account.",502);
    session.models=body.models.filter(m=>m.visibility==="list" && typeof m.slug==="string" && m.slug)
      .map(m=>({id:m.slug,label:typeof m.display_name==="string"?m.display_name:m.slug}));
    notice=session.models.length?"":"No review model is available on this account.";
  }
  async function review(model,job,signal) {
    const session=active;
    if (!session?.models.some(m=>m.id===model)) throw new AccountError("Choose a model offered by your connected ChatGPT account.");
    const response=await request(session,"/responses",{method:"POST",signal,headers:{"Content-Type":"application/json",Accept:"text/event-stream"},
      body:JSON.stringify({model,instructions:job.systemPrompt,input:[{role:"user",content:job.userPrompt}],store:false,stream:true})});
    return completedText(response);
  }
  async function disconnect() {
    generation++;pending=null;
    const session=active;
    if(refreshing?.session===session && session) await refreshing.task.catch(()=>{});
    active=null; notice="";
    if(!session?.refresh) return;
    try {
      const endpoint=authURL((await discovery()).revocation_endpoint);
      const data=new URLSearchParams({client_id:session.clientId,token:session.refresh,token_type_hint:"refresh_token"});
      const res=await network(endpoint,{method:"POST",body:data});
      if(!res.ok) throw Error();
    } catch {notice="Signed out on this device. Open ChatGPT Settings to confirm or revoke Story Review’s access.";}
  }
  return {begin,finish,status,review,discoverModels,disconnect};
}
