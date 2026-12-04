const editorUrl = "https://tools.synthesiswriting.org/slopcheck/";

function waitForEditor(tabs,tab) {
  if (tab.status === "complete") return Promise.resolve();
  return new Promise((resolve,reject) => {
    function finish(error) {
      clearTimeout(timer);
      tabs.onUpdated.removeListener(changed);
      tabs.onRemoved.removeListener(removed);
      if (error) reject(error); else resolve();
    }
    function changed(id,info) { if (id === tab.id && info.status === "complete") finish(); }
    function removed(id) { if (id === tab.id) finish(new Error("The editor tab was closed.")); }
    const timer = setTimeout(()=>finish(new Error("The editor took too long to open.")),20000);
    tabs.onUpdated.addListener(changed);
    tabs.onRemoved.addListener(removed);
    tabs.get(tab.id).then(current=>{ if (current.status === "complete") finish(); },finish);
  });
}

export async function sendToEditor(value, extension = chrome) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Select a passage on the page or paste text here.");
  const tab = await extension.tabs.create({url:editorUrl});
  await waitForEditor(extension.tabs,tab);
  const [outcome] = await extension.scripting.executeScript({
    target:{tabId:tab.id},args:[value,editorUrl],func:(text,expected) => {
      if (location.origin+location.pathname !== expected) return false;
      const draft = document.querySelector("textarea#content");
      if (!draft || draft.value) return false;
      draft.value = text;
      draft.dispatchEvent(new Event("input",{bubbles:true}));
      draft.dispatchEvent(new Event("slopcheck-selection"));
      draft.focus();
      return true;
    }
  });
  if (!outcome?.result) throw new Error("The text could not be transferred. Paste it into the editor.");
}
