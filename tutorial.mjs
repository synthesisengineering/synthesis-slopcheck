import { readArticle } from "./article-review.mjs";
import { showArticle } from "./article-view.mjs";
import { footbridge } from "./footbridge-reading.mjs";

const isStory = document.body.dataset.example === "library";
const start = document.getElementById("practice-start");
const workspace = document.getElementById("practice-workspace");
const draft = document.getElementById("practice-draft");
const result = document.getElementById("practice-result");
const status = document.getElementById("practice-status");

async function openReview() {
  start.disabled = true;
  try {
    const example = isStory ? (await import("./library-reading.mjs")).libraryStory : footbridge;
    // Each replay recreates the decisions and anchors from the original texts.
    const reading = await readArticle(example.input, () => JSON.stringify(example.reply));
    const restart = !workspace.hidden;
    draft.value = example.input.draft;
    if (isStory) {
      const source = document.getElementById("practice-source");
      source.textContent = example.input.source.text;
      document.getElementById("story-scope").textContent = reading.paragraphCount + " paragraphs · " +
        example.input.draft.split(/\s+/u).length + " words";
    }
    showArticle(result, reading, draft, () => {
      status.textContent = "Practice edit saved. Restart to explore the original reading again.";
    }, {expandStructure:isStory});
    workspace.hidden = false;
    start.textContent = "Restart practice review";
    start.hidden = false;
    document.getElementById("practice-fallback").hidden = true;
    if (!isStory || restart) {
      status.textContent = restart ? "Original draft and review restored." : "Practice review ready.";
      if (!isStory) draft.focus();
    }
  } catch {
    status.textContent = "The interactive review could not open. You can still read the walkthrough.";
    start.textContent = "Try practice review again";
    start.hidden = false;
  } finally {
    start.disabled = false;
  }
}

start.addEventListener("click", openReview);
if (isStory) openReview();
else {
  start.hidden = false;
  document.getElementById("practice-fallback").hidden = true;
}
