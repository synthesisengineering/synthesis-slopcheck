import {readArticle, articleRequest, axes} from "../article-review.mjs";
import {inputDigest, reviewInput, serializeReview} from "../review-contract.mjs";
import {editorialRecord} from "../writer-review.mjs";
import {sponsoredReview} from "../hosting/sponsored-review.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {onRequest as pagesPreview} from "../functions/api/import.js";
import {extractArticle} from "../article-input/extract.mjs";
import {libraryStory} from "../library-reading.mjs";

import {importResponse, previewArticle, checkedUrl, isPublicAddress, readBounded} from "../article-input/import.mjs";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
import * as capture from "../page-capture.mjs";
import {boardVote, choiceNote, ferryInvitation, ferryPage, ferryQuestion, sidebarEnding, sidebarIntro, sidebarPage, timetablePage} from "./interactive-feature.mjs";
import {components, componentReference, passageScope} from "../article-coverage.mjs";
import {postCredit, postFrame, postWording, quotedPost, socialPostPage} from "./interactive-feature.mjs";

test("an embedded post keeps the printed wording and attribution through the review request", () => {
  const html = socialPostPage(quotedPost(postWording));
  const preview = extractArticle(html,address);
  assert.deepEqual(preview.coverage?.components.map(item=>item.kind),["post"]);
  const [post] = preview.coverage.components;
  assert.equal(post.text,postWording);
  assert.equal(post.label,postCredit);
  for (const words of [postWording, postCredit, "A separate witness saw the gatekeeper."]) {
    assert.equal(preview.text.split(words).length,2,words);
  }
  const input = reviewInput({draftId:"river",draft:preview.text,coverage:preview.coverage});
  assert.deepEqual(JSON.parse(articleRequest(input).userPrompt).publishedPage.components,[post]);
  const reference = "The embedded post below appeared on Sunday.";
  assert.match(passageScope(reference,preview.coverage),/original post/i);
  assert.equal(componentReference("The post office opens below the station.",preview.coverage),undefined);
  assert.equal(componentReference("This week the guide explains how to embed a Bluesky post.",preview.coverage),undefined);
});

test("an embedded post can have only a credit, an empty placeholder or a frame", () => {
  for (const [markup,label] of [
    [quotedPost(""),postCredit],
    ['<blockquote data-bluesky-uri="at://river.example/app.bsky.feed.post/abc"><span hidden>Hidden words</span></blockquote>',""],
    ['<blockquote class="bluesky-embed"><a href="https://bsky.app/profile/river.example/post/abc">View on Bluesky</a></blockquote>',"View on Bluesky"],
    ['<blockquote class="bluesky-embed"><cite>River desk, Sunday edition</cite></blockquote>',"River desk, Sunday edition"],
    [postFrame,"River desk post"]
  ]) {
    const preview = extractArticle(socialPostPage(markup),address);
    assert.deepEqual(preview.coverage?.components.map(item=>item.kind),["post"]);
    const [post] = preview.coverage.components;
    assert.equal(post.text,"");
    assert.equal(post.label,label);
    if (label === postCredit) assert.ok(preview.text.includes(postCredit));
    assert.doesNotMatch(preview.text,/Hidden words/);
    assert.match(passageScope("The embedded post below appeared on Sunday.",preview.coverage),/no post text/i);
  }
});

test("a post with its own frame is counted once and keeps its separately described image", () => {
  const block = quotedPost(postWording).replace("</blockquote>",postFrame + '<img alt="The painted gate."></blockquote>');
  const preview = extractArticle(socialPostPage(block),address);
  assert.deepEqual(preview.coverage?.components.map(item=>item.kind),["post","image"]);
  assert.equal(preview.coverage.components[1].text,"The painted gate.");
  const otherFrame = socialPostPage(block.replace(postFrame,postFrame.replace("/abc","/def")));
  assert.equal(extractArticle(otherFrame,address).coverage.components.filter(item=>item.kind === "post").length,2);
  const unmarked = extractArticle(socialPostPage('<blockquote>One more printed quotation.</blockquote>'),address);
  assert.equal(unmarked.coverage,undefined);
});

