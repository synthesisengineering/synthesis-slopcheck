export const pollClaim = "The poll below shows that evening service won 60 percent of the votes.";
export const ferryQuestion = "Which ferry departure suits you?";
export const ferryInvitation = "Cast your vote below.";
export const sidebarIntro = "The table in the sidebar lists the weekend ferry departures.";
export const sidebarEnding = "Passengers can pick up a paper timetable at the east dock before boarding.";
export const postWording = "The west gate opens at seven.";
export const postCredit = "River desk (@river.example) · May 11 at noon";
export const postFrame = '<iframe title="River desk post" src="https://embed.bsky.app/embed/did:plc:example/app.bsky.feed.post/abc"></iframe>';
export function socialPostPage(body) {
  return '<html><head><title>The river crossing</title></head><body><article><h1>The river crossing</h1>' +
    '<p>Passengers waited for the gatekeeper on the west bank. The embedded post below appeared on Sunday.</p>' +
    body + '<blockquote><p>A separate witness saw the gatekeeper.</p><a href="https://bsky.app/profile/river.example">Witness profile</a></blockquote>' +
    '<p>Four passengers had already brought their bicycles to the landing.</p></article></body></html>';
}
export function quotedPost(paragraph) {
  return '<blockquote class="bluesky-embed" data-bluesky-uri="at://did:plc:example/app.bsky.feed.post/abc">' +
    '<p>' + paragraph + '</p>&mdash; River desk (<a href="https://bsky.app/profile/river.example">@river.example</a>)' +
    ' · <a href="https://bsky.app/profile/river.example/post/abc">May 11 at noon</a></blockquote>';
}

export function sidebarPage(placement = "aside", rows = true) {
  const table = '<table><caption>Weekend departures</caption>' + (rows
    ? '<tr><th colspan="2">Saturday</th><th>Sunday</th></tr><tr><td>7 a.m.</td><td>8 a.m.</td><td>9 a.m.</td></tr>' : '') + '</table>';
  const adTable = '<table><caption>Advertising packages</caption><tr><th>Price</th><td>45 credits</td></tr></table>';
  const wrapped = placement === "body" ? table : placement === "absent" ? '' :
    '<aside aria-label="Sailing times"><p>Get other updates here.</p>' + table +
    '<aside aria-label="Advertisement">' + adTable + '</aside></aside>';
  return '<!doctype html><html><head><title>Riding the ferry</title></head><body><article><h1>Riding the ferry</h1>' +
    '<p>'+sidebarIntro+'</p>'+wrapped+'<p>'+sidebarEnding+'</p>' +
    '<aside class="ad-slot">'+adTable+'</aside><aside hidden>'+adTable+'</aside>' +
    '<aside><table role="presentation"><tr><td>Join our mailing list</td></tr></table></aside>' +
    '<aside><iframe title="Advertising player"></iframe></aside></article>' +
    '<aside>'+adTable+'</aside></body></html>';
}
export function timetablePage(headerCells) {
  return `<!doctype html><html><head><title>Weekend ferry departures</title></head><body><article>
    <h1>Weekend ferry departures</h1><p>The ferry leaves the market landing from the berth beside the ticket office.</p>
    <table><caption>Weekend departures</caption><thead><tr>${headerCells}</tr></thead>
    <tbody><tr><td>7 a.m.</td><td>8 a.m.</td><td>9 a.m.</td></tr></tbody></table>
    <p>Passengers with bicycles can use the ramp at the east end of the dock.</p>
    <p>The ticket window opens fifteen minutes before the first sailing.</p></article></body></html>`;
}
export const boardVote = "The harbor board voted on Tuesday.";
export const choiceNote = {name:"Reporter’s ballot observation",text:"The ballot listed four choices: dawn, morning, afternoon and evening. Results appear after a vote."};
export const ferryPage = `<!doctype html><html><head><title>Choosing a ferry departure</title></head><body><article>
  <h1>Choosing a ferry departure</h1>
  <p>${boardVote} Its members asked riders when a second boat would help them get home.</p>
  <p>${ferryQuestion} ${ferryInvitation}</p>
  <p>The ferry crew will collect written comments at the ticket window through Friday. The board will discuss them at its next meeting.</p>
  </article></body></html>`;
export const pollReport = {name:"April 13 results sheet",text:"Evening service: 30 of 50 votes (60 percent). Morning service: 20 of 50 votes (40 percent). Voting closed April 13."};
export const pollStory = `<!doctype html><html><head><title>When the last bus goes</title></head><body><article>
  <h1>When the last bus goes</h1>
  <p>The last bus pulled out at six while Lina Park was still sweeping the bakery floor. She walked the two miles home with a loaf under her arm.</p>
  <p>${pollClaim} The transit board will use the poll to decide which service to test.</p>
  <form class="reader-poll"><fieldset><legend>Which service would you use?</legend><label><input type="radio" name="route">Evening service</label><label><input type="radio" name="route">Morning service</label></fieldset></form>
  <p>Board members will take public comments on Thursday at the station. The trial would last six weeks, with drivers logging boardings by hand.</p>
  <p>Park marked the hearing on the back of her bus ticket. She slipped it into the pocket of her apron before opening the shop the next morning.</p>
  </article></body></html>`;
