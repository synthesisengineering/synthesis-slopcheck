import { installationSettings } from "../../hosting/installation-settings.mjs";
import { isEntryPoint, readBytes, serviceToken, startExample } from "../runtime.mjs";

const publication = "https://news.example.org";

// This publisher identifies an edition by its exact story path.
function storyId(address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (url.origin !== publication || url.username || url.password || url.search) return null;
  return /^\/stories\/([a-z0-9-]+)\/?$/.exec(url.pathname)?.[1] ?? null;
}

function serviceOrigin(value) {
  const url = new URL(value);
  const local = url.protocol === "http:" && ["127.0.0.1","[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/") throw new Error("Set a fixed HTTPS source origin or a loopback fixture.");
  return url;
}

export function createStarterResolver({origin,token,fetchSource=fetch}) {
  const source = serviceOrigin(origin);
  serviceToken(token);
  return async function resolve(request,signal) {
    const id = storyId(request.url);
    if (!id) return {status:"not_found"};
    const upstream = await fetchSource(new URL("/api/stories/"+id,source),{
      method:"POST",redirect:"manual",signal,
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
      body:JSON.stringify({principal:request.principal})
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      if (upstream.status === 404) return {status:"not_found"};
      if (upstream.status === 410) return {status:"withdrawn"};
      if (upstream.status === 403) return {status:"denied"};
      return {status:"unavailable"};
    }
    const item = JSON.parse((await readBytes(upstream.body,1024*1024)).toString("utf8"));
    if (item.id !== id || !Array.isArray(item.copy) || !Array.isArray(item.licensedReviewers)) {
      return {status:"unavailable"};
    }
    const article = {canonicalUrl:publication+"/stories/"+id,sourceId:id,revision:item.revision,title:item.headline,
      publication:"Example Gazette",edition:item.edition,byline:item.credit,completeness:item.scope,
      blocks:item.copy.map(([kind,text])=>({kind,text}))};
    if (item.links?.length) article.links = item.links;
    if (item.omissions?.length) article.missing = item.omissions;
    return {status:"ok",article,rights:{reviewers:item.licensedReviewers}};
  };
}

if (isEntryPoint(import.meta.url)) {
  if (installationSettings(process.env).STORY_REVIEW_SOURCE_CALLER_TOKEN === process.env.PUBLISHER_SOURCE_TOKEN) {
    throw new Error("Use separate credentials for the caller and the publisher source.");
  }
  startExample(createStarterResolver({origin:process.env.PUBLISHER_SOURCE_ORIGIN,token:process.env.PUBLISHER_SOURCE_TOKEN}));
}
