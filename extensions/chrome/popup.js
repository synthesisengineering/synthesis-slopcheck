const notice = document.getElementById("capture-status");
async function transfer(kind) {
  try {
    const text = kind === "paste" ? document.getElementById("paste-area").value : "";
    const result = await chrome.runtime.sendMessage({kind,text});
    if (!result?.ok) throw new Error(result?.message || "Open the editor and paste this passage.");
    window.close();
  } catch (error) { notice.textContent = error.message; }
}
for (const kind of ["page","selection","paste"]) {
  document.getElementById("check-"+kind).addEventListener("click",()=>transfer(kind));
}