test("the publisher and both machine review schemas accept the component kinds shown to reporters", async () => {
  for (const file of ["publisher-sources/schema/result.v1.json","hosting/schema/review-input.json","hosting/schema/review-result.json"]) {
    const schema = JSON.parse(await readFile(new URL("../"+file,import.meta.url)));
    const coverage = schema.definitions?.coverage ?? schema.properties.coverage;
    const kinds = coverage.properties.components.items.properties.kind.enum;
    assert.deepEqual([...kinds].sort(),Object.keys(components).sort(),file);
  }
});

test("an editorial sidebar retains a source table between its paragraphs and excludes unrelated sidebars", () => {
  const inline = extractArticle(sidebarPage("body"),address);
  const sidebar = extractArticle(sidebarPage(),address);
  assert.equal(sidebar.text,inline.text);
  assert.deepEqual(sidebar.coverage,inline.coverage);
  assert.deepEqual(sidebar.coverage.components.map(item=>item.kind),["table"]);
  const [table] = sidebar.coverage.components;
  assert.equal(table.label,"Weekend departures");
  assert.equal(table.near,sidebarIntro);
  assert.match(table.text,/Saturday \(columns 1–2\) \| Sunday \(column 3\)/);
  assert.match(table.text,/7 a\.m\. \| 8 a\.m\. \| 9 a\.m\./);
  assert.ok(sidebar.text.indexOf(sidebarIntro)<sidebar.text.indexOf("Weekend departures"));
  assert.ok(sidebar.text.indexOf("9 a.m.")<sidebar.text.indexOf(sidebarEnding));
  assert.equal(sidebar.text.match(/8 a\.m\./g).length,1);
  assert.doesNotMatch(JSON.stringify(sidebar),/other updates here|Advertising|45 credits|mailing list/i);
  const unmarked = extractArticle(sidebarPage().replace("<article>","<div>").replace("</article>","</div>"),address);
  assert.equal(unmarked.coverage.components[0].label,table.label);
  assert.match(unmarked.text,/7 a\.m\. \| 8 a\.m\. \| 9 a\.m\./);
});

test("a named but unreadable sidebar table can be checked in the original without inventing rows", () => {
  for (const [placement,expected] of [["aside",true],["absent",false]]) {
    const preview = extractArticle(sidebarPage(placement,false),address);
    const item = preview.coverage?.components.find(part=>part.kind==="table");
    assert.equal(Boolean(item),expected);
    if (item) { assert.equal(item.label,"Weekend departures"); assert.equal(item.text,""); }
    assert.doesNotMatch(preview.text,/8 a\.m\.|45 credits/);
    assert.equal(componentReference(sidebarIntro,preview.coverage),"table");
    assert.match(passageScope(sidebarIntro,preview.coverage),/could not read.*rows/i);
  }
  assert.equal(componentReference("A long table stood by the ticket counter."),undefined);
  const blanks = sidebarPage("aside",false).replace("Weekend departures</caption>","Weekend departures</caption><tr><td></td><td></td></tr>");
  const empty = extractArticle(blanks,address);
  assert.equal(empty.coverage.components[0].text,"");
  assert.doesNotMatch(empty.text,/\n\s*\|\s*\n/);
});

