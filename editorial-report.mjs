import { ratingDecision } from "./article-review.mjs";
import { factLabels } from "./article-view.mjs";

// Both the printable report and the browser show the reviewer's validated passages.
function reportSections(review) {
  const sections = [];
  const add = (tag, text) => { if (text) sections.push({tag, text}); };
  add("h3", "Writing quality");
  add("p", review.average == null ? "An average requires point scores on all five dimensions."
    : "Story quality · " + review.average + "/100 (equal average of five dimensions).");
  add("p", review.takeaway);
  if (review.writerAnswer) {
    const {question,text,passage,evidence} = review.writerAnswer;
    add("h3", "Your question");
    add("h4", question);
    add("p", text);
    if (passage) {
      add("p", "Your draft · paragraph " + passage.paragraph);
      add("blockquote", passage.quote);
    }
    if (evidence) {
      add("p", evidence.name + " · paragraph " + evidence.paragraph);
      add("blockquote", evidence.quote);
    }
  }
  for (const row of review.profile) {
    add("h4", row.label + " · " + row.rating + (row.points == null ? "" : " (" + row.points + "/100)"));
    add("blockquote", row.quote);
    add("p", row.reason);
    const decision = ratingDecision(row);
    add("p", decision.label + " · " + decision.text);
  }
  if (review.structure) {
    add("h3", "How the passages work together");
    for (const passage of review.structure.passages) add("blockquote", passage.quote);
    add("p", review.structure.reason);
  }
  if (review.plan.length) {
    add("h3", "Edits to consider");
    for (const edit of review.plan) {
      add("blockquote", edit.quote);
      add("p", edit.direction);
      add("p", edit.reason);
      if (edit.replacement) add("p", "Possible wording · " + edit.replacement);
    }
  }
  const notes = review.findings.filter(note => note.kind === "editorial");
  if (notes.length) {
    add("h3", "Other passage notes");
    for (const note of notes) {
      add("blockquote", note.quote);
      add("p", note.reason);
      add("p", note.revision);
    }
  }
  add("h3", "Fact check");
  add("p", review.sourceName ? "Reporting record · " + review.sourceName : "No independent source was supplied.");
  for (const fact of review.facts) {
    add("h4", (fact.proposal?.kind === "contradicted" ? "Possible source conflict" : factLabels[fact.kind]) || "Check with your reporting");
    add("blockquote", fact.quote);
    add("p", fact.reportingQuestion || fact.proposal?.reason || fact.reason);
    if (fact.evidence) {
      add("p", "From the reporting record · " + fact.evidence.name + " · Paragraph " + fact.evidence.paragraph);
      add("blockquote", fact.evidence.quote);
    }
  }
  if (review.factCheckIncomplete) add("p", "The source check is incomplete. Compare the remaining claims with your reporting.");
  else if (!review.facts.length) add("p", "The reviewer returned no individual claims to check.");
  return sections;
}

export function showEditorialReport(container, review, rubric) {
  const sections = reportSections(review);
  container.replaceChildren(...sections.map(({tag, text}) => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }));
  const prefix = {h3:"## ", h4:"### ", blockquote:"> ", p:""};
  const criteria = document.createElement("a");
  criteria.href = "editorial-rubric.json";
  criteria.textContent = "Editorial rubric " + rubric.version;
  container.append(criteria);
  const body = sections.map(({tag,text}) =>
    tag === "blockquote" ? text.split("\n").map(line => "> " + line).join("\n") : prefix[tag] + text
  ).join("\n\n");
  container.dataset.rawMarkdown = body + "\n\n" + criteria.textContent + " · SHA-256 " + rubric.sha256;
}
