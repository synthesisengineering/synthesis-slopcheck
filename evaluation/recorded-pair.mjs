import {readArticle} from "../article-review.mjs";
import {inputDigest,serializeReview,sha256} from "../review-contract.mjs";

const inputHashes={
  "library-before":"1730d8cf7727dd8840d803da668f24731a90f5018e3e66f041125c028b7fb290",
  "library-after":"79640235b12b0501ed9c8e169a4f0c6b3882b6e3bbaf99707777c0eea56b860b"
};
const rubricVersion="whole-article-2";
const rubricHash="cf76db3c9327be84acda88e4517e1615962423adf372136bf16a33dea5bb5023";
const captured="2026-12-03";
function reviewer(model,modelDigest) {
  const settings={contextTokens:32768,temperature:0,think:false,format:"json",stream:false,
    outputTokenLimit:"Ollama default (num_predict omitted)",modelDigest};
  return {provider:"ollama",model,settings};
}
export const recordedReviewer=reviewer("gemma4:31b","6316f0629137b426c9d9b853ffc4c8209589f30ee39aebede6285096c0ff47e7");
export const recording={
  captured,rubricVersion,rubricHash,reviewer:recordedReviewer,filePrefix:"",
  fingerprint:"f10c755a70ef70eedd1665d83f886029bdb2303c625af06a8ab94f3b2104051d",
  replies:{
    "library-before":"73a593ed46fdd42886aeae423aa5ac2b3c86e187d13f2fd8104616d7923bdb4b",
    "library-after":"3d4e3e494d7d70ce34dfba75beb0be24050f197647a63385e9ab9f58546f05cb"
  }
};
export const secondRecording={
  captured,rubricVersion,rubricHash,
  reviewer:reviewer("gemma4:12b","6114515d63c17436a7c0417d82820ac65ad643e2806c5a3c89cb62846436ed0b"),
  filePrefix:"second-",
  fingerprint:"17e585af20050072e30a20b331f018684d6c73af1aed014971e6d96855f302cf",
  replies:{
    "library-before":"50400c24a86c5492611ba5dc0913490df95aac1b73779bedd44409698090855e",
    "library-after":"6c4121e5e4b6fe56adce019ba71a3b80c3d719281a3d7a4df88d93613b7d0555"
  }
};
async function fetchText(url){
  const response=await fetch(url);
  if(!response.ok)throw new Error("The saved reading could not be loaded.");
  return response.text();
}
export async function readSavedReview(row,capture,load=fetchText) {
  const expected=inputHashes[row.draftId];
  const {draftId,draft,genre,assignment,source}=row;
  const input={draftId,draft,genre,assignment,source};
  if(!expected||await inputDigest(input)!==expected)throw new Error("This saved response belongs to a different draft or assignment.");
  const raw=await load(new URL("./recordings/"+capture.filePrefix+draftId+".json",import.meta.url));
  if(await sha256(raw)!==capture.replies[draftId])throw new Error("The saved model response differs from the capture.");
  const reviewed=await readArticle(input,async()=>raw);
  const result=await serializeReview(input,reviewed,capture.reviewer,capturedRubric(capture));
  if(result.rubricHash!==capture.rubricHash||result.fingerprint!==capture.fingerprint)
    throw new Error("Use the Synthesis Story Review version and rubric identified with this recording.");
  return result;
}
export function capturedRubric(capture) {
  return {version:capture.rubricVersion,hash:capture.rubricHash,engineVersion:"1.0"};
}
export function recordedJudge(row,load) {
  return readSavedReview(row,recording,load);
}
