// Shared by the mail Worker and the Apps Script bundle built from this file.
function passageSystemPrompt(format, rubric) {
  return format.join("\n") + "\n\n" + JSON.stringify(rubric);
}

function formatPassageReview(raw, draft) {
  const message = "The reviewer returned an unreadable passage report. Please try the review again.";
  let review;
  try {
    const text = raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
    review = JSON.parse(text);
  } catch {
    throw new Error(message);
  }
  if (!review || !Object.prototype.hasOwnProperty.call(review, "change") ||
      !Object.prototype.hasOwnProperty.call(review, "keep") || !Array.isArray(review.checks)) {
    throw new Error(message);
  }
  function passage(item, field) {
    if (!item || typeof item.quote !== "string" || !item.quote.trim() || !draft.includes(item.quote) ||
        typeof item[field] !== "string" || !item[field].trim()) return "";
    return "“" + item.quote + "”\n" + item[field].trim();
  }
  const checks = review.checks.map(item => passage(item, "question")).filter(Boolean);
  if (checks.length !== review.checks.length) checks.push("A returned question could not be linked to the submitted words.");
  return [
    "What to change", passage(review.change, "advice") || "No passage-backed change was returned.", "",
    "What to keep", passage(review.keep, "advice") || "No passage-backed detail to keep was returned.", "",
    "What still needs checking", "No separate reporting record was supplied.",
    checks.join("\n\n") || "The reviewer singled out no specific claim for checking."
  ].join("\n");
}

if (typeof module !== "undefined" && module.exports) {
  const format = require("./passage-format.json");
  const rubric = require("../editorial-rubric.json");
  module.exports = {systemPrompt: passageSystemPrompt(format, rubric), formatPassageReview};
}
