import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { privateAdmissions } from "./private-usage.mjs";
import { readInstallation, renderInstallation, operatorFeedbackUrl } from "./installation.mjs";
import { sponsoredReview, providerSettings, maxCharacters, json, generateReading, reviewerIdentity } from "./sponsored-review.mjs";
import { publicReference } from "../involvement.mjs";
import { provenanceService } from "./provenance-service.mjs";
import { dailyLimit } from "./usage.mjs";

// Serve only public UI assets. Configuration, source records and host files are private.
const assets = new Set(["index.html","estimate.html","involvement.mjs","involvement-view.mjs","faq.html","about.html","tutorial.html","article-example.html","library-reading.mjs","quality-profile.html",
  "provenance.html","provenance.mjs","provenance-view.mjs",
  "style.css","learn.css","tutorial.mjs","footbridge-reading.mjs","app.js","article-review.mjs","article-edits.mjs","article-view.mjs",
  "writer-review.mjs","writer-view.mjs","reporting-intake.mjs","reporting-sources.mjs","game-listings.mjs","providers.js","model-api.mjs","editorial-rubric.json","editorial-report.mjs","LICENSE",
  "review-contract.mjs","compare.html","compare.mjs","compare.css","comparison-core.mjs","compare-transfer.mjs",
  "evaluation/library-pair.mjs","evaluation/recorded-pair.mjs","evaluation/recordings/library-before.json",
  "evaluation/recordings/library-after.json","developers.html","draft-intake.mjs","draft-links.mjs","page-capture.mjs","article-coverage.mjs","material-view.mjs"]);
const headersFile = await readFile(new URL("../_headers",import.meta.url),"utf8");
const headers = Object.fromEntries(headersFile.split("\n").filter(line=>line.startsWith("  ")).map(line=>{
  const at=line.indexOf(":"); return [line.slice(0,at).trim().toLowerCase(),line.slice(at+1).trim()];
}));
const feedbackUrl = operatorFeedbackUrl(process.env.SLOPCHECK_FEEDBACK_URL);
const localModel = process.env.SLOPCHECK_LOCAL_MODEL;
const settings = localModel ? {label:"the local model", provider:"ollama", model:localModel, revision:process.env.SLOPCHECK_REVIEW_REVISION, generate:async(job, signal)=>{
  const endpoint = new URL("/api/chat", process.env.SLOPCHECK_OLLAMA_URL || "http://127.0.0.1:11434");
  const result=await fetch(endpoint,{method:"POST",signal,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({model:localModel,stream:false,think:false,format:"json",options:{num_ctx:32768,num_predict:job.maxTokens,temperature:0},
      messages:[{role:"system",content:job.systemPrompt},{role:"user",content:job.userPrompt}]})});
  if (!result.ok) throw new Error("Local reading failed.");
  const text=(await result.json()).message?.content;
  if (!text) throw new Error("Empty local reading.");
  return text;
}} : providerSettings(process.env);
if (!localModel && (process.env.SLOPCHECK_HOST_ACCESS !== "private" || !settings?.key)) {
  throw new Error("Configure a private authenticated ingress, SLOPCHECK_HOST_ACCESS=private and a server provider key. For a local model, set SLOPCHECK_LOCAL_MODEL.");
}
const admissions = await privateAdmissions(process.env);
const installation = await readInstallation(process.env.SLOPCHECK_INSTALLATION_CONFIG);
const sources = process.env.SLOPCHECK_ARTICLE_SOURCES
  ? await (await import("./article-sources.mjs")).readArticleSources(process.env) : null;