test("a direct ballot invitation gets an anchored editorial check when the reviewer skips the poll", async () => {
  const preview = extractArticle(ferryPage,"https://news.example.org/ferry");
  assert.equal(preview.coverage,undefined);
  const input = {draft:preview.text,genre:"Report"};
  const response = () => JSON.stringify({genre:"Report",facts:[],findings:[],
    profile:axes.map(({id})=>({id,rating:"Strong",paragraph:1,quote:boardVote,reason:"The date places the decision."}))});
  const reading = await readArticle(input,response);
  assert.equal(reading.profile.length,5);
  assert.deepEqual(reading.facts,[]);
  const note = reading.findings.find(item=>item.quote===ferryInvitation);
  assert.ok(note,"The invitation needs an editorial check even when the model says nothing about it.");
  assert.equal(input.draft.slice(note.start,note.end),ferryInvitation);
  assert.match(note.reason,/ballot|choices/i);
  assert.match(note.revision,/result|tally/i);
  const result = await serializeReview({...input,draftId:"ferry"},reading,{model:"fixture",provider:"test"});
  assert.equal(result.findings[0].quote,ferryInvitation);
  assert.equal(result.factCheck.claims.length,0);
  const mixed = boardVote + " " + ferryQuestion + " " + ferryInvitation;
  assert.equal(passageScope(mixed,undefined,boardVote),undefined);
  assert.match(passageScope(mixed,undefined,ferryQuestion),/poll|ballot/i);
  assert.equal(componentReference("Vote below!"),"poll");
  assert.equal(componentReference("Cast your ballot at the harbor office."),undefined);
  assert.equal(componentReference("Cast your vote below deck before the vessel docks."),undefined);
  assert.equal(componentReference(boardVote),undefined);
  const ballot = '<form class="reader-poll"><fieldset><legend>Choose a departure</legend><label><input type="radio">Dawn</label><label><input type="radio">Evening</label></fieldset></form>';
  const readable = extractArticle(ferryPage.replace(ferryInvitation+"</p>",ferryInvitation+"</p>"+ballot),"https://news.example.org/ferry");
  assert.match(readable.coverage.components[0].text,/Dawn.*Evening/);
  const withBallot = await readArticle({...input,draft:readable.text,coverage:readable.coverage},response);
  assert.ok(!withBallot.findings.some(note=>note.reason.includes("did not come through")));
});

test("a named observation of ballot choices can verify the choices while a poll result needs its own evidence", async () => {
  const choices = "The ferry ballot offered four choices.";
  const outcome = "Morning departures won the reader poll.";
  const input = {draft:[choices,outcome,ferryInvitation].join("\n\n"),genre:"Report"};
  const review = (record,citation) => readArticle({...input,source:record},() => JSON.stringify({
    genre:"Report",profile:axes.map(({id})=>({id,rating:"Strong",paragraph:1,quote:choices,reason:"It gives the number of choices."})),
    findings:[],facts:[choices,outcome].map((quote,i)=>({paragraph:i+1,quote,kind:"supported",reason:"The model proposes this citation.",
      evidence:{paragraph:i===0?1:citation.paragraph,quote:i===0?choiceNote.text:citation.quote}}))}));
  const observed = await review(choiceNote,{paragraph:1,quote:choiceNote.text});
  assert.equal(observed.facts[0].evidence.name,choiceNote.name);
  assert.equal(observed.facts[1].kind,"unconfirmed");
  assert.equal(observed.facts[1].proposal,undefined);
  const count = "At closing, morning departures led with 31 of 50 votes.";
  const tallied = await review({name:"Ballot observation and closing tally",text:choiceNote.text+"\n\n"+count},{paragraph:2,quote:count});
  assert.equal(tallied.facts[1].proposal.kind,"supported");
  assert.equal(tallied.facts[1].evidence.quote,count);
  const announced = "Morning was the most popular choice among the four options.";
  const declared = await review({name:"Organizer’s closing statement",text:choiceNote.text+"\n\n"+announced},{paragraph:2,quote:announced});
  assert.equal(declared.facts[1].proposal.kind,"supported");
});

const address = "https://news.example.org/library";
const start = "The library counted entries over two Thursday evenings.";
const quote = "“The same person can enter twice,” the clerk said.";
const end = "Before locking the door, the librarian put the brass key in her cardigan pocket.";
const content = `<!doctype html><html><head><title>Thursday after six</title><meta property="og:site_name" content="Example Gazette"></head><body><nav>Section directory. Newsletter. Subscribe.</nav><main><h1>Thursday after six</h1><p class="standfirst">A six-week trial gives readers two more hours.</p><article><p>${start}</p><blockquote><p>${quote}</p></blockquote><h2>The closing shift</h2><p>${end}</p></article></main><footer>Weather and advertising</footer></body></html>`;
const response = (body=content, options={}) => new Response(body,{headers:{"Content-Type":"text/html; charset=utf-8"},...options});

