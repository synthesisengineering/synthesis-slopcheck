import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { privateAdmissions } from "./private-usage.mjs";
import { sponsoredReview, providerSettings, maxCharacters, json } from "./sponsored-review.mjs";

// Serve only public UI assets. Configuration, source records and host files are private.
const assets = new Set(["index.html","faq.html","about.html","tutorial.html","article-example.html","library-reading.mjs","quality-profile.html",
  "style.css","learn.css","tutorial.mjs","footbridge-reading.mjs","app.js","article-review.mjs","article-view.mjs",
  "writer-review.mjs","writer-view.mjs","providers.js","model-api.mjs","passes.js","orchestrator.js","LICENSE"]);
const headersFile = await readFile(new URL("../_headers",import.meta.url),"utf8");
const headers = Object.fromEntries(headersFile.split("\n").filter(line=>line.startsWith("  ")).map(line=>{
  const at=line.indexOf(":"); return [line.slice(0,at).trim(),line.slice(at+1).trim()];
}));
const localModel = process.env.SLOPCHECK_LOCAL_MODEL;
const settings = localModel ? {label:"the local model", generate:async(job, signal)=>{
  const result=await fetch("http://127.0.0.1:11434/api/chat",{method:"POST",signal,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({model:localModel,stream:false,think:false,format:"json",options:{num_ctx:32768,temperature:0},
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
const server=createServer(async (req,res)=>{
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    let response;
    if (path === "/healthz") {
      const ready = await admissions.ready().catch(() => false);
      response = json({ready}, ready ? 200 : 503);
    }
    else if (path === "/api/review" && req.method === "GET") response = json({provider:settings.label,siteKey:null,maxCharacters});
    else if (path === "/api/review" && req.method === "POST") {
      const controller = new AbortController();
      res.once("close",()=>{ if (!res.writableEnded) controller.abort(); });
      const request = new Request("http://localhost/api/review",{method:"POST",headers:req.headers,
        body:Readable.toWeb(req),duplex:"half",signal:controller.signal});
      response=await sponsoredReview(request,{...settings,reserve:admissions.reserve});
    } else {
      const file = path === "/" ? "index.html" : path.slice(1);
      if (!assets.has(file)) response=json({error:"Page not found."},404);
      else if (!["HEAD","GET"].includes(req.method)) response=json({error:"Use GET."},405);
      else {
        const mime=file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : file.endsWith(".js") || file.endsWith(".mjs") ? "text/javascript" : "text/plain";
        response=new Response(req.method==="HEAD"?null:await readFile(new URL("../"+file,import.meta.url)),{headers:{"Content-Type":mime+"; charset=utf-8"}});
      }
    }
    res.writeHead(response.status,{...headers,...Object.fromEntries(response.headers)});
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
server.listen(Number(process.env.PORT || 8080), localModel ? "127.0.0.1" : "0.0.0.0", () => {
  console.log("SlopCheck is listening on port " + server.address().port);
});
