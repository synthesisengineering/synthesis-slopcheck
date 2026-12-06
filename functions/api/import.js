import {importResponse, pageHeaders} from "../../article-input/import.mjs";
import {verifyTurnstile} from "./hosted/_lib/turnstile.js";

export async function onRequest({request,env}) {
  if (!env.TURNSTILE_SECRET_KEY) return Response.json({
    code:"browser_check",error:"The browser check is unavailable. Synthesis Story Review did not request the article."
  },{status:503});
  // Workerd's default internet service restricts connections to public destinations.
  // Deliberately use global fetch; never attach a VPC or an authenticated service binding here.
  const fetchPublic = (url,signal) => fetch(url,{headers:pageHeaders,redirect:"manual",signal,credentials:"omit"});
  return importResponse(request,fetchPublic,async req => (await verifyTurnstile(
    req.headers.get("X-Turnstile-Token"),env.TURNSTILE_SECRET_KEY,req.headers.get("CF-Connecting-IP")
  )).ok);
}
