import test from "node:test";
import assert from "node:assert/strict";
import {extractArticle} from "../article-input/extract.mjs";
import {previewArticle, checkedUrl, isPublicAddress, readBounded} from "../article-input/import.mjs";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import {captureFromPublisher} from "../page-capture.mjs";

const address = "https://news.example.org/library";
const start = "The library counted entries over two Thursday evenings.";
const quote = "“The same person can enter twice,” the clerk said.";
const end = "Before locking the door, the librarian put the brass key in her cardigan pocket.";
const content = `<!doctype html><html><head><title>Thursday after six</title><meta property="og:site_name" content="Example Gazette"></head><body><nav>Section directory. Newsletter. Subscribe.</nav><main><h1>Thursday after six</h1><p class="standfirst">A six-week trial gives readers two more hours.</p><article><p>${start}</p><blockquote><p>${quote}</p></blockquote><h2>The closing shift</h2><p>${end}</p></article></main><footer>Weather and advertising</footer></body></html>`;
const response = (body=content, options={}) => new Response(body,{headers:{"Content-Type":"text/html; charset=utf-8"},...options});

test("preview retains the real story, introduction, section break, quoted attribution and ending", () => {
  const preview = extractArticle(content,address);
  assert.equal(preview.title,"Thursday after six");
  assert.equal(preview.site,"Example Gazette");
  assert.ok(preview.text.indexOf(start) < preview.text.indexOf(quote));
  assert.ok(preview.text.includes("A six-week trial"));
  assert.match(preview.text,/\n\nThe closing shift\n\n/);
  assert.ok(preview.text.endsWith(end));
  assert.doesNotMatch(preview.text,/Section directory|Weather and advertising/);
});

test("no hidden truncation for a long feature and no import of marked restricted material", () => {
  const extra = Array.from({length:160},(_,i)=>`<p>Paragraph ${i} records another visit to the reading room and the reason for it.</p>`).join("");
  assert.ok(extractArticle(content.replace("<blockquote>",extra+"<blockquote>"),address).text.endsWith(end));
  const locked = content.replace("</head>",'<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script></head>');
  assert.throws(()=>extractArticle(locked,address),/selection|paste/i);
  assert.throws(()=>extractArticle("<html><body><main>Sign in to continue</main></body></html>",address),/article|selection|paste/i);
  assert.match(extractArticle(content.replace("</head>",'<link rel="next" href="/page-2"></head>'),address).warning,/page|part/i);
});

test("a redirect is checked anew, with a time and byte bound, and no provider is involved", async () => {
  const hops=[];
  const item=await previewArticle(address,async (url,signal)=>{
    assert.ok(signal instanceof AbortSignal);
    hops.push(url.href);
    return hops.length===1?response(null,{status:301,headers:{Location:"/published"}}):response();
  });
  assert.deepEqual(hops,[address,"https://news.example.org/published"]);
  assert.equal(item.url,hops[1]);
  assert.ok(item.text.endsWith(end));
  assert.throws(()=>checkedUrl("file:///article.txt"));
  assert.throws(()=>checkedUrl("http://localhost/story"));
  assert.throws(()=>checkedUrl("https://user:pass@news.example.org/story"));
  assert.equal(isPublicAddress("127.0.0.1"),false);
  assert.equal(isPublicAddress("::1"),false);
  assert.equal(isPublicAddress("8.8.8.8"),true);
  await assert.rejects(readBounded(response("123456").body,5),/large/i);
});

test("bookmark and extension send a full selection without putting its words in the opened address", async () => {
  const selected = start.repeat(240) + " LAST WORD";
  const received = [];
  const child = {postMessage:(packet,origin)=>received.push({packet,origin})};
  let address, message;
  const browser = {getSelection:()=>selected,location:{href:"https://news.example.org/library"},
    open:url=>{ address=url; return child; },setTimeout:()=>1,clearTimeout(){},
    addEventListener:(_,handler)=>{message=handler;},removeEventListener(){}};
  vm.runInNewContext("("+captureFromPublisher.toString()+")()",{window:browser,URL,crypto,Uint8Array});
  assert.ok(address.includes("#capture="));
  assert.ok(!address.includes("LAST"));
  const origin = new URL(address).origin, ready = address.split("=")[1];
  message({origin:"https://elsewhere.example",source:child,data:{ready}});
  assert.equal(received.length,0);
  message({origin,source:child,data:{ready}});
  assert.equal(received[0].packet.value,selected);
  assert.equal(received[0].origin,origin);
  const {sendToEditor} = await import("../extensions/chrome/capture.mjs");
  const calls=[];
  const extension = {tabs:{create:async ({url})=>{ calls.push(url); return {id:2,status:"complete"}; }},
    scripting:{executeScript:async options=>{calls.push(options.args);return [{result:true}];}}};
  await sendToEditor(selected,extension);
  assert.equal(calls[0],"https://tools.synthesiswriting.org/slopcheck/");
  assert.deepEqual(calls[1],[selected,"https://tools.synthesiswriting.org/slopcheck/"]);
  const manifest = JSON.parse(await readFile(new URL("../extensions/chrome/manifest.json",import.meta.url)));
  assert.ok(!manifest.permissions.includes("storage"));
});
