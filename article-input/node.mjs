import http from "node:http";
import https from "node:https";
import {lookup} from "node:dns/promises";
import {Readable} from "node:stream";
import {importResponse, isPublicAddress, pageHeaders} from "./import.mjs";
import {ImportProblem} from "./errors.mjs";

async function fetchPublic(url, signal) {
  signal.throwIfAborted();
  let cancelLookup;
  const aborted = new Promise((_,reject) => {
    cancelLookup = () => reject(signal.reason);
    signal.addEventListener("abort",cancelLookup,{once:true});
  });
  let addresses;
  try { addresses = await Promise.race([lookup(url.hostname,{all:true,verbatim:true}),aborted]); }
  finally { signal.removeEventListener("abort",cancelLookup); }
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) {
    throw new ImportProblem("invalid_link",400,"This link does not point to a public publisher. Paste the article or select a passage.");
  }
  signal.throwIfAborted();
  // Keep the original hostname for TLS and Host, and connect only to a checked address.
  const client = url.protocol === "https:" ? https : http;
  const address = addresses.find(item => item.family === 4) || addresses[0];
  return new Promise((resolve,reject) => {
    const connection = client.get(url,{signal,agent:false,family:address.family,autoSelectFamily:false,
      headers:{...pageHeaders,"Accept-Encoding":"identity"},
      lookup(_host,options,callback) {
        if (options.all) callback(null,[address]);
        else callback(null,address.address,address.family);
      }}, response => {
        const headers = new Headers();
        for (const [key,val] of Object.entries(response.headers)) if (val != null) headers.set(key,String(val));
        const code = response.statusCode;
        if ([204,205,304].includes(code)) { response.resume(); resolve(new Response(null,{status:code,headers})); }
        else resolve(new Response(Readable.toWeb(response),{status:code,headers}));
    });
    connection.on("error",reject);
  });
}

export async function importNodeArticle(req,res,resolvePublisher) {
  const controller = new AbortController();
  res.once("close",()=>{ if (!res.writableEnded) controller.abort(); });
  const body = ["GET","HEAD"].includes(req.method) ? {} : {body:Readable.toWeb(req),duplex:"half"};
  const request = new Request("http://localhost/api/import",{method:req.method,headers:req.headers,...body,signal:controller.signal});
  const result = await importResponse(request,fetchPublic,undefined,resolvePublisher);
  res.writeHead(result.status,Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
}
