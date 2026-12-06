import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { authorized, isEntryPoint, readBytes, sendJson, serviceToken } from "../runtime.mjs";

// The fixture represents the publisher's authenticated first-party service.
// A 403 is its decision about this reader; a 401 means the adapter's own key failed.
export async function createFixtureSource(token) {
  serviceToken(token);
  const editions = JSON.parse(await readFile(new URL("../fixtures/published-records.json",import.meta.url),"utf8"));
  return createServer(async (req,res) => {
    if (!authorized(req.headers.authorization,token)) return sendJson(res,401,{});
    const match = /^\/api\/stories\/([a-z0-9-]+)$/.exec(req.url);
    if (!match || req.method !== "POST") return sendJson(res,404,{});
    let input;
    try { input = JSON.parse((await readBytes(req,8192)).toString("utf8")); }
    catch { return sendJson(res,400,{}); }
    if (input.principal?.authority !== "google" || input.principal.subject !== "demo-editor") return sendJson(res,403,{});
    const id = match[1];
    if (id === "withdrawn") return sendJson(res,410,{});
    if (id === "outage") return sendJson(res,503,{});
    if (!Object.hasOwn(editions,id)) return sendJson(res,404,{});
    return sendJson(res,200,editions[id]);
  });
}

if (isEntryPoint(import.meta.url)) {
  const port = Number(process.env.PORT ?? "8789");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Set PORT to a valid port number.");
  const source = await createFixtureSource(process.env.PUBLISHER_SOURCE_TOKEN);
  source.listen(port,"127.0.0.1",() => console.log("Fictional publisher listening on port "+source.address().port));
}