let originReference = null;
if (process.env.SLOPCHECK_INVOLVEMENT_PROFILE) {
  try {
    const ref = JSON.parse(await readFile(process.env.SLOPCHECK_INVOLVEMENT_PROFILE,"utf8"));
    originReference=publicReference(ref);
  } catch { console.error("The optional drafting reference is unavailable."); }
}
const articleTimeout = dailyLimit(process.env.SLOPCHECK_REVIEW_TIMEOUT_MS ?? (localModel ? "300000" : "85000"));
if (!articleTimeout || articleTimeout > 3600000) throw new Error("Set an article review timeout of 1 to 3,600,000 milliseconds.");
const token = process.env.SLOPCHECK_API_TOKEN;
let machine, receipts;
if (token !== undefined) {
  if (token.trim() !== token || token.length < 32) throw new Error("Supply a service token of at least 32 characters.");
  const maxConcurrent = dailyLimit(process.env.SLOPCHECK_API_MAX_CONCURRENT ?? "4");
  const timeoutMs = dailyLimit(process.env.SLOPCHECK_API_TIMEOUT_MS ?? "85000");
  if (!maxConcurrent || !timeoutMs || timeoutMs > 2147483647) throw new Error("Supply positive whole numbers for machine concurrency and timeout.");
  const { openRequestStore } = await import("./request-store.mjs");
  const { machineService } = await import("./machine-api.mjs");
  receipts = await openRequestStore(process.env);
  machine = machineService({token, store:receipts, reserve:admissions.reserve, maxConcurrent, timeoutMs,
    reviewer:reviewerIdentity(settings),
    generate:(job,signal) => generateReading(settings,job,signal)});
}
const authConfigured=Object.keys(process.env).some(key=>key==="SLOPCHECK_IAP_AUDIENCE" || (key.startsWith("SLOPCHECK_AUTH_") && key!=="SLOPCHECK_AUTH_MODE"));
const auth=authConfigured || (process.env.SLOPCHECK_AUTH_MODE ?? "off")!=="off"
  ? (await import("./google-access.mjs")).googleAccess(process.env, {installation}) : null;
const provenance=provenanceService(process.env,{authenticated:auth?.mode==="google" || auth?.mode==="iap"});
let history, historyStore, historyConfig;
if (Object.keys(process.env).some(key=>key.startsWith("SLOPCHECK_HISTORY_"))) {
  historyConfig=(await import("./history-access.mjs")).historySettings(process.env);
  if (historyConfig) {
    historyStore=(await import("./saved-review-store.mjs")).openSavedReviewStore(historyConfig);
    try { await historyStore.ready(); await historyStore.prune(); }
    catch { throw new Error("Private history could not open its database. Check the connection, role and saved-review schema."); }
    history=(await import("./saved-reviews.mjs")).savedReviewService(historyConfig,historyStore);
    for (const file of ["saved-view.html","saved-reviews.mjs","saved-review.css"]) assets.add(file);
  }
}

async function send(res,response) {
  const outgoing={...headers,...Object.fromEntries(response.headers)};
  const cookies=response.headers.getSetCookie();
  if (cookies.length) outgoing["set-cookie"]=cookies;
  res.writeHead(response.status,outgoing);
  res.end(Buffer.from(await response.arrayBuffer()));
}

