import {sendToEditor} from "./capture.mjs";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:"slopcheck-selection",title:"Review this selection in Synthesis Story Review",contexts:["selection"]});
  chrome.contextMenus.create({id:"slopcheck-page",title:"Preview this article in Synthesis Story Review",contexts:["page"]});
});

async function capture(kind,tab,selection) {
  if (kind === "page") {
    const url = tab?.url;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error("Open a published article, or select a passage.");
    return sendToEditor(url);
  }
  if (kind === "selection" && !selection && tab?.id != null) {
    const [answer] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:() => String(window.getSelection() || "")});
    selection = answer?.result;
  }
  return sendToEditor(selection);
}

chrome.contextMenus.onClicked.addListener((info,tab) => {
  if (!["slopcheck-selection","slopcheck-page"].includes(info.menuItemId)) return;
  capture(info.menuItemId === "slopcheck-page" ? "page" : "selection",tab,info.selectionText)
    .catch(() => chrome.action.setTitle({title:"Open Synthesis Story Review and paste the article or a selection."}));
});

chrome.runtime.onMessage.addListener((message,sender,answer) => {
  if (sender.id !== chrome.runtime.id || !["page","selection","paste"].includes(message?.kind)) return false;
  chrome.tabs.query({active:true,currentWindow:true})
    .then(([tab]) => capture(message.kind,tab,message.kind === "paste" ? message.text : ""))
    .then(()=>answer({ok:true}),error=>answer({ok:false,message:error.message}));
  return true;
});
