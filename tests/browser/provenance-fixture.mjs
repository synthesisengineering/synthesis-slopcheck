import {createServer} from "node:http";
import {once} from "node:events";
import {createInterface} from "node:readline";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {chromium} from "playwright-core";
import assert from "node:assert/strict";
import {libraryTrial} from "../../library-reading.mjs";

export const origin="https://desk.example.org";
export async function localFixture(t,env={},preload) {
  const modelInputs=[],issuerInputs=[];
  const mock=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req) chunks.push(chunk);
    const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.setHeader("Content-Type","application/json");
    if(req.url==="/api/chat") {modelInputs.push(input);res.end(JSON.stringify({message:{content:JSON.stringify(libraryTrial.reply)}}));}
    else if(req.url==="/verdict") {issuerInputs.push(input);res.end(JSON.stringify({watermarked:"true",watermarked_reason:"Issuer-contract fixture."}));}
    else {res.statusCode=404;res.end("{}");}
  });
  mock.listen(0,"127.0.0.1");await once(mock,"listening");
  const mockUrl="http://127.0.0.1:"+mock.address().port;
  t.after(()=>new Promise(resolve=>{mock.close(resolve);mock.closeAllConnections();}));
  const args=preload?["--import",preload]:[];
  const child=spawn(process.execPath,[...args,fileURLToPath(new URL("../../hosting/server.mjs",import.meta.url))],{
    env:{PATH:process.env.PATH,PORT:"0",STORY_REVIEW_LOCAL_MODEL:"fixture",STORY_REVIEW_OLLAMA_URL:mockUrl,
      STORY_REVIEW_TEST_ISSUER_RECEIVER:mockUrl+"/verdict",...env},stdio:["ignore","pipe","pipe"]});
  let errors="";child.stderr.on("data",buf=>{errors+=buf;});
  t.after(()=>{child.kill();});
  const lines=createInterface({input:child.stdout}),{value}=await lines[Symbol.asyncIterator]().next();lines.close();
  const port=/listening on port (\d+)/.exec(value||"")?.[1];assert.ok(port,errors);
  const server="http://127.0.0.1:"+port;
  const browser=await chromium.launch();t.after(()=>browser.close());
  async function visit(cookie="",viewport={width:1200,height:850}) {
    const page=await browser.newPage({viewport});
    page.setDefaultTimeout(10000);
    const requests=[];
    // Each response comes from the actual server. Model an HTTPS ingress with a disposable signed login.
    await page.route("**/*",async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin) return route.abort();
      const headers={...request.headers()};delete headers.host;
      if(cookie) headers.cookie=cookie;
      requests.push({method:request.method(),path:url.pathname,body:request.postDataBuffer()});
      const answer=await fetch(server+url.pathname+url.search,{headers,method:request.method(),body:request.postDataBuffer()??undefined,redirect:"manual"});
      const replyHeaders=Object.fromEntries(answer.headers);
      for(const key of ["content-length","transfer-encoding","content-encoding"]) delete replyHeaders[key];
      await route.fulfill({status:answer.status,headers:replyHeaders,body:Buffer.from(await answer.arrayBuffer())});
    });
    return {page,requests};
  }
  return {server,visit,modelInputs,issuerInputs};
}
