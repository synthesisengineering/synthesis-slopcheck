import { installationSettings } from "../hosting/installation-settings.mjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { resolve as absolute } from "node:path";
import { pathToFileURL } from "node:url";
import { validSourceRequest, validSourceResult } from "../hosting/article-source-protocol.mjs";

export const adapterVersion = "1.0.0";
export const operationPath = "/v1/articles/resolve";
const envelope = {version:1, adapterVersion};

export function isEntryPoint(moduleUrl) {
  return Boolean(process.argv[1]) && pathToFileURL(absolute(process.argv[1])).href === moduleUrl;
}

export function serviceToken(value) {
  if (typeof value !== "string" || value.length < 32 || value.length > 4096 || /\s/u.test(value)) {
    throw new Error("Set a separate service credential of at least 32 characters.");
  }
  return value;
}

export function authorized(header,token) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const digest = value => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header.slice(7)),digest(token));
}

export async function readBytes(stream,limit) {
  if (!stream) throw new Error("Expected a response body.");
  const buffers = [];
  let size = 0;
  for await (const value of stream) {
    const buffer = Buffer.from(value);
    size += buffer.length;
    if (size > limit) throw new Error("Body exceeds the size limit.");
    buffers.push(buffer);
  }
  return Buffer.concat(buffers,size);
}

export function sendJson(res,status,body) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff"});
  res.end(JSON.stringify(body));
}

export function createAdapterServer({token,resolve}) {
  serviceToken(token);
  return createServer(async (req,res) => {
    if (req.url !== operationPath) return sendJson(res,404,{error:"Operation not found."});
    if (req.method !== "POST") return sendJson(res,405,{error:"Use POST."});
    if (!authorized(req.headers.authorization,token)) return sendJson(res,401,{error:"Service authentication required."});
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return sendJson(res,415,{error:"Send JSON."});
    }
    let request;
    try {
      request = JSON.parse((await readBytes(req,16384)).toString("utf8"));
    } catch {
      return sendJson(res,400,{error:"Invalid request."});
    }
    if (!validSourceRequest(request) || request.adapterVersion !== adapterVersion) {
      return sendJson(res,400,{error:"Check the request format and pinned adapter version."});
    }
    const controller = new AbortController();
    res.once("close",() => { if (!res.writableEnded) controller.abort(); });
    try {
      let result = {...envelope, ...await resolve(request,AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]))};
      if (!validSourceResult(result) || result.adapterVersion !== adapterVersion) throw new Error("Invalid source result.");
      if (result.status === "ok" && request.purpose === "review") {
        const allowed = result.rights.reviewers.some(({provider,model}) =>
          provider === request.reviewer.provider && (model === "*" || model === request.reviewer.model));
        if (!allowed) result = {...envelope,status:"denied"};
      }
      sendJson(res,200,result);
    } catch {
      if (!res.destroyed) sendJson(res,200,{...envelope,status:"unavailable"});
    }
  });
}

export function startExample(handler) {
  const port = Number(process.env.PORT ?? "8788");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Set PORT to a valid port number.");
  const server = createAdapterServer({token:installationSettings(process.env).STORY_REVIEW_SOURCE_CALLER_TOKEN,resolve:handler});
  server.listen(port,process.env.ADAPTER_BIND_HOST || "127.0.0.1",() =>
    process.stdout.write("Article source listening on port "+server.address().port+"\n"));
}