test("the worked library page attaches only the nine story paragraphs", async () => {
  const page = await readFile(new URL("../article-example.html", import.meta.url), "utf8");
  const url = "https://weekly.example.org/features/late-opening";
  const result = await importResponse(importRequest(url), async () => response(page));
  assert.equal(result.status, 200);
  const article = await result.json();
  const expected = libraryStory.input.draft;
  assert.equal(expected.split("\n\n").length, 9);
  assert.equal(expected.split(/\s+/u).length, 553);
  assert.equal(article.text, expected);
  assert.equal(article.title, "Thursday after six");
  assert.equal(article.warning, "");
  assert.equal(article.links, undefined);
});

test("an empty or hidden main-entity body does not displace the visible story", () => {
  const expected = extractArticle(content, address).text;
  for (const body of [
    '<meta itemprop="articleBody" content="A machine-readable summary.">',
    '<div style="display: none"><div itemprop="articleBody"><p>Unpublished alternate layout.</p></div></div>'
  ]) {
    const emptyEdition = '<section itemscope itemprop="mainEntity">' + body + '</section>';
    const html = content.replace("</main>", emptyEdition + "</main>");
    assert.equal(extractArticle(html, address).text, expected);
  }
});

test("a declared article body keeps its links and the page's continuation warning", () => {
  const marked = content.replace("<article>", '<article itemscope itemprop="mainEntity"><div itemprop="articleBody">')
    .replace(start, '<a href="/gate">' + start + '</a>')
    .replace("</article>", '</div><a rel="next" href="/page-2">Next page</a></article>');
  const result = extractArticle(marked, address);
  assert.deepEqual(result.text.split("\n\n"), [start, quote, "The closing shift", end]);
  assert.deepEqual(result.links, [{url: "https://news.example.org/gate", label: start}]);
  assert.equal(result.knownIncomplete, true);
});

function importRequest(url=address) {
  return new Request("https://desk.example.org/api/import",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});
}

async function assertProblem(result, code, status=422) {
  assert.equal(result.status,status);
  const body = await result.json();
  assert.deepEqual(Object.keys(body).sort(),["code","error"]);
  assert.equal(body.code,code);
  assert.equal(typeof body.error,"string");
  assert.ok(body.error.trim());
  assert.doesNotMatch(body.error,/private fixture detail/);
  return body.error;
}

test("publisher restrictions require an explicit notice or article metadata", async () => {
  const notice = "<dialog open><p><a href='/subscribe'>Subscribe</a> to continue reading.</p></dialog>";
  const marked = content.replace("</head>",'<script type="application/ld+json">{"@type":"NewsArticle","hasPart":{"@type":"WebPageElement","isAccessibleForFree":false}}</script></head>');
  const tier = content.replace("</head>",'<meta property="article:content_tier" content="paid"></head>');
  const message = "<html><body><main>This story is for subscribers only.</main></body></html>";
  const exclusive = "<html><body><main>This article is only available to subscribers.</main></body></html>";
  for (const [html,status] of [[content.replace("</main>",notice+"</main>"),200],[marked,200],[tier,200],[exclusive,200],[message,200],[message,403]]) {
    const result = await importResponse(importRequest(),async()=>response(html,{status}));
    assert.match(await assertProblem(result,"subscriber_only"),/subscriber|subscription/i);
  }
  const signIn = "<html><body><article><h1>The library</h1><p>Sign in to continue reading.</p></article></body></html>";
  const gated = await importResponse(importRequest(),async()=>response(signIn));
  assert.doesNotMatch(await assertProblem(gated,"refused"),/paywall|subscri/i);
});

test("reported subscription language, a footer offer and hidden subscription prompts leave the article readable", async () => {
  const reported = "The clerk counted 14 subscriptions to the reading room's quarterly bulletin.";
  const quotation = "Subscribe to continue reading.";
  const html = content.replace("<blockquote>",`<p>${reported}</p><blockquote><p>${quotation}</p></blockquote><blockquote>`)
    .replace("</article>","<div hidden><p>Subscribe to continue reading.</p></div></article>")
    .replace("</footer>","<aside>Subscribe to continue reading.</aside></footer>")
    .replace("</head>",'<meta property="article:content_tier" content="unlocked"></head>');
  const result = await importResponse(importRequest(),async()=>response(html));
  assert.equal(result.status,200);
  const preview = await result.json();
  assert.equal(preview.excerpt,undefined);
  assert.equal(preview.warning,"");
  assert.ok(preview.text.includes(reported));
  assert.ok(preview.text.includes(quotation));
  assert.ok(preview.text.endsWith(end));
});

