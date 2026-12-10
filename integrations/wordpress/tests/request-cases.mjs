import {articleRequest} from "../../../article-review.mjs";
import {libraryTrial} from "../../../library-reading.mjs";
import {writeFile} from "node:fs/promises";

const cases=[
  ["feature",libraryTrial.input],
  ["question",{...libraryTrial.input,question:"Where does the evidence stop?"}],
  ["excerpt",{draft:"A reader returned with the brass key.",genre:"Feature or review",excerpt:true}],
  ["independent answers",{draft:"When are doors open?\nOn Thursdays.\n\nHow late?\nUntil eight.",genre:"Service notice"}],
  ["two records",{draft:"The pier will reopen on Monday.\n\nThe clock read noon.",genre:"Report",
    sources:[{name:"Repair note",text:"Inspection is scheduled for Monday."},{name:"Photograph caption",text:"The clock at noon."}],
    assignment:"For ferry passengers\nAI-written"}],
  ["page components",{draft:"The table lists entry counts.",genre:"Report",coverage:{components:[{kind:"table",label:"Entries",text:"April | 12",near:"Entry counts",clipped:false}],additional:1}}],
  ["game listings",{draft:"Harbor at Lake\nKickoff: 1 p.m.\nVenue: North Field\nTV: ABC\n\nCity at Ridge\nKickoff: 8 p.m.\nVenue: Ridge Field\nTV: NBC",genre:"Report"}],
  ["unicode",{draft:"Café 🗞️\n\nZoë took the ferry from São Paulo.",genre:"Auto",assignment:"For readers of the travel desk."}]
];
const output=cases.map(([name,raw])=>{
  const input={draftId:name,...raw}, built=articleRequest(input);
  return {name,input,system:built.systemPrompt,payload:JSON.parse(built.userPrompt),max:built.maxTokens};
});
if (!process.argv[2]) throw new Error("Supply a fixture output path.");
await writeFile(process.argv[2],JSON.stringify(output));
