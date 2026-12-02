import { readArticle } from "./article-review.mjs";
import { showArticle } from "./article-view.mjs";
import { footbridge } from "./footbridge-reading.mjs";

const start = document.getElementById("practice-start");
const workspace = document.getElementById("practice-workspace");
const draft = document.getElementById("practice-draft");
const result = document.getElementById("practice-result");
const status = document.getElementById("practice-status");

start.addEventListener("click", async () => {
  start.disabled = true;
  try {
    // Parse the saved reply afresh so every restart gets independent editorial decisions.
    const reading = await readArticle(footbridge.input, () => JSON.stringify(footbridge.reply));
    const restarting = !workspace.hidden;
    draft.value = footbridge.input.draft;
    showArticle(result, reading, draft, () => {
      status.textContent = "Practice edit saved. Restart to explore the original reading again.";
    });
    workspace.hidden = false;
    start.textContent = "Restart practice review";
    status.textContent = restarting ? "Original draft and review restored." : "Practice review ready.";
    draft.focus();
  } catch {
    status.textContent = "The practice review could not open. You can still follow the four decisions above.";
  } finally {
    start.disabled = false;
  }
});
start.hidden = false;
document.getElementById("practice-fallback").hidden = true;
