import test from "node:test";
import assert from "node:assert/strict";
import {axes, articleRequest, readArticle} from "../article-review.mjs";
import {editorialRecord, setSourceMatch} from "../writer-review.mjs";
import {serializeReview} from "../review-contract.mjs";
import {gameSourceNotes} from "../game-listings.mjs";
import {paragraphs} from "../writer-review.mjs";

const draft = [
  "The weekend games", "Lead photo caption: Supporters file into the stands.",
  "No. 4: Harbor-Forest", "These neighbors meet on Friday.",
  "2026 matchup: 7:30 p.m. ET on Friday, Nov. 27, at West Stadium", "TV: Ridge",
  "No. 9: Valley-Lake", "These neighbors play the same night.",
  "2026 matchup: 7:30 p.m. ET on Friday, Nov. 27, at West Stadium", "TV: Summit",
].join("\n\n");
const source = [
  "Lake vs. Valley", "Site: West Stadium", "Kickoff: 6:30 p.m. CT", "Television: Summit",
  "Forest at Harbor", "Site: East Field", "Kickoff: 6:30 p.m. CT", "Television: Ridge",
].join("\n");
const input = {draftId:"weekend", genre:"Report", draft, source:{name:"Game notes",text:source}};
const model = {
  genre:"Report", profile:axes.map(axis=>({id:axis.id,rating:"Strong",points:80,
    paragraph:1,quote:"The weekend games",reason:"The heading introduces the roundup."})),
  findings:[], facts:[
    {paragraph:6,quote:"TV: Ridge",kind:"unconfirmed",reason:"The games are both on Ridge."},
    {paragraph:10,quote:"Summit",kind:"contradicted",reason:"The other listing says Ridge.",
      evidence:{paragraph:8,quote:"Ridge"}},
  ],
};
const read = (article=input, reply=model) => readArticle(article, async()=>JSON.stringify(reply));

test("schedule facts bind each venue, kickoff and channel to both teams in the article and record", async()=>{
  const result = await read();
  const games = result.facts.filter(note=>note.game);
  assert.equal(games.length,6);
  const field = (game, name) => games.find(note=>note.game.name===game && note.game.field===name);
  const venue = field("Harbor-Forest","Venue");
  assert.equal(venue.proposal.kind,"contradicted");
  assert.equal(venue.quote,"West Stadium");
  assert.equal(venue.evidence.quote,"East Field");
  assert.equal(venue.evidence.paragraph,6);
  assert.deepEqual(venue.game.sourceHeading,{name:"Forest at Harbor",paragraph:5});
  assert.equal(venue.start,draft.indexOf("West Stadium"));
  assert.match(venue.reason,/East Field/);
  assert.equal(field("Valley-Lake","Venue").start,draft.lastIndexOf("West Stadium"));
  for (const name of ["Harbor-Forest","Valley-Lake"]) {
    assert.equal(field(name,"Kickoff").proposal.kind,"supported");
    assert.equal(field(name,"TV network").proposal.kind,"supported");
  }
  assert.equal(games.filter(n=>n.proposal?.kind==="contradicted").length,1);
  assert.equal(result.facts.some(n=>n.reason.includes("both on Ridge")),false);
  const api = await serializeReview(input, result, {provider:"fixture",model:"editor"});
  assert.deepEqual(api.factCheck.claims.filter(n=>n.game).map(n=>n.game), games.map(n=>n.game));
  assert.equal(editorialRecord(result).findings.find(n=>n.game?.field==="Venue").game.name,"Harbor-Forest");
  setSourceMatch(venue,"confirmed");
  assert.equal(venue.kind,"contradicted");
  assert.equal(field("Valley-Lake","Venue").sourceMatch,"pending");
});

test("incomplete or ambiguous game records cannot donate a neighbor’s venue, time or channel", async()=>{
  const ambiguous = source+"\nHarbor vs. Forest\nVenue: Third Park\nTV: Another";
  const result = await read({...input, source:{name:"Doubleheader",text:ambiguous}});
  assert.ok(result.facts.filter(n=>n.game?.name==="Harbor-Forest").every(n=>!n.proposal && !n.evidence));
  assert.equal(result.facts.filter(n=>n.game?.name==="Valley-Lake").length,3);
  const sparse = await read({...input,source:{name:"One fixture",text:"Forest at Harbor\nTelevision: Ridge"}});
  assert.equal(sparse.facts.find(n=>n.game?.name==="Harbor-Forest" && n.game.field==="TV network").proposal.kind,"supported");
  assert.ok(sparse.facts.filter(n=>n.game?.name==="Valley-Lake").every(n=>!n.evidence));
  assert.ok(sparse.facts.filter(n=>n.game?.field==="Venue").every(n=>!n.evidence));
});

