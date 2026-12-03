import {readFile} from "node:fs/promises";
import {parseArgs} from "node:util";
import {resolve} from "node:path";
import {reviewMetadata} from "../review-contract.mjs";
import {openRun,runBatch,writeRunFiles} from "./batch.mjs";
import {capturedRubric,readSavedReview,recording,secondRecording} from "./recorded-pair.mjs";
import {demoCases} from "./library-pair.mjs";

try {
  const {values}=parseArgs({options:{out:{type:"string"},judge:{type:"string",default:"31b"},help:{type:"boolean",short:"h"}}});
  if(values.help)console.log("node evaluation/replay.mjs --out RUN [--judge 31b|12b]");
  else{
    if(!values.out)throw new Error("Supply --out with a dedicated local directory.");
    const dir=resolve(values.out);
    const capture=values.judge==="31b"?recording:values.judge==="12b"?secondRecording:null;
    if(!capture)throw new Error("Choose a saved judge with --judge 31b or --judge 12b.");
    const spec={mode:"recorded-model",config:await reviewMetadata(capture.reviewer,capturedRubric(capture)),captureDate:capture.captured,
      modelDigest:capture.reviewer.settings.modelDigest,captureReplies:capture.replies};
    const run=await openRun(dir,demoCases(),spec);
    try {
      const counts=await runBatch(run,{review:row=>readSavedReview(row,capture,url=>readFile(url,"utf8")),limit:2});
      await writeRunFiles(run);
      console.log(JSON.stringify(counts));
      console.log("Saved "+capture.reviewer.model+" readings from "+capture.captured+". No provider was called.");
      if(counts.complete!==2)process.exitCode=2;
    } finally {run.close();}
  }
}catch(error){console.error(error.message);process.exitCode=1;}
