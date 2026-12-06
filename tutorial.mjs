import { readArticle } from "./article-review.mjs";
import { showArticle } from "./article-view.mjs";
import { paragraphs } from "./writer-review.mjs";
import { footbridge } from "./footbridge-reading.mjs";

const isStory = document.body.dataset.example === "library";
const start = document.getElementById("practice-start");
const workspace = document.getElementById("practice-workspace");
const draft = document.getElementById("practice-draft");
const result = document.getElementById("practice-result");
const status = document.getElementById("practice-status");

function openLinkedMaterial() {
  if (!isStory || workspace.hidden) return;
  const material = location.hash === "#original-story" ? draft : location.hash === "#original-record" ? document.getElementById("practice-source") : null;
  if (!material) return;
  const details = material.closest("details");
  details.open = true;
  details.scrollIntoView({block:"start"});
  details.querySelector("summary").focus({preventScroll:true});
}

function updateStoryLength() {
  if (!isStory) return;
  const count = paragraphs(draft.value).length;
  const words = draft.value.trim() ? draft.value.trim().split(/\s+/u).length : 0;
  document.getElementById("story-scope").textContent = count + (count === 1 ? " paragraph" : " paragraphs") +
    " · " + words + (words === 1 ? " word" : " words");
}

draft.addEventListener("input", () => {
  updateStoryLength();
  result.replaceChildren();
  status.textContent = "Practice draft changed. Restart practice review to restore the original article and its ratings.";
});

async function openReview() {
  start.disabled = true;
  try {
    const example = isStory ? (await import("./library-reading.mjs")).libraryTrial : footbridge;
    // Each replay recreates the decisions and anchors from the original texts.
    const reading = await readArticle(example.input, () => JSON.stringify(example.reply));
    const restart = !workspace.hidden;
    draft.value = example.input.draft;
    if (isStory) {
      const source = document.getElementById("practice-source");
      source.textContent = example.input.source.text;
      updateStoryLength();
    }
    showArticle(result, reading, draft, decision => {
      updateStoryLength();
      if (decision?.decisionOnly) return;
      status.textContent = decision?.restored ? "Original practice draft restored." : "Edit saved to your practice draft.";
    }, {expandStructure:isStory});
    workspace.hidden = false;
    start.textContent = "Restart practice review";
    start.hidden = false;
    document.getElementById("practice-fallback").hidden = true;
    if (!restart) openLinkedMaterial();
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
if (isStory) {
  window.addEventListener("hashchange", openLinkedMaterial);
  openReview();
} else {
  start.hidden = false;
  document.getElementById("practice-fallback").hidden = true;
}