test("publisher refusals, missing pages, temporary responses and unsupported formats have distinct recovery codes", async () => {
  for (const [status,code] of [[401,"refused"],[402,"refused"],[403,"refused"],[404,"missing"],[410,"missing"],
    [408,"temporary"],[429,"temporary"],[503,"temporary"]]) {
    const result = await importResponse(importRequest(),async()=>response("<html><body>private fixture detail</body></html>",{status}));
    const message = await assertProblem(result,code);
    if (code==="refused") assert.doesNotMatch(message,/paywall|subscri/i);
  }
  const result = await importResponse(importRequest(),async()=>response("private fixture detail",{headers:{"Content-Type":"application/pdf"}}));
  await assertProblem(result,"unsupported");
  const empty = await importResponse(importRequest(),async()=>response("<html><body></body></html>"));
  await assertProblem(empty,"unreadable");
  const interrupted = new ReadableStream({start(controller) { controller.error(new Error("private fixture detail")); }});
  const missing = await importResponse(importRequest(),async()=>response(interrupted,{status:404}));
  await assertProblem(missing,"missing");
});

test("timeouts and broken transfers identify a connection problem without exposing the upstream error", async () => {
  const detail = "private fixture detail";
  for (const error of [new DOMException(detail,"TimeoutError"),new TypeError(detail)]) {
    const result = await importResponse(importRequest(),async()=>{throw error;});
    await assertProblem(result,"temporary");
  }
  const broken = new ReadableStream({start(controller) { controller.error(new TypeError(detail)); }});
  const result = await importResponse(importRequest(),async()=>response(broken));
  await assertProblem(result,"temporary");
});

test("input validation and the browser check can stop a preview before the publisher is contacted", async () => {
  let calls = 0;
  const publisher = async()=>{calls++;return response();};
  const invalid = await importResponse(importRequest("not an article link"),publisher);
  await assertProblem(invalid,"invalid_link",400);
  for (const check of [async()=>false,async()=>{throw new Error("private fixture detail");}]) {
    const result = await importResponse(importRequest(),publisher,check);
    assert.match(await assertProblem(result,"browser_check",403),/browser/i);
  }
  assert.equal(calls,0);
});

test("the Pages route checks the browser before requesting the publisher without credentials", async t => {
  const calls = [];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    calls.push(String(url));
    if (String(url) === "https://challenges.cloudflare.com/turnstile/v0/siteverify") return Response.json({success:true});
    assert.equal(String(url),address);
    assert.equal(options.redirect,"manual");
    assert.equal(options.credentials,"omit");
    assert.equal(new Headers(options.headers).has("X-Turnstile-Token"),false);
    return response("private fixture detail",{status:403});
  });
  const env = {TURNSTILE_SECRET_KEY:"fixture"};
  const request = importRequest();
  await assertProblem(await pagesPreview({request,env}),"browser_check",403);
  assert.deepEqual(calls,[]);
  const verified = importRequest();
  verified.headers.set("X-Turnstile-Token","fixture");
  await assertProblem(await pagesPreview({request:verified,env}),"refused");
  assert.deepEqual(calls,["https://challenges.cloudflare.com/turnstile/v0/siteverify",address]);
});

test("a multipage story, a marked ending and a partial response retain editable text as an excerpt", async () => {
  const next = content.replace("</head>",'<link rel="next" href="/part-two"></head>');
  const abrupt = content.replace(end,"At the doorway, the librarian reached for…");
  const short = "<html><body><article><p>"+start+" "+quote+"</p></article></body></html>";
  const brief = "<html><body><article><p>"+start+"</p></article></body></html>";
  const length = content.replace("</head>",'<script type="application/ld+json">{"@type":"NewsArticle","wordCount":900}</script></head>');
  for (const [html,status] of [[next,200],[abrupt,200],[short,200],[brief,200],[length,200],[content,206]]) {
    const result = await importResponse(importRequest(),async()=>response(html,{status}));
    assert.equal(result.status,200);
    const preview = await result.json();
    assert.equal(preview.excerpt,true);
    assert.match(preview.warning,/excerpt/i);
    assert.ok(preview.text.includes(start));
  }
});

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

