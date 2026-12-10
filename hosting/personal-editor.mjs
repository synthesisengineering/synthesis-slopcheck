import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {homedir} from "node:os";
import {join} from "node:path";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {Readable} from "node:stream";
import {articleRequest,articleCharacterLimit} from "../article-review.mjs";
import {readArticleInput} from "./sponsored-review.mjs";
import {publicEditorAssets} from "./public-editor-assets.mjs";
import {AccountError,chatgptAccount,registrationStore} from "./chatgpt-account.mjs";

const root = new URL("../",import.meta.url);
const text = (message,status=200) => new Response(message,{status,headers:{"Content-Type":"text/plain; charset=utf-8"}});
const json = (object,status=200) => Response.json(object,{status});
const secret = () => randomBytes(32).toString("base64url");

function signInPage(title, message, status, showLaunchButton = false) {
  const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const form = showLaunchButton ? '<form method="post"><button type="submit">Open Story Review</button></form>' : "";
  const body = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} | Synthesis Story Review</title>
<style>body{font:1.1rem/1.55 system-ui,sans-serif;color:#18382c;background:#fafaf7}main{max-width:36rem;margin:12vh auto;padding:1.25rem}h1{font:600 2rem/1.2 Georgia,serif}button{font:inherit;padding:.55em 1em;color:white;background:#275c42;border:0;border-radius:.25em;cursor:pointer}</style>
<main><p>Synthesis Story Review</p><h1>${escape(title)}</h1><p>${escape(message)}</p>${form}</main></html>`;
  const headers = {"Content-Type":"text/html; charset=utf-8"};
  if (showLaunchButton) headers["Referrer-Policy"] = "strict-origin";
  return new Response(body, {status, headers});
}

export async function personalEditor(account, {port=0}={}) {
  let launch = secret();
  let lastSignInPage;
  const sessionSecret = secret(), assets = new Set(publicEditorAssets);
  const headersFile = await readFile(new URL("_headers",root),"utf8");
  const policy=headersFile.split("\n").find(l=>l.includes("Content-Security-Policy:")).split("Policy: ")[1];
  const server = createServer(async (req,res) => {
    const send = async response => {
      res.writeHead(response.status,{"Cache-Control":"no-store","Referrer-Policy":"no-referrer",
        "X-Content-Type-Options":"nosniff","Content-Security-Policy":policy,...Object.fromEntries(response.headers)});
      res.end(Buffer.from(await response.arrayBuffer()));
    };
    try {
      const port = server.address().port;
      const host = "127.0.0.1:" + port;
      // Browsers share cookies across ports. Each running editor owns its session.
      const cookie = "story_review_personal_" + port + "=" + sessionSecret;
      if(req.headers.host!==host) return await send(text("Open the local address printed by Story Review.",403));
      const origin="http://"+host, url=new URL(req.url,origin);
      if(url.origin!==origin) return await send(text("Unknown address.",400));
      const path=url.pathname;
      const inEditor = (req.headers.cookie ?? "").split(/;\s*/).includes(cookie);
      if (path.startsWith("/start/")) {
        if (inEditor && req.method === "GET") return await send(new Response(null,{status:303,headers:{Location:"/"}}));
        if (!launch || path !== "/start/" + launch)
          return await send(signInPage("This launch link is no longer active", "Return to the browser tab where you opened this editor. To open a new session, use a fresh link from Story Review on this Mac.", 403));
        if (req.method === "HEAD") return await send(new Response(null, {status:200}));
        if (req.method === "GET")
          return await send(signInPage("Open your local editor", "Open the editor in this browser to review a story with your ChatGPT plan.", 200, true));
        if (req.method !== "POST" || req.headers.origin !== origin)
          return await send(text("Open the editor from its launch page on this computer.",403));
        launch = null;
        return await send(new Response(null,{status:303,headers:{Location:"/","Set-Cookie":cookie+"; HttpOnly; SameSite=Strict; Path=/"}}));
      }
      if(path==="/auth/callback" && req.method==="GET") {
        let title, message, status = 200;
        try {
          await account.finish(url.searchParams);
          if (account.status().sharing) {
            title = "ChatGPT is connected";
            message = "Return to the Story Review tab with your draft. Choose your reviewer and select Review my draft.";
          } else {
            title = "Signed in with ChatGPT";
            message = "To review with your plan, return to your draft, choose Connect ChatGPT and allow plan usage.";
          }
        } catch (error) {
          title = "Sign-in needs another step";
          message = error instanceof AccountError ? error.message :
            "The editor could not verify this sign-in with OpenAI. Return to the tab with your draft and choose Connect ChatGPT again.";
          status = error instanceof AccountError ? error.status : 502;
        }
        // Keep callback parameters out of the page the reporter sees or reloads.
        lastSignInPage = {path:"/auth/result/" + secret(), title, message, status};
        return await send(new Response(null, {status:303, headers:{Location:lastSignInPage.path}}));
      }
      if(path.startsWith("/auth/result/") && req.method==="GET") {
        if (path !== lastSignInPage?.path)
          return await send(signInPage("Check your connection", "Return to the Story Review tab with your draft and choose Check connection.", 404));
        const {title, message, status} = lastSignInPage;
        return await send(signInPage(title, message, status));
      }
      if(!inEditor)
        return await send(text("Open the private launch link printed by Story Review on your computer.",403));
      if(req.method==="POST" && req.headers.origin!==origin) return await send(text("Use the local Story Review editor.",403));
      if(req.method==="GET" && path==="/healthz") return await send(json({ready:true}));
      if(req.method==="GET" && path==="/provenance-policy.json") return await send(json({schema:"slopcheck.provenance-policy/1",available:{}}));
      if(req.method==="GET" && path==="/involvement-profile.json") return await send(json(null));
      if(req.method==="GET" && path==="/api/review") return await send(json({provider:"OpenAI",installation:"personal-chatgpt",
        maxCharacters:articleCharacterLimit,siteKey:null,timeoutMs:180000,account:account.status()}));
      if(req.method==="POST" && path==="/api/account/connect") {
        const id=url.searchParams.get("registration");
        const authorization = account.begin(origin+"/auth/callback",id);
        return await send(json({url:authorization, pendingUntil:account.status().pendingUntil}));
      }
      if(req.method==="POST" && path==="/api/account/disconnect") {await account.disconnect();return await send(json(account.status()));}
      if(req.method==="POST" && path==="/api/account/models") {await account.discoverModels();return await send(json(account.status()));}
      if(req.method==="POST" && path==="/api/review") {
        if(req.headers["x-slopcheck-article-source"]!==undefined) return await send(text("Publisher editions require their installation’s authorized reviewer.",403));
        const controller=new AbortController();
        res.once("close",()=>{if(!res.writableEnded)controller.abort();});
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]);
        let input;
        try {input=await readArticleInput(new Request(url,{method:"POST",headers:req.headers,body:Readable.toWeb(req),duplex:"half",signal}));}
        catch(error){return await send(json({error:"Check the draft and named reporting records.",code:"personal_account"},error instanceof RangeError ? 413 : 400));}
        const model=req.headers["x-story-review-model"];
        const result=await account.review(model,articleRequest(input),signal);
        return await send(json({text:result,reviewer:{provider:"openai",model,settings:{interface:"ChatGPT plan"}}}));
      }
      if(req.method==="POST" && path==="/api/import") {
        const {importNodeArticle}=await import("../article-input/node.mjs"); await importNodeArticle(req,res); return;
      }
      if(req.method!=="GET" && req.method!=="HEAD") return await send(text("Unavailable.",405));
      const file=path==="/"?"index.html":path.slice(1);
      if(!assets.has(file)) return await send(text("Unknown page.",404));
      const ext=file.split(".").at(-1);
      const type={html:"text/html; charset=utf-8",mjs:"text/javascript",js:"text/javascript",json:"application/json",css:"text/css"}[ext]??"text/plain";
      const body=req.method==="HEAD"?null:await readFile(new URL(file,root));
      return await send(new Response(body,{headers:{"Content-Type":type}}));
    } catch(error) {
      if(res.headersSent || res.destroyed) return;
      const message=error instanceof AccountError?error.message:"Story Review could not finish this step. You can try again from the editor.";
      return await send(json({error:message,code:"personal_account"},error instanceof AccountError?error.status:502));
    }
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",resolve);});
  return {server,url:"http://127.0.0.1:"+server.address().port+"/start/"+launch};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const store=await registrationStore(join(homedir(),".synthesis-story-review","chatgpt"));
  const account=chatgptAccount(store);
  const {server,url}=await personalEditor(account);
  console.log("Open this private link on this computer to review with your ChatGPT account:\n"+url);
  const stop=async()=>{server.close();server.closeAllConnections();await account.disconnect();};
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
}
