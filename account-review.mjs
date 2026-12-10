import {inputDigest} from "./article-review.mjs";
import {parsedReview} from "./writer-review.mjs";

export const chatApps = {
  chatgpt:{name:"ChatGPT",url:"https://chatgpt.com/"},
  claude:{name:"Claude",url:"https://claude.ai/new"},
  gemini:{name:"Gemini",url:"https://gemini.google.com/app"},
};

export async function chatPacket(input,job) {
  const id=await inputDigest(input);
  return {id,text:job.systemPrompt+"\n\nReturn one JSON object with two keys: reviewId and review. "+
    "Copy this reviewId exactly: "+id+". Put the complete editorial review object described above inside review. "+
    "Return JSON that the writer can paste into Story Review.\n\n"+job.userPrompt};
}

export function returnedReading(text,id) {
  if(!text.trim() || text.length>1000000) throw Error("Paste the complete review reply here.");
  let result;
  try { result=parsedReview(text,null); }
  catch { throw Error("Copy the complete JSON reply, from the opening brace to the closing brace."); }
  if(result?.reviewId!==id) throw Error("This reply belongs to a different draft or reporting record. Copy the current request into your chat.");
  if(!result.review || !Array.isArray(result.review.profile)) throw Error("The reply is missing the five-part review. Ask the chat for the complete response.");
  return JSON.stringify(result.review);
}

export function accountControls(doc) {
  const byId=id=>doc.getElementById(id), panel=byId("own-chat-workflow"), paste=byId("chat-return"), prompt=byId("chat-prompt");
  const app=()=>chatApps[byId("chat-app").value]??chatApps.chatgpt;
  const link=byId("open-chat");
  function destination() {link.textContent="Open "+app().name; link.href=app().url;}
  byId("chat-app").addEventListener("change",destination);
  destination();
  byId("copy-chat-prompt").onclick=async()=>{
    try {await navigator.clipboard.writeText(prompt.value);byId("chat-status").textContent="Copied. Paste the request into your own chat.";}
    catch {prompt.closest("details").open=true;prompt.focus();prompt.select();byId("chat-status").textContent="The request is selected. Use your device’s Copy command.";}
  };
  async function manual(input, job, signal) {
    const packet=await chatPacket(input,job);
    signal.throwIfAborted();
    destination();prompt.value=packet.text; paste.value=""; panel.hidden=false;
    byId("chat-status").textContent="Your request is ready. Choose Copy review request.";
    byId("copy-chat-prompt").focus();
    return new Promise((resolve,reject)=>{
      const reset=()=>{panel.hidden=true;prompt.value="";paste.value="";byId("import-chat").onclick=null;signal.removeEventListener("abort",cancel);};
      const cancel=()=>{reset();reject(signal.reason);};
      signal.addEventListener("abort",cancel,{once:true});
      byId("import-chat").onclick=()=>{
        try {const answer=returnedReading(paste.value,packet.id);reset();resolve(answer);}
        catch(error){byId("chat-status").textContent=error.message;paste.focus();}
      };
    });
  }
  return {manual,app};
}

async function postAccountAction(path) {
  const endpoint = new URL("api/account/" + path, import.meta.url);
  const response = await fetch(endpoint, {method:"POST"});
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "The local connection could not be updated.");
  return data;
}

async function startAccountSignIn(registration) {
  const query = registration ? "?registration=" + encodeURIComponent(registration) : "";
  const {url} = await postAccountAction("connect" + query);
  const destination = new URL(url);
  if (destination.origin !== "https://auth.openai.com" || destination.pathname !== "/api/accounts/authorize" ||
      destination.username || destination.password) throw Error("The OpenAI sign-in address could not be verified.");
  return destination;
}

