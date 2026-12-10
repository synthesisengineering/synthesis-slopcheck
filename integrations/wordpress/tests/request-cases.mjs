import {articleRequest} from "../../../article-review.mjs";
import {reviewInput} from "../../../review-contract.mjs";
import {reportingRecords} from "../../../reporting-sources.mjs";
import {libraryTrial} from "../../../library-reading.mjs";
import {writeFile} from "node:fs/promises";

const transferGuide="Where do I get a transfer?\nAsk the driver for a paper slip when you board.\n\nWhat do I show at the next stop?\nHand that slip to the next driver.";
const cases=[
  ["feature",libraryTrial.input],
  ["question",{...libraryTrial.input,question:"Where does the evidence stop?"}],
  ["excerpt",{draft:"A reader returned with the brass key.",genre:"Feature or review",excerpt:true}],
  ["independent FAQ answers",{draft:transferGuide,genre:"Service notice",assignment:"These are independently opened entries for bus riders."}],
  ["sequential guide",{draft:transferGuide,genre:"Service notice",assignment:"A step-by-step guide for riders to read in order."}],
  ["questions with an unspecified reading order",{draft:transferGuide,genre:"Service notice"}],
  ["one independently linked answer",{draft:"Travel FAQs\nWhere can I transfer?\nAt South Pier.",genre:"Service notice"}],
  ["linked record",{draft:"The ferry stopped at South Pier.",genre:"Report",
    source:{name:"Route notice",text:"South Pier is on the published route.",url:"https://records.example.org/transit/notice#stops"}}],
  ["two records",{draft:"The pier will reopen on Monday.\n\nThe clock read noon.",genre:"Report",
    sources:[{name:"Repair note",text:"Inspection is scheduled for Monday.",url:"https://records.example.org/pier/notice"},{name:"Photograph caption",text:"The clock at noon."}],
    assignment:"For ferry passengers\nAI-written"}],
  ["page components",{draft:"The table lists entry counts.",genre:"Report",coverage:{components:[{kind:"table",label:"Entries",text:"April | 12",near:"Entry counts",clipped:false}],additional:1}}],
  ["game listings",{draft:"Harbor at Lake\nKickoff: 1 p.m.\nVenue: North Field\nTV: ABC\n\nCity at Ridge\nKickoff: 8 p.m.\nVenue: Ridge Field\nTV: NBC",genre:"Report"}],
  ["unicode",{draft:"Café 🗞️\n\nZoë took the ferry from São Paulo.",genre:"Auto",assignment:"For readers of the travel desk."}]
];
const output=cases.map(([name,raw])=>{
  const input=reviewInput({draftId:name,...raw}), built=articleRequest(input);
  return {name,input,records:reportingRecords(input),system:built.systemPrompt,payload:JSON.parse(built.userPrompt),max:built.maxTokens};
});
if (!process.argv[2]) throw new Error("Supply a fixture output path.");
await writeFile(process.argv[2],JSON.stringify(output));