test("URL preview removes stand-alone publisher invitations and labeled story links at their boundaries", async () => {
  const signup = '<p><strong><em>Every wharf. Every tide.</em></strong> <a href="/bulletins/signup">Sign up for the Harbor Bell newsletter</a></p>';
  const otherStories = ["The bell at Larch Pier", "How a marker buoy gets its number", "The ferry captain’s afternoon shift", "Paint for the winter fleet"];
  const links = otherStories.map((title,i)=>`<p><a href="/stories/${i}"><em>${title}</em></a></p>`).join("");
  const afterLinks = "A volunteer marked the last ferry on the chart before going home.";
  const disclosure = "The desk used the public tide register to check the times.";
  const html = content.replace("<blockquote>", `<div><h2>Editors’ picks</h2><ol>
    <li><a href="/news/cabin"><img src="/cabin-small" alt="Cabin thumbnail"><span>Inside the pilot’s cabin</span></a></li>
    <li><a href="/news/paint">Painting the buoys</a></li></ol>
    <p>${afterLinks}</p><iframe title="The tide register" src="https://www.youtube.com/embed/register"></iframe></div><blockquote>`)
    .replace("</article>", `${signup}<h3>Read more</h3>${links}<p><em>${disclosure}</em></p>
      <figure><img src="/chart" alt="The tide chart"><figcaption>The last sailing is circled in pencil.</figcaption></figure></article>`);
  const preview = await previewArticle(address, async()=>response(html));
  const lines = preview.text.split("\n\n");
  assert.deepEqual(lines, ["A six-week trial gives readers two more hours.", start, afterLinks, quote,
    "The closing shift", end, disclosure, "Photo caption: The last sailing is circled in pencil."]);
  assert.deepEqual(preview.coverage.components.map(part=>[part.kind,part.label]),[["video","The tide register"], ["image","The tide chart"]]);
  assert.equal(preview.coverage.components[0].near,afterLinks);
  const prompt = articleRequest({draft:preview.text,genre:"Report",coverage:preview.coverage}).userPrompt;
  for (const title of ["Harbor Bell newsletter","Inside the pilot’s cabin","Painting the buoys",...otherStories]) {
    assert.ok(!prompt.includes(title));
  }
});

test("URL preview preserves reported newsletter mentions, quoted invitations, story headings and source links", () => {
  const passage = "The clerk showed me the newsletter enrollment form, which still listed last winter’s hours.";
  const quoted = "“Sign up for our newsletter,” the clerk read aloud.";
  const items = [
    `<p>The clerk showed me <a href="/newsletter">the newsletter enrollment form</a>, which still listed last winter’s hours.</p>`,
    '<blockquote><p>“<a href="/newsletter">Sign up for our newsletter</a>,” the clerk read aloud.</p></blockquote>',
    '<p><em>The notice says</em> <a href="/newsletter">Sign up for our newsletter</a> <em>on its first line.</em></p>',
    '<p><strong>The only button on the form said</strong> <a href="/newsletter">Sign up for our newsletter</a></p>',
    '<h2><a href="/bell">Who rings the bell?</a></h2>',
    '<h3>Read more</h3><p>During the pilot, readers could sign up in person or by mail.</p>',
    '<h3>Read more</h3><ul><li><a href="https://records.example.org/notice">The signed notice</a></li><li><a href="/evidence/ledger.pdf">The scanned ledger</a></li></ul>',
    '<h3>Sources</h3><p><a href="/records/count">The clerk’s count</a></p><p><a href="/records/shift">The duty roster</a></p>',
    '<p><a href="/notices/register">Sign up for a public hearing</a></p>'
  ];
  const preview = extractArticle(content.replace("<blockquote>",items.join("")+"<blockquote>"),address);
  const lines = preview.text.split("\n\n");
  assert.ok(preview.links.some(link => link.label === "The signed notice" && link.url === "https://records.example.org/notice"));
  assert.ok(preview.links.some(link => link.label === "The scanned ledger" && link.url === new URL("/evidence/ledger.pdf",address).href));
  for (const line of [passage,quoted,"The notice says Sign up for our newsletter on its first line.","Who rings the bell?",
      "The only button on the form said Sign up for our newsletter", "During the pilot, readers could sign up in person or by mail.",
      "The signed notice", "The scanned ledger", "Sources",
      "The clerk’s count", "The duty roster", "Sign up for a public hearing",quote,end]) {
    assert.ok(lines.includes(line),line);
  }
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
  assert.ok(address.includes("#capture-v2="));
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
  assert.equal(calls[0],"https://storyreview.synthesiswork.org/");
  assert.deepEqual(calls[1],[selected,"https://storyreview.synthesiswork.org/"]);
  const manifest = JSON.parse(await readFile(new URL("../extensions/chrome/manifest.json",import.meta.url)));
  assert.ok(!manifest.permissions.includes("storage"));
});

