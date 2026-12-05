import {readArticle, articleRequest, axes} from "../article-review.mjs";
import {inputDigest, reviewInput, serializeReview} from "../review-contract.mjs";
import {editorialRecord} from "../writer-review.mjs";
import {sponsoredReview} from "../hosting/sponsored-review.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {extractArticle} from "../article-input/extract.mjs";
import {previewArticle, checkedUrl, isPublicAddress, readBounded} from "../article-input/import.mjs";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import * as capture from "../page-capture.mjs";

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
  const bookmark = capture.editorBookmark("https://desk.example.org/review/openai/?from=compare#old");
  vm.runInNewContext(decodeURIComponent(bookmark.slice("javascript:".length)),{window:browser,URL,crypto,Uint8Array});
  assert.equal(address.split("#")[0],"https://desk.example.org/review/openai/");
  assert.ok(address.includes("#capture="));
  assert.ok(!address.includes("LAST"));
  const origin = new URL(address).origin, ready = address.split("=")[1];
  message({origin:"https://elsewhere.example",source:child,data:{ready}});
  assert.equal(received.length,0);
  message({origin,source:{},data:{ready}});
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

test("published components retain readable material and point to what still needs inspection", () => {
  const preview = extractArticle(content.replace("<blockquote>", `
    <iframe title="The librarian opens the boxes" src="https://www.youtube.com/embed/example"></iframe>
    <figure><img src="/desk.jpg" alt="The issue desk"><figcaption>A visitor signs the book.</figcaption></figure>
    <form class="reader-poll"><fieldset><legend>Which evening would you visit?</legend>
      <label><input type="radio" name="day">Thursday</label><label><input type="radio" name="day">Friday</label>
      <span hidden>Unreleased tally</span></fieldset></form>
    <table><caption>Door counts</caption><tr><th>Night</th><th>Entries</th></tr>
      <tr><td>Thursday</td><td>24</td></tr></table>
    <div class="reader-quiz"><p>When does the desk close?</p><button>At six</button><script>Secret answer</script></div>
    <canvas aria-label="Design a reading room"></canvas><a href="/reader-kit">Volunteer toolkit</a>
    <aside><iframe title="Advertisement"></iframe></aside><blockquote>`),address);
  const parts = preview.coverage.components;
  assert.deepEqual(parts.map(item=>item.kind),["video","image","poll","table","quiz","interactive","tool"]);
  assert.equal(parts[0].near,start);
  assert.match(parts[1].text,/A visitor signs the book/);
  assert.match(parts[2].text,/Which evening.*Thursday.*Friday/s);
  assert.match(parts[3].text,/Night \| Entries\nThursday \| 24/);
  assert.match(parts[4].text,/At six/);
  assert.doesNotMatch(JSON.stringify(preview),/Unreleased tally|Secret answer|Advertisement/);
  assert.ok(preview.text.endsWith(end));
  assert.equal(extractArticle(content,address).coverage,undefined);
});
test("captions enter the numbered draft once and article landmarks are optional", () => {
  const html = content.replace("<main>","<div>").replace("</main>","</div>").replace("<article>","<div>").replace("</article>","</div>")
    .replace("<blockquote>",'<figure><img src="/entrance" alt="A ramp"><figcaption>A volunteer waits by the return slot.</figcaption></figure><blockquote>');
  const preview = extractArticle(html,address);
  assert.equal(preview.coverage.components[0].kind,"image");
  assert.equal(preview.text.match(/Photo caption: A volunteer waits by the return slot\./g)?.length,1);
  assert.ok(preview.text.indexOf("Photo caption:") > preview.text.indexOf(start));
  assert.ok(preview.text.indexOf("Photo caption:") < preview.text.indexOf(quote));
});
test("the saved bookmark opens the original public installation before sending a link", () => {
  let opened, ready;
  const messages=[];
  const child={postMessage:(data,origin)=>messages.push({data,origin})};
  const browser={getSelection:()=>"",location:{href:address},open:target=>{opened=target;return child;},
    addEventListener:(_,fn)=>{ready=fn;},removeEventListener(){},setTimeout:()=>1,clearTimeout(){}};
  const editor="https://tools.synthesiswriting.org/slopcheck/";
  vm.runInNewContext(decodeURIComponent(capture.editorBookmark(editor).slice(11)),{window:browser,URL,crypto,Uint8Array});
  assert.equal(opened.split("#")[0],editor);
  assert.equal(messages.length,0);
  const target=new URL(editor).origin;
  ready({source:child,origin:target,data:{ready:opened.split("=")[1]}});
  assert.deepEqual([messages[0].data.kind,messages[0].data.value,messages[0].origin],["url",address,target]);
});

test("the imported page, its limitations and an editor's results sheet remain distinct through review and copy", async () => {
  const {pollStory,pollReport,pollClaim} = await import("./interactive-feature.mjs");
  const preview = extractArticle(pollStory,"https://news.example.org/bus");
  const input = {draft:preview.text,genre:"Report",source:pollReport,coverage:preview.coverage};
  const recorded = () => {
    const reading = {genre:"Report",findings:[]};
    const ids = axes.map(axis=>axis.id);
    reading.profile = ids.map(id=>({id,rating:"Strong",paragraph:2,quote:pollClaim,reason:"The result identifies the winning service."}));
    reading.facts = [{kind:"supported",paragraph:2,quote:pollClaim,reason:"Thirty of fifty votes went to evening service.",
      evidence:{paragraph:1,quote:"30 of 50 votes (60 percent)"}}];
    return JSON.stringify(reading);
  };
  let job;
  const response = await sponsoredReview(new Request("https://desk.example/api/review",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}),{generate:async request=>{job=request;return recorded();},reserve:async()=>true});
  assert.equal(response.status,200);
  const prompt = JSON.parse(job.userPrompt);
  assert.match(prompt.publishedPage.components[0].text,/Which service.*Evening service.*Morning service/);
  assert.doesNotMatch(JSON.stringify(prompt.publishedPage),/30 of 50/);
  assert.equal(prompt.source.name,pollReport.name);
  const {text} = await response.json();
  const reading = await readArticle(input,async()=>text);
  assert.equal(reading.profile.length,5);
  assert.match(reading.profile[0].componentScope,/Voting and live results/);
  assert.equal(reading.facts[0].evidence.name,pollReport.name);
  assert.equal(reading.coverage.components.length,1);
  const portable = await serializeReview({...input,draftId:"bus"},reading,{model:"fixed reviewer",provider:"test"});
  assert.deepEqual(portable.coverage,input.coverage);
  assert.match(portable.factCheck.claims[0].componentScope,/Which service/);
  assert.match(editorialRecord(reading).findings[0].componentScope,/Voting/);
  const without = {...input};delete without.coverage;
  assert.notEqual(await inputDigest(input),await inputDigest(without));
  assert.equal(JSON.parse(articleRequest(without).userPrompt).publishedPage,undefined);
  const plain = await readArticle(without,async()=>text);
  assert.match(plain.profile[0].componentScope,/submitted words refer to material/);
  assert.throws(()=>reviewInput({...input,draftId:"bad",coverage:{components:[{kind:"embed"}],additional:0}}));
  assert.throws(()=>reviewInput({...input,draftId:"large",draft:"x".repeat(47900)}),/48,000/);
});
