import {libraryStory,libraryTrial} from "../library-reading.mjs";
import {readArticle} from "../article-review.mjs";
import {serializeReview} from "../review-contract.mjs";

const earlier = "Longer Thursday hours brought twice as many people to the library.";
const later = "The gate logged 12 entries in one hour the previous Thursday and 24 entries in three hours on the first late Thursday.";
const assignment = "Report what the library's first late Thursday meant for visitors and what the gate log can establish.";
export const workedReviewer = {provider:"editorial-example",model:"Worked library reading",settings:{}};

export function demoCases() {
  const original={...libraryStory.input,caseId:"library-evening",assignment};
  return [{...original,draftId:"library-before",writer:"Earlier draft"},
    {...original,draft:original.draft.replace(earlier,later),draftId:"library-after",writer:"Revised draft"}];
}

// Two purpose-written editorial readings. The worked comparison never calls a model.
export async function workedJudge(row, {pointScores=false}={}) {
  const examples=demoCases();
  if (!examples.some(sample=>sample.draft===row.draft) || row.source?.text!==libraryStory.input.source.text)
    throw new Error("The worked readings belong to the two supplied library drafts and gate log.");
  const answer=structuredClone(pointScores ? libraryTrial.reply : libraryStory.reply);
  if (row.draft===examples[1].draft) {
    Object.assign(answer.profile.find(r=>r.id==="clarity"),{
      ...(pointScores ? {points:82} : {}),rating:"Strong",quote:later,reason:"The lead names what the gate counted and gives both observation periods. Readers can compare entries without inferring a count of different people.",
      nextStep:"Keep both time windows in the lead. Paragraph five explains how one visitor could count twice."
    });
    answer.structure={passages:[{paragraph:2,quote:later},{paragraph:5,quote:"A reader who went out for dinner and came back made two entries."}],
      reason:"The lead counts entries over two periods and the later example explains how an entry differs from a person."};
    answer.findings=[];
    if (pointScores) answer.plan=answer.plan.filter(item=>item.paragraph!==2);
    answer.facts=[
      {paragraph:2,quote:"12 entries in one hour",kind:"supported",reason:"The April 2 log covers 5 p.m. through 6 p.m. and records 12 entries.",
        evidence:{paragraph:1,quote:"12 entries from 5 p.m. to the 6 p.m. close on April 2."}},
      {paragraph:2,quote:"24 entries in three hours",kind:"supported",reason:"The April 9 log covers 5 p.m. through 8 p.m. and records 24 entries.",
        evidence:{paragraph:1,quote:"On April 9, the first late Thursday, 24 entries from 5 p.m. to the 8 p.m. close."}},
      libraryStory.reply.facts[2]
    ];
  }
  const normalized=await readArticle(row,async()=>JSON.stringify(answer));
  const {draftId,draft,genre,source,assignment}=row;
  return serializeReview({draftId,draft,genre,source,assignment},normalized,workedReviewer);
}
