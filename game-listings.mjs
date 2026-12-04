// Read a matchup's labeled schedule as a unit. Paragraphs and offsets always
// refer to the submitted text, including when two boxes print identical rows.
const clock = /\b(?:noon|midnight|(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s*[ap]\.?\s*m\.?)(?:\s+(?:[ECMP][SD]?T|UTC|GMT)\b)?/iu;
const scheduleLabel = /^(?:[-*•]\s+)?(venue|stadium|site|location|kickoff(?: time)?|start time|time|television|tv(?: network)?|network|(?:\d{4}\s+)?matchup|date(?:\/time)?)\s*(?::\s*(.*)|$)/iu;
const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const words = text => text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();

function matchup(text) {
  const prefix = /^(?:no\.\s*\d+|(?:game|matchup)(?:\s+\d+)?(?:\s+(?:preview|notes))?)\s*:\s*/iu;
  let name = text.replace(/^#{1,6}\s+/u,"").replace(prefix,"").trim();
  if (name.length > 125 || /[:.!?]/u.test(name.replace(/\b(?:vs|St|No)\./giu,""))) return null;
  name = name.replace(/^[-*•]\s+/u,"");
  let teams = name.split(/\s+(?:vs\.?|versus|at|@)\s+|\s+[–—-]\s+/iu);
  if (teams.length === 1) teams = name.split(/[-–—]/u);
  if (teams.length !== 2) return null;
  const validTeam = /^(?:(?:No\.\s*|#)\d+\s+)?[\p{Lu}\d][\p{L}\p{N}&.'’ -]{0,48}$/u;
  if (!teams.every(team=>validTeam.test(team.trim()) && team.trim().split(/\s+/u).every(word=>
    /^[\p{Lu}\d#&]/u.test(word) || /^(?:of|the|at|de|and|on)$/iu.test(word)))) return null;
  const key = teams.map(team=>words(team.replace(/^(?:No\.\s*|#)\d+\s+/iu,""))).sort().join("|");
  return {name, key};
}

function gameDate(text) {
  const iso = /\b((?:19|20)\d{2})-(0[1-9]|1[0-2])-([0-2]\d|3[01])\b/u.exec(text);
  if (iso) return {month:Number(iso[2])-1, day:Number(iso[3]), year:iso[1]};
  const day = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b(?:,\s*(\d{4}))?/iu.exec(text);
  return day && {month:months.indexOf(day[1].toLowerCase()), day:Number(day[2]), year:day[3] || text.match(/\b(?:19|20)\d{2}\b/u)?.[0]};
}

function addField(game, name, text, line, number, after = 0) {
  const quote = text?.trim();
  if (!quote) return;
  const at = line.text.indexOf(quote, after);
  if (at < 0) return;
  game.fields.push({name, paragraph:number, quote, start:line.start+at, end:line.start+at+quote.length});
}

function addSchedule(game, line, number, text, after) {
  const time = clock.exec(text);
  if (!time) return;
  addField(game, "Kickoff", time[0], line, number, after);
  const rest = text.slice(time.index + time[0].length);
  const venue = /\s+(?:at|@)\s+(.+)$/iu.exec(rest);
  const station = /\s+on\s+([\p{Lu}][\p{L}\d .&+/–-]*)[.]?$/u.exec(venue ? venue[1] : rest);
  const network = station?.[1].replace(/[.]$/u,"");
  const hasNetwork = network && !/^(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/iu.test(network);
  const endOfTime = after + time.index + time[0].length;
  if (venue) {
    const place = hasNetwork ? venue[1].slice(0,station.index) : venue[1];
    addField(game, "Venue", place.replace(/[.]$/u,""), line, number, endOfTime);
  }
  if (hasNetwork) addField(game, "TV network", network, line, number, endOfTime);
}

export function gameListings(lines) {
  const groups = [];
  let group;
  for (let index=0; index<lines.length; index++) {
    const line = lines[index];
    const heading = matchup(line.text);
    if (heading) {
      group = {...heading, headingParagraph:index+1, fields:[]};
      groups.push(group);
      continue;
    }
    if (!group) continue;
    const label = scheduleLabel.exec(line.text);
    if (!label) {
      if (/^(?:#{1,6}\s|(?:game|matchup)\s*:|the top \d+\b)/iu.test(line.text)) {
        group = null;
      } else {
        const time = clock.exec(line.text);
        if (/^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?(?:[A-Z][a-z]{2,8}\.?\s+\d{1,2}|20\d{2}-\d{2}-\d{2})/u.test(line.text)) {
          group.date ??= gameDate(line.text);
        }
        if (time && (time[0] === line.text || /^kickoff is (?:scheduled for|set for|at)\s/iu.test(line.text))) {
          addSchedule(group, line, index+1, line.text, 0);
        }
      }
      continue;
    }
    const kind = label[1].toLowerCase();
    let valueLine = line, value = label[2]?.trim(), after = line.text.indexOf(":")+1;
    if (!value) {
      const next = lines[index+1];
      if (!next || scheduleLabel.test(next.text) || matchup(next.text) || /^https?:/iu.test(next.text)) continue;
      valueLine = next;
      value = next.text;
      after = 0;
      index++;
    }
    if (/^(?:date|time|kickoff|start time)|matchup$/u.test(kind)) {
      group.date ??= gameDate(valueLine.text);
      if (kind === "date") continue;
      addSchedule(group, valueLine, index+1, value, after);
    } else if (/^(?:tv|television|network)/u.test(kind)) {
      addField(group,"TV network",value.split(/\s+\/\/\s+|:\s+/u)[0],valueLine,index+1,after);
    } else {
      // Some game cards print "Site: City, State" immediately above the actual
      // stadium. A city alone cannot identify which ground hosted the game.
      if (/^(?:site|location)$/u.test(kind) && /^[^,]+,\s*[\p{L}. ]+$/u.test(value)
        && !/\b(?:stadium|field|bowl|park|arena|ground|court|centre|center|coliseum|dome)\b/iu.test(value)) continue;
      addField(group,"Venue",value.split(/\s+\(\d[\d,]+\)|,\s+/u)[0],valueLine,index+1,after);
    }
  }
  return groups.filter(group=>group.fields.length);
}

export function gameIndex(lines) {
  return gameListings(lines).map(group=>({game:group.name, heading:group.headingParagraph,
    fields:group.fields.map(field=>({field:field.name, paragraph:field.paragraph, quote:field.quote}))}));
}

function sameDate(a,b) {
  return a && b && a.month===b.month && a.day===b.day && (!a.year || !b.year || a.year===b.year);
}

function clockValue(text) {
  const value = text.toLowerCase().replace(/[.\s]/gu,"");
  const zone = value.match(/(?:[ecmp][sd]?t|utc|gmt)$/u)?.[0];
  const t = /^(noon|midnight)|^(\d{1,2})(?::(\d{2}))?([ap])m/u.exec(value);
  if (!t) return null;
  const local = t[1] ? (t[1]==="noon"?720:0) : (Number(t[2])%12 + (t[4]==="p"?12:0))*60+Number(t[3]||0);
  const base = {e:5,c:6,m:7,p:8}[zone?.[0]] ?? 0;
  const offset = zone?.[1]==="d" ? base-1 : base;
  return {zone, generic:!!zone && /^[ecmp]t$/u.test(zone), utc:local+offset*60};
}

function compare(field, source) {
  const left=words(field.quote), right=words(source.quote);
  const undecided = /\b(?:tbd|tba|to be (?:announced|determined)|tentative)\b/u;
  if (undecided.test(left) || undecided.test(right)) return null;
  if (field.name === "TV network" && (/\bor\b/u.test(left) || /\bor\b/u.test(right))) return null;
  if (left === right) return "supported";
  if (field.name==="Kickoff") {
    const a=clockValue(field.quote), b=clockValue(source.quote);
    if (!a || !b || !a.zone || !b.zone || a.generic!==b.generic) return null;
    return a.utc===b.utc ? "supported" : "contradicted";
  }
  if (field.name==="Venue") {
    // Sponsorship, initials and field/stadium names can describe the same place.
    const names = t=>t.split(" ").filter(w=>w.length>1 && !["stadium","field","park","arena","the","at","center","centre"].includes(w));
    const a=names(left), b=names(right);
    if (!a.length || !b.length || a.some(w=>b.includes(w))) return null;
  } else {
    const stations = t=>t.toLowerCase().split(/\s*(?:\/|,|\band\b|\bor\b)\s*/u).map(words).filter(Boolean);
    const a=stations(field.quote), b=stations(source.quote);
    if (a.every(s=>b.includes(s))) return "supported";
    if (a.some(s=>b.includes(s)) || a.length!==1 || b.length!==1) return null;
  }
  return "contradicted";
}

function byTeams(games) {
  const index = new Map();
  for (const game of games) {
    if (!index.has(game.key)) index.set(game.key, []);
    index.get(game.key).push(game);
  }
  return index;
}

function matchingGame(game, draftMeetings, sourceMeetings) {
  const repeated = draftMeetings.length > 1 || sourceMeetings.length > 1;
  if (repeated && (!game.date || draftMeetings.filter(item => sameDate(game.date,item.date)).length !== 1)) return null;
  const candidates = repeated ? sourceMeetings.filter(item => sameDate(game.date,item.date)) : sourceMeetings;
  if (candidates.length !== 1) return null;
  const [candidate] = candidates;
  if (game.date && candidate.date && !sameDate(game.date,candidate.date)) return null;
  return candidate;
}

export function gameSourceNotes(draft, record, sourceName) {
  const draftGames = gameListings(draft);
  const draftByTeams = byTeams(draftGames);
  const recordByTeams = byTeams(gameListings(record));
  const notes = [];
  for (const group of draftGames) {
    const matched = matchingGame(group, draftByTeams.get(group.key), recordByTeams.get(group.key) ?? []);
    for (const field of group.fields) {
      const game={name:group.name, headingParagraph:group.headingParagraph, field:field.name};
      if (matched) game.sourceHeading = {name:matched.name, paragraph:matched.headingParagraph};
      const note={start:field.start,end:field.end,quote:field.quote,original:field.quote,game,decision:"open"};
      const matches=matched?.fields.filter(row=>row.name===field.name) ?? [];
      if (matches.length!==1 || group.fields.filter(row=>row.name===field.name).length!==1) {
        notes.push({...note,kind:"unconfirmed",title:"Needs reporting",
          reason:"Which game note establishes the "+field.name.toLowerCase()+" for "+group.name+" on this date?"});
        continue;
      }
      const other=matches[0];
      const evidence={name:sourceName,paragraph:other.paragraph,quote:other.quote,context:record[other.paragraph-1].text};
      const verdict=compare(field,other);
      const reason=group.name+" · "+field.name+". The draft lists “"+field.quote+"”. The game record lists “"+other.quote+"”.";
      notes.push({...note,evidence,kind:"source-match",sourceMatch:"pending",title:"Does this record apply?",reason,
        ...(verdict ? {proposal:{kind:verdict,reason}} : {independentClaim:true})});
    }
  }
  return notes;
}