const server=createServer(async (req,res)=>{
  try {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    let response;
    if (auth && path!=="/healthz" && !(machine && path.startsWith("/v1/"))) {
      const isPage=path==="/" || (path.endsWith(".html") && assets.has(path.slice(1)));
      const decision=await auth.check(req,path,isPage);
      if (decision) return await send(res,decision);
      res.setHeader("Cache-Control","private, no-store");
    }
    if (path === "/api/import") {
      const { importNodeArticle } = await import("../article-input/node.mjs");
      await importNodeArticle(req,res,sources && ((story,signal)=>sources.preview(story,sourcePrincipal(req),signal)));
      return;
    }
    if (path === "/healthz") {
      const ready = await admissions.ready().catch(() => false) && (!receipts || await receipts.ready().catch(() => false))
        && (!historyStore || await historyStore.ready().catch(() => false));
      response = json({ready}, ready ? 200 : 503);
    }
    else if(path==="/provenance-policy.json" || path.startsWith("/api/provenance/")) {
      const controller=new AbortController();
      res.once("close",()=>{if(!res.writableEnded) controller.abort();});
      const body=["GET","HEAD"].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:"half"};
      response=await provenance(new Request(url,{method:req.method,headers:req.headers,signal:controller.signal,...body}),auth?.identity(req));
    }
    else if (history && (path==="/api/saved-reviews" || path.startsWith("/api/saved-reviews/"))) {
      const body=["GET","HEAD"].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:"half"};
      const request=new Request(url,{method:req.method,headers:req.headers,...body});
      response=await history.handle(request,auth.identity(req));
    }
    else if (path.startsWith("/v1/") && machine) {
      const controller = new AbortController();
      res.once("close",()=>{ if (!res.writableEnded) controller.abort(); });
      const body = ["GET","HEAD"].includes(req.method) ? {} : {body:Readable.toWeb(req),duplex:"half"};
      const request = new Request("http://localhost" + path,{method:req.method,headers:req.headers,...body,signal:controller.signal});
      response = await machine(request);
    }
    else if (path === "/involvement-profile.json" && req.method === "GET") {
      response=json(originReference);
    }
    else if (path === "/api/review" && req.method === "GET") {
      response = json({provider:settings.label,siteKey:null,maxCharacters,timeoutMs:articleTimeout,
        installation:"self-hosted",allowance:await admissions.allowance(),
        ...(sources?.enabled ? {publisherSources:{configured:true},reviewer:{provider:settings.provider,model:settings.model}} : {}),
        ...(feedbackUrl ? {feedbackUrl} : {}),
        ...(history ? {history:{enabled:true,retentionDays:historyConfig.retentionDays,allowFullSource:historyConfig.allowFullSource,
          ...(historyConfig.mode==="standalone"?{mode:"standalone"}:{})}} : {})});
    }
    else if (path === "/api/review" && req.method === "POST") {
      const controller = new AbortController();
      res.once("close",()=>{ if (!res.writableEnded) controller.abort(); });
      const request = new Request("http://localhost/api/review",{method:"POST",headers:req.headers,
        body:Readable.toWeb(req),duplex:"half",signal:controller.signal});
      response=await sponsoredReview(request,{...settings,reserve:admissions.reserve,timeoutMs:articleTimeout,
        ...(sources ? {authorizeSource:(receipt,reviewer,signal)=>sources.authorizeReview(receipt,sourcePrincipal(req),reviewer,signal)} : {}),
        ...(history ? {issueSaveReceipt:(input,text,reviewer)=>history.receipt(auth.identity(req),input,text,reviewer)} : {})});
    } else {
      const file = path === "/" ? "index.html" : path.slice(1);
      const logo = installation?.logo;
      if (!assets.has(file) && file !== logo?.file) response=json({error:"Page not found."},404);
      else if (!["HEAD","GET"].includes(req.method)) response=json({error:"Use GET."},405);
      else if (file === logo?.file) response=new Response(req.method === "HEAD" ? null : logo.bytes,{headers:{"Content-Type":logo.type}});
      else {
        const mime=file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : file.endsWith(".json") ? "application/json" : file.endsWith(".js") || file.endsWith(".mjs") ? "text/javascript" : "text/plain";
        let content=req.method==="HEAD"?null:await readFile(new URL("../"+file,import.meta.url));
        if (content && installation && file.endsWith(".html")) content=renderInstallation(content.toString("utf8"), installation);
        if (content && file==="index.html" && auth?.mode==="google") {
          content=content.toString("utf8").replace("</nav>",'<form action="/auth/logout" method="post"><button class="link-button" type="submit">Sign out</button></form></nav>');
        }
        response=new Response(content,{headers:{"Content-Type":mime+"; charset=utf-8"}});
      }
    }
    await send(res,response);
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
function sourcePrincipal(req) {
  const identity = auth?.identity(req);
  return identity ? {authority:auth.mode,subject:identity.subject} : null;
}

server.listen(Number(process.env.PORT || 8080), localModel ? "127.0.0.1" : "0.0.0.0", () => {
  console.log("SlopCheck is listening on port " + server.address().port);
});