test("a merged timetable keeps the middle departure under the right day in both versions of the preview", () => {
  const timetable = headers => extractArticle(timetablePage(headers),"https://news.example.org/timetable");
  const saturday = timetable('<th colspan="2">Saturday</th><th>Sunday</th>');
  const sunday = timetable('<th>Saturday</th><th colspan="2">Sunday</th>');
  assert.notEqual(saturday.text,sunday.text);
  for (const [preview,row] of [[saturday,"Saturday (columns 1–2) | Sunday (column 3)"],
                               [sunday,"Saturday (column 1) | Sunday (columns 2–3)"]]) {
    const table = preview.coverage.components.find(item=>item.kind === "table");
    for (const text of [preview.text,table.text]) {
      assert.ok(text.includes(row),text);
      assert.ok(text.includes("7 a.m. | 8 a.m. | 9 a.m."),text);
    }
  }
  const first = timetable("<th></th><th>Saturday</th><th>Sunday</th>");
  const last = timetable("<th>Saturday</th><th>Sunday</th><th></th>");
  assert.notEqual(first.text,last.text);
  assert.notEqual(first.coverage.components[0].text,last.coverage.components[0].text);
});

test("a row header continues through its row group without displacing the next group's first column", () => {
  const table = '<table><caption>Ferry docks</caption><tbody><tr><th rowspan="0">Outer harbor</th><td>7 a.m.</td></tr>' +
    '<tr><td>8 a.m.</td></tr></tbody><tbody><tr><th>Inner harbor</th><td>9 a.m.</td></tr></tbody></table>';
  const preview = extractArticle(content.replace("<blockquote>",table+"<blockquote>"),address);
  for (const text of [preview.text,preview.coverage.components.find(item=>item.kind==="table").text]) {
    assert.match(text,/Outer harbor \(column 1, rows 1–2\) \| 7 a\.m\. \(column 2\)/);
    assert.match(text,/8 a\.m\. \(column 2\)/);
    assert.match(text,/Inner harbor \| 9 a\.m\./);
  }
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
  const editor="https://storyreview.synthesiswork.org/";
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

test("a headline breadcrumb stays out of the article while an editorial introduction stays in", () => {
  const url = "https://news.example.org/local/transit/evening-ferry";
  const title = "The evening ferry";
  const lead = "At the last crossing, a deckhand counted seven bicycles before lowering the ramp.";
  const ending = "The final passenger wheeled her bicycle into the rain.";
  const page = introduction => `<!doctype html><html><head><title>${title}</title></head>
    <body><main><article><header>${introduction}<h1>${title}</h1><p>February 9, 2026</p></header>
    <p>${lead}</p><p>${ending}</p></article></main></body></html>`;
  const trail = `<section><a href="/local">Local</a><svg></svg><a href="/local/transit">Transit</a><span>${title}</span></section>`;
  const preview = extractArticle(page(trail), url);
  assert.equal(preview.title, title);
  assert.doesNotMatch(preview.text, /Local|Transit|The evening ferry/);
  assert.match(preview.text, /February 9, 2026/);
  assert.ok(preview.text.includes(lead) && preview.text.endsWith(ending));

  const introduction = `<section>From our <a href="/local">local desk</a>, a series called <span>${title}</span></section>`;
  assert.match(extractArticle(page(introduction), url).text, /From our local desk, a series called The evening ferry/);
});