test("ordinary game-note prose, provisional networks, and an undecided site retain their meaning", () => {
  const article = "Harbor vs. Forest\nKickoff: 7:30 p.m. ET\nVenue: East Field\nTV: Ridge";
  const record = "Forest at Harbor\nKickoff is scheduled for 6:30 p.m. CT at East Field on Ridge.\n";
  const compare = text => gameSourceNotes(paragraphs(article), paragraphs(text), "Press notes");
  const notes = compare(record);
  assert.deepEqual(notes.map(note => [note.game.field, note.evidence?.quote, note.proposal?.kind]), [
    ["Kickoff","6:30 p.m. CT","supported"], ["Venue","East Field","supported"], ["TV network","Ridge","supported"]
  ]);
  const incomplete = compare("Forest at Harbor\n6:30 p.m. CT\nSite\nTBD\nTV: Ridge or Summit");
  assert.equal(incomplete[0].proposal?.kind,"supported");
  assert.ok(incomplete.slice(1).every(note=>!note.proposal));
});

test("return games match on both teams and date, and an unspecified day cannot decide between them", () => {
  const draft = "Harbor vs. Forest\nDate: Nov. 6, 2026\nTV: Ridge\nHarbor vs. Forest\nDate: Nov. 13, 2026\nTV: Summit";
  const record = "Forest at Harbor\nDate: Nov. 13, 2026\nTV: Summit\nForest at Harbor\nDate: Nov. 6, 2026\nTV: Ridge";
  const notes = gameSourceNotes(paragraphs(draft), paragraphs(record), "Two dates");
  assert.deepEqual(notes.map(note=>[note.proposal?.kind,note.evidence?.paragraph]),[["supported",6],["supported",3]]);
  const ambiguous = gameSourceNotes(paragraphs(draft.replace("Nov. 6, 2026","unknown")), paragraphs(record),"Two dates");
  assert.equal(ambiguous[0].evidence,undefined);
  assert.equal(ambiguous[1].proposal?.kind,"supported");
});

test("a real broadcaster difference stays with its game, with matching venue and kickoff left intact", async () => {
  const changed = source.replace("Television: Summit","Television: Coast");
  const result = await read({...input, source:{name:"Updated notes",text:changed}});
  const row = result.facts.find(n=>n.game?.field==="TV network" && n.game.name==="Valley-Lake");
  assert.equal(row.proposal.kind,"contradicted");
  assert.equal(row.evidence.quote,"Coast");
  assert.equal(result.facts.find(n=>n.game?.field==="TV network" && n.game.name==="Harbor-Forest").proposal.kind,"supported");
  assert.equal(result.facts.find(n=>n.game?.field==="Kickoff" && n.game.name==="Valley-Lake").proposal.kind,"supported");
  const satire = await read({...input,genre:"Fiction or satire"});
  assert.ok(satire.facts.every(note=>!note.game));
});

test("a publisher’s game card can give a city and a stadium on different lines", () => {
  const article = "Forest-Harbor\nVenue: East Field\nKickoff: 7:30 p.m. ET\nTV: Ridge";
  const card = "Game 12 Preview: Harbor at Forest\nDate/Time: Nov. 27, 2026 / 6:30 p.m.\nSite: Forest, Wis.\nStadium: East Field\nTelevision: Ridge // game crew";
  const notes = gameSourceNotes(paragraphs(article),paragraphs(card),"Athletics game card");
  assert.equal(notes[0].evidence?.quote,"East Field");
  assert.equal(notes[0].proposal?.kind,"supported");
  assert.equal(notes[1].evidence?.quote,"6:30 p.m.");
  assert.equal(notes[1].proposal,undefined);
  assert.equal(notes[2].proposal?.kind,"supported");
  const competing = card.replace("Forest, Wis.","West Stadium");
  assert.equal(gameSourceNotes(paragraphs(article),paragraphs(competing),"Two stadiums")[0].evidence,undefined);
});
