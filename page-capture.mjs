// This function also runs as a saved bookmark on a publisher's page; keep it self-contained.
function captureFromPublisher(target) {
  const origin = new URL(target).origin;
  const selection = String(window.getSelection() || "");
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,"0")).join("");
  const opened = window.open(target+"#capture-v2="+nonce,"_blank");
  if (!opened) { window.alert("Allow Synthesis Story Review to open the editor, or paste the article into Synthesis Story Review."); return; }
  const timer = window.setTimeout(clean,30000);
  function clean() { window.clearTimeout(timer); window.removeEventListener("message",receive); }
  function receive(event) {
    if (event.origin !== origin || event.source !== opened || event.data?.ready !== nonce) return;
    const data = selection.trim() ? {kind:"selection",value:selection} : {kind:"url",value:window.location.href};
    opened.postMessage({capture:nonce,...data},origin);
    clean();
  }
  window.addEventListener("message",receive);
}

export function editorBookmark(editorAddress) {
  const target = new URL(editorAddress);
  target.search = "";
  target.hash = "";
  target.username = "";
  target.password = "";
  const call = "(" + captureFromPublisher.toString() + ")(" + JSON.stringify(target.href) + ")";
  return "javascript:" + encodeURIComponent(call);
}

export function installPageCapture(draft,status) {
  const bookmark = document.querySelector(".bookmarklet");
  if (bookmark) bookmark.href = editorBookmark(location.href);
  if (location.hash.startsWith("#url=")) {
    const value = new URLSearchParams(location.hash.slice(1)).get("url");
    history.replaceState(null,"",location.pathname+location.search);
    try {
      const link = new URL(value);
      if (!["http:","https:"].includes(link.protocol) || link.username || link.password) throw new Error();
      if (!draft.value) {
        draft.value = link.href;
        draft.dispatchEvent(new Event("input",{bubbles:true}));
        status("Choose Preview article to import this page.");
      }
    } catch { status("Paste the public article link or the text you want to review."); }
    return;
  }
  const match = /^#capture(-v2)?=([a-f0-9]{32})$/.exec(location.hash);
  if (!match) return;
  const opener = window.opener;
  // A bookmark saved before the move sends text only to the old origin. Return its popup there.
  if (!match[1] && opener && location.origin === "https://storyreview.synthesiswork.org") {
    location.replace("https://tools.synthesiswriting.org/slopcheck/legacy-editor" + location.hash);
    return;
  }
  history.replaceState(null,"",location.pathname+location.search);
  if (!opener) { status("Paste the article or a selection from the page you were reading."); return; }
  const nonce = match[2];
  const timer = setTimeout(() => { cleanup(); status("The page could not pass its text. Paste the article or a link."); },15000);
  function cleanup() { clearTimeout(timer); window.removeEventListener("message",receive); window.opener=null; }
  function receive(event) {
    const data = event.data;
    if (event.source !== opener || data?.capture !== nonce || !["selection","url"].includes(data.kind) || typeof data.value !== "string") return;
    cleanup();
    if (draft.value) return;
    draft.value = data.value;
    draft.dispatchEvent(new Event("input",{bubbles:true}));
    if (data.kind === "selection") draft.dispatchEvent(new Event("slopcheck-selection"));
    status(data.kind === "selection" ? "Selected text is ready to review." : "Choose Preview article to import this page.");
  }
  window.addEventListener("message",receive);
  // Only a one-use handshake identifier leaves the editor. The publisher sends text to the exact editor origin.
  opener.postMessage({ready:nonce},"*");
}
