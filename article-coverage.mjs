export const limits = Object.freeze({items:32, label:160, near:140, text:800});
export const components = Object.freeze({
  video:["Video","Playback and on-screen details need a separate check."],
  audio:["Audio","The recording needs a separate listen."],
  image:["Image","The review can read its description or caption. Check the picture itself."],
  table:["Table","Check the original layout, units and any rows beyond the excerpt."],
  poll:["Poll","Only printed choices and totals can be read. Voting and live results need a separate check."],
  quiz:["Quiz","Check the answer key and what readers see after answering."],
  game:["Game","Play and scoring need a separate check."],
  tool:["Toolkit","Open the tool to check its contents and how it works."],
  graphic:["Graphic","Check the visual relationships and any values revealed by interaction."],
  post:["Embedded post","Open the original post to check its wording, attribution and any attached media."],
  interactive:["Interactive","Open the component on the published page to check how it works."]
});

export function checkedCoverage(value) {
  if (value == null) return undefined;
  const invalid = () => { throw new TypeError("Invalid list of components from the published page."); };
  if (!Array.isArray(value.components) || !value.components.length || value.components.length > limits.items ||
      !Number.isSafeInteger(value.additional) || value.additional < 0 || value.additional > 45000 ||
      Object.keys(value).some(key => key !== "components" && key !== "additional")) invalid();
  return {components:value.components.map(item => {
    if (!item || typeof item.kind !== "string" || !Object.hasOwn(components,item.kind) || typeof item.clipped !== "boolean" ||
        Object.keys(item).some(key => !["kind","label","near","text","clipped"].includes(key))) invalid();
    for (const key of ["label","near","text"]) {
      if (typeof item[key] !== "string" || item[key].length > limits[key]) invalid();
    }
    return {kind:item.kind,label:item.label,near:item.near,text:item.text,clipped:item.clipped};
  }), additional:value.additional};
}

export function coverageLength(coverage) {
  return coverage?.components.reduce((n,item)=>n + item.label.length + item.text.length + item.near.length,0) ?? 0;
}

const cue = /\b(?:this|our|the|accompanying|embedded|following|linked)\s+(?:(?:reader|interactive|data|online|video|photo)\s+)?(poll|survey|quiz|game|calculator|toolkit|chart|map|graphic|video|audio|recording|photo|image|table)\b/i;
const cueKinds = {survey:"poll", calculator:"tool", toolkit:"tool", chart:"graphic", map:"graphic", recording:"audio", photo:"image"};
const categoryCue = /\b(?:below|above|alongside|accompanying|embedded|linked|shows?|illustrates?|displays?|reports?|results?|votes?|choose|click|watch|listen|play|explore|according to)\b/i;

// A direction to a ballot on this page can survive extraction without the ballot.
// Require a reader-facing command and a page location. Reporting a vote is ordinary prose.
const ballotCommand = /(?:^|[.!?][”’"']?\s+)((?:please\s+)?(?:cast\s+your\s+(?:vote|ballot)|submit\s+your\s+vote|vote(?:\s+for\s+your\s+favou?rite)?)\s+(?:in\s+(?:the|our)\s+(?:reader\s+)?(?:poll|ballot|survey)\s+)?(?:below|above|here)(?:[.!?](?=\s|$)|(?=\s*$)|(?=\s+(?:to|and)\s)))/iu;
export const ballotLimits = "The ballot choices and vote tally did not come through with this invitation.";
export const ballotNextStep = "Check the choices on the published page. If the story reports a result, cite a tally that shows the outcome.";
export const missingTableRows = "Synthesis Story Review could not read the table rows. To check a figure, open the published table. Under Reporting source, name the table and paste the relevant row with its column headings.";

export function componentGuidance(item) {
  if (item.kind === "table" && !item.text) return missingTableRows;
  if (item.kind === "post") {
    const available = item.text ? "The publisher supplied this wording with the article." : "No post text came through with the article.";
    return available + " " + components.post[1];
  }
  return components[item.kind][1];
}

export function ballotInvitation(words, coverage) {
  const match = ballotCommand.exec(words);
  if (!match) return undefined;
  const quote = match[1];
  const start = match.index + match[0].length - quote.length;
  const readable = coverage?.components.some(item => item.kind === "poll" && item.text &&
    item.near && (words.includes(item.near) || item.near.includes(words))) ?? false;
  return {quote, start, end:start + quote.length, readable};
}

function namedReference(words, coverage) {
  if (/\b(?:(?:this|the following) (?:embedded|bluesky) post|(?:embedded|bluesky) post (?:below|above|alongside))\b/iu.test(words)) return "post";
  if (/\b(?:sidebar\s+(?:data\s+)?(?:table|timetable)|(?:table|timetable)\s+in\s+(?:the|this|our)\s+sidebar)\b/iu.test(words)) return "table";
  const match = cue.exec(words);
  if (!match || !categoryCue.test(words)) return undefined;
  const name = match[1].toLowerCase();
  if (name === "game" && !/\b(?:below|above|interactive|embedded|click|on.screen)\b/i.test(words)) return undefined;
  const kind = cueKinds[name] ?? name;
  const pointsToComponent = /\b(?:below|above|alongside|accompanying|embedded|linked|click|watch|listen|play|explore)\b/i.test(words);
  if (!pointsToComponent && !coverage?.components.some(item=>item.kind===kind && item.near && words.includes(item.near))) return undefined;
  return kind;
}

export function componentReference(words, coverage) {
  return namedReference(words, coverage) || (ballotCommand.test(words) ? "poll" : undefined);
}

export function passageScope(words, coverage, quote = words) {
  // A single paragraph can give a poll result and an unrelated meeting time.
  const index = words.indexOf(quote);
  if (index < 0) return undefined;
  const invitation = ballotInvitation(words,coverage);
  const end = index + quote.length;
  // The immediately preceding question belongs to the invitation. A different
  // sentence in the same paragraph (for example, the board's meeting) does not.
  const aboutBallot = invitation && ((index < invitation.end && end > invitation.start) ||
    (end <= invitation.start && /^[^.!?]*\?\s*$/u.test(words.slice(index,invitation.start))));
  if (aboutBallot && !invitation.readable) return "Poll. " + ballotLimits;
  const before = words.slice(0,index).split(/[.!?](?:[”’"']*)\s+/u).at(-1);
  const after = /[.!?][”’"']*$/u.test(quote) ? "" : words.slice(end).split(/[.!?](?:[”’"']*)\s+/u)[0];
  const kind = (aboutBallot ? "poll" : componentReference(before + quote + after,coverage)) ||
    (quote===words ? componentReference(words,coverage) : undefined);
  if (!kind) return undefined;
  const available = coverage?.components.filter(item => item.kind === kind) ?? [];
  const matches = available.filter(item => item.near && (words.includes(item.near) || item.near.includes(words.trim())));
  const related = matches.length === 1 ? matches[0] : available.length === 1 ? available[0] : null;
  const name = components[kind][0];
  if (kind === "table" && (!available.length || (related && !related.text))) return "Table. " + missingTableRows;
  if (!related) return available.length
    ? name + ": check which item this passage refers to on the published page. " + components[kind][1]
    : name + ": the submitted words refer to material the reviewer could not inspect directly. " + components[kind][1];
  if (kind === "post") return name + ". " + componentGuidance(related);
  const availableText = related.text ? "The preview includes text from this " + name.toLowerCase() + "." :
    related.label ? "Only its label was available." : "No readable description was available.";
  return [name + (related.label ? " · " + related.label + "." : "."),availableText,components[kind][1]].join(" ");
}