export async function showBrowserSignIn(doc) {
  const main = doc.getElementById("main");
  const heading = doc.createElement("h2");
  heading.textContent = "Connect Story Review to ChatGPT";
  doc.title = heading.textContent;
  const note = doc.getElementById("chatgpt-status");
  const select = doc.createElement("select");
  select.id = "chatgpt-registration";
  const label = doc.createElement("label");
  label.htmlFor = select.id;
  label.textContent = "Account";
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "note-button";
  button.textContent = "Continue with ChatGPT";
  main.replaceChildren(heading, note, label, select, button);
  button.hidden = label.hidden = select.hidden = true;
  note.textContent = "Checking the connection to your local editor…";
  try {
    const response = await fetch(new URL("api/review",import.meta.url), {cache:"no-store",signal:AbortSignal.timeout(8000)});
    const info = response.ok && await response.json();
    if (info?.installation !== "personal-chatgpt" || !info.account)
      throw Error("Open the personal editor on this computer to connect your ChatGPT account.");
    if (info.account.sharing) {
      note.textContent = "Your ChatGPT plan is connected. Return to your draft and choose Review my draft.";
      return;
    }
    select.replaceChildren(new Option("Add a ChatGPT account", ""),
      ...info.account.registrations.map(row => new Option(row.label,row.id)));
    if (info.account.registration) select.value = info.account.registration;
    else if (info.account.registrations.length === 1) select.value = info.account.registrations[0].id;
    label.hidden = select.hidden = !info.account.registrations.length;
    note.textContent = "OpenAI will open in this tab. Your draft and reporting stay in the original editor.";
    button.hidden = false;
    button.onclick = async () => {
      button.disabled = true;
      try {
        const destination = await startAccountSignIn(select.value);
        doc.defaultView.location.assign(destination.href);
      } catch (error) {
        note.textContent = error.message;
        button.disabled = false;
      }
    };
  } catch (error) { note.textContent = error.message; }
}

export function localAccountControls(doc, refresh) {
  const $=id=>doc.getElementById(id), area=$("local-chatgpt"), note=$("chatgpt-status");
  function waitingMessage(pendingUntil) {
    const time = new Date(pendingUntil).toLocaleTimeString(undefined, {hour:"numeric", minute:"2-digit"});
    return "Finish sign-in in the OpenAI tab, then return here. This editor will wait until " + time + ".";
  }
  function choices(select,rows) {
    const selected=select.value;
    select.replaceChildren(...rows.map(row=>new Option(row.label,row.id)));
    if(rows.some(row=>row.id===selected))select.value=selected;
  }
  function update(config) {
    if(config?.installation!=="personal-chatgpt" || !config.account) {area.hidden=true;return;}
    const a=config.account; area.hidden=false;
    $("chatgpt-browser-tab").hidden = Boolean(a.sharing);
    if(area.previousElementSibling?.id!=="review-availability") $("review-availability").after(area);
    choices($("chatgpt-model"),a.models);
    $("chatgpt-model-wrap").hidden=!a.sharing;
    $("chatgpt-disconnect").hidden=!a.connected;
    $("chatgpt-reload-models").hidden=!a.sharing;
    $("chatgpt-manage").hidden=!a.connected;
    note.textContent = a.notice || (a.pendingUntil > Date.now() ? waitingMessage(a.pendingUntil) :
      a.sharing ? "Using the ChatGPT plan for "+a.label+"." :
      a.connected ? "Signed in. Choose Connect ChatGPT to allow plan usage." :
      "Connect your ChatGPT Plus or Pro plan in a new tab. Your draft and reporting stay here.");
  }
  $("chatgpt-check").onclick=()=>refresh().catch(()=>{note.textContent="Could not read the local connection.";});
  $("chatgpt-disconnect").onclick=async()=>{try{await postAccountAction("disconnect");await refresh();}catch(e){note.textContent=e.message;}};
  $("chatgpt-reload-models").onclick=async()=>{try{await postAccountAction("models");await refresh();}catch(e){note.textContent=e.message;}};
  window.addEventListener("focus",()=>{if(!area.hidden) refresh().catch(()=>{});});
  return {update};
}
