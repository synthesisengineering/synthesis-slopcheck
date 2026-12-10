import {articleRequest,genres,readArticle} from "../engine/article-review.mjs";
import {reviewInput} from "../engine/review-contract.mjs";
import {showArticle} from "../engine/article-view.mjs";
import {blockSnapshot,editorBridge} from "./blocks.mjs";
import {serviceReading} from "./service-reading.mjs";

const config=window.synthesisStoryReview, wp=window.wp;
const translate=text=>wp.i18n.__(text,"synthesis-story-review");
function node(tag,text,cls) {
  const element=document.createElement(tag);
  if (text) element.textContent=translate(text);
  if (cls) element.className=cls;
  return element;
}
function button(label,fn,primary=false) {
  const control=node("button",label,primary?"primary":"secondary");
  control.type="button";
  control.addEventListener("click",fn);
  return control;
}
function field(parent,label,type="textarea") {
  const container=node("label"), input=node(type);
  container.append(node("span",label),input);
  parent.append(container);
  return input;
}
function details(title) {
  const group=node("details");
  group.append(node("summary",title));
  return group;
}
function link(text,path) {
  const a=node("a",text);
  a.href=path;
  return a;
}
function frame(host) {
  const root=host.attachShadow({mode:"open"});
  for (const href of ["engine/review.css","assets/panel.css"]) {
    const css=node("link"); css.rel="stylesheet"; css.href=new URL(href,config.base).href; root.append(css);
  }
  root.addEventListener("click",event=>{
    const anchor=event.target.closest?.("a[href]");
    const href=anchor?.getAttribute("href") || "";
    if (href.startsWith("#") && href.length>1) {
      const target=root.getElementById(href.slice(1));
      if (target) {event.preventDefault(); if (target.tagName==="DETAILS") target.open=true; target.scrollIntoView({block:"start"});}
    } else if (/^(quality-profile|faq|article-example)\.html(?:#|$)/u.test(href)) {
      anchor.href=new URL(href,"https://storyreview.synthesiswork.org/").href;
      anchor.target="_blank"; anchor.rel="noopener";
    }
  });
  const main=node("section",null,"workspace");
  root.append(main);
  return main;
}
function about(parent) {
  const box=details("About the review");
  const note=node("p");
  note.append("The editorial rubric comes from ",link("Synthesis Writing","https://synthesiswork.org/writing/"),
    ", part of the ",link("Synthesis Work System","https://synthesiswork.org/"),". ",
    link("Synthesis Engineering","https://synthesiswork.org/engineering/")," maintains the ",
    link("open-source reviewer","https://github.com/synthesisengineering/synthesis-story-review"),".");
  box.append(note); parent.append(box);
}
function showReading(host,input,reading,bridge,onEdit=()=>{}) {
  host.replaceChildren();
  const copy=details(bridge?"Reviewed text":"Read and edit the practice copy");
  const textarea=field(copy,bridge?"Text submitted for this review":"Practice story"); textarea.rows=9;
  textarea.value=input.draft;
  if (bridge) textarea.readOnly=true;
  const body=node("div"); body.className="results";
  host.append(body,copy);
  const draftBridge={...bridge,find(range) {
    if (bridge?.find(range)) return true;
    copy.open=true;textarea.focus();textarea.setSelectionRange(range.start,range.end);
    return true;
  }};
  showArticle(body,reading,textarea,onEdit,{editorBridge:draftBridge});
}
async function practice(host) {
  host.replaceChildren();
  let input,reading;
  try {
    const reply=await fetch(new URL("assets/practice.json",config.base),{credentials:"same-origin"});
    if (!reply.ok) throw new Error();
    const saved=await reply.json();
    input=saved.input;
    reading=await serviceReading(input,saved.review);
  } catch {
    const message=node("p","The installed library example could not be opened. Reload the page or ask the administrator to check the plugin files.");
    message.setAttribute("role","alert");host.append(message);return;
  }
  const heading=node("h1","Thursday after six");
  host.append(node("p","Practice review","eyebrow"),heading,node("p","A library tried staying open late. Does its gate count support the lead? Try an edit or keep a passage here. Only this practice copy changes.","intro"));
  const records=details("Read the gate log and board notice");
  records.append(node("p",input.source.text,"source-text"));
  host.append(records);
  const result=node("div"); host.append(result);
  showReading(result,input,reading);
  host.append(node("p","This saved reading works without a provider account. Your choices last while this page is open.","subtle"));
  about(host);
}
function mountEditor(host,postId) {
  const main=frame(host);
  const post=()=>wp.data.select("core/editor"), blocks=()=>wp.data.select("core/block-editor");
  const title=node("h2","A second read");
  const intro=node("p","Check your story against your reporting. You choose the wording that reaches readers.","intro");
  const tryIt=button("Try the library example",async()=>{
    if (!sample.hidden) {sample.hidden=true; tryIt.setAttribute("aria-expanded","false"); return;}
    sample.hidden=false; tryIt.setAttribute("aria-expanded","true");
    if (!sample.hasChildNodes()) await practice(sample);
    sample.scrollIntoView({block:"start"});
  });
  const sample=node("section",null,"practice-inline"); sample.hidden=true; tryIt.setAttribute("aria-expanded","false");
  main.append(title,intro,tryIt,sample);
  if (config.mode==="demo" || !config.enabled) {
    main.append(node("p","Live reviews are off for this account. The library example is ready to use."));
    if (config.adminUrl) main.append(link("Review connection settings",config.adminUrl));
    about(main);
    return;
  }
  const form=node("div",null,"story-form"), scope=field(form,"Reading scope","select");
  for (const [name,value] of [["Whole story","whole"],["Selected block and its contents","excerpt"]]) { const o=node("option",name);o.value=value;scope.append(o); }
  const count=node("p",null,"subtle"); form.append(count);
  let chosen=null;
  const updateCount=()=>{
    const selected=blocks().getSelectedBlockClientId();
    if (selected) chosen=selected;
    const snapshot=blockSnapshot(wp,scope.value==="excerpt" ? (chosen || "no-selection") : null);
    const words=snapshot.draft.trim().split(/\s+/u).filter(Boolean).length;
    const name=post().getEditedPostAttribute("title") || "Untitled post";
    count.textContent=name+" · "+words+" words"+(scope.value==="excerpt"?" in the selected excerpt":" in the current post")+
      (snapshot.coverage ? " · "+(snapshot.coverage.components.length+snapshot.coverage.additional)+" non-text components identified" : "");
  };
  const genre=field(form,"Article type","select");
  for (const g of genres) {const o=node("option",g==="Auto"?"Identify from my story":g);o.value=g;genre.append(o);}
  const sources=node("fieldset"); sources.append(node("legend","Reporting to check"));
  const fields=[];
  function addSource() {
    if(fields.length>=32) return;
    const group=node("div",null,"source-input");
    const name=field(group,"Name of the record","input"), text=field(group,"Passage from the record");
    const url=field(group,"Link to this record (optional)","input");
    url.type="url"; url.maxLength=4096;
    text.rows=3; sources.append(group); fields.push({name,text,url});
  }
  addSource();
  const add=button("Add another record",addSource);
  form.append(sources,add);
  const audience=field(form,"Audience or assignment (optional)");
  const question=field(form,"What would you like a second opinion on? (optional)");
  const destination=config.mode==="private" ? "Your publisher’s service at "+config.destination : "Your site’s "+config.destination+" connection";
  const notice=destination+" receives the story, any reporting, and your question when you run the review. Your site covers model usage. "+
    (config.mode==="private" ? config.retention : "The plugin keeps a receipt for 24 hours. The provider and host set their own retention policies.")+
    " Review notes stay in this tab. WordPress can autosave edits you choose.";
  const status=node("p",null,"status"); status.setAttribute("role","status");
  const result=node("div"), endpoint="/synthesis-story-review/v1/posts/"+postId+"/reviews";
  let previous=null, busy=false;
  const check=button("Check this attempt",async()=>{
    if (!previous) return;
    try {
      const data=await wp.apiFetch({path:endpoint+"/"+previous.operation});
      status.textContent="Review status: "+data.state+". "+
        (data.state==="pending"?"The service is still working.":"A new review is a separate request against the site allowance.");
    } catch {status.textContent="The site could not find this receipt. A new review may use another allowance.";}
  });
  check.hidden=true;
  const retry=button("Retrieve this private review",()=>submit(true)); retry.hidden=true;
  async function submit(replay=false) {
    if (busy) return;
    busy=true; run.disabled=true; retry.disabled=true;
    try {
      if (!replay) {
        const selection=scope.value==="excerpt"?(chosen || "no-selection"):null;
        const snapshot=blockSnapshot(wp,selection);
        const records=fields.map(({name,text,url})=>({
          name:name.value.trim(),text:text.value,...(url.value.trim()?{url:url.value.trim()}:{})
        })).filter(record=>record.name || record.text.trim() || record.url);
        const input=reviewInput({draftId:"post-"+postId,draft:snapshot.draft,genre:genre.value,...(selection?{excerpt:true}:{}),
          ...(records.length?{sources:records}:{}),...(audience.value.trim()?{assignment:audience.value.trim()}:{}),
          ...(question.value.trim()?{question:question.value.trim()}:{}),...(snapshot.coverage?{coverage:snapshot.coverage}:{})});
        previous={operation:crypto.randomUUID(),input,snapshot,selection};
      }
      status.textContent="Reading your story and the reporting you supplied…";
      const {input,snapshot,selection,operation}=previous;
      const games=JSON.parse(articleRequest(input).userPrompt).gameListings;
      const data=await wp.apiFetch({path:endpoint,method:"POST",data:{operation,input,...(games?{games}:{})}});
      const reading=data.mode==="native" ? await readArticle(input,async()=>data.raw) : await serviceReading(input,data.review);
      showReading(result,input,reading,editorBridge(wp,snapshot,selection),()=>updateCount());
      const reviewer=data.mode==="native" ? data.model : data.review?.reviewer?.model;
      status.textContent=(reviewer ? "Reviewed with "+reviewer+". " : "Review ready. ")+"Select a passage to try an edit in the open post.";
      check.hidden=true; retry.hidden=true;
      result.scrollIntoView({block:"start"});
    } catch (error) {
      status.textContent=error.message || "The connection ended before the site returned a review. Your draft is still open.";
      if (previous) {check.hidden=false; retry.hidden=config.mode!=="private"; run.textContent=translate("Start a new review");}
    } finally {busy=false;run.disabled=false;retry.disabled=false;}
  }
  const run=button("Run review",()=>submit(false),true);
  form.append(node("p",notice,"privacy"),run,check,retry,status);
  main.append(form,result); about(main);
  scope.addEventListener("change",updateCount); updateCount();
  // Calculate the count when the blocks or selection change, while this panel is visible.
  let lastBlocks, lastSelection,lastTitle;
  return wp.data.subscribe(()=>{
    if (!host.isConnected) return;
    const tree=blocks().getBlocks(), selected=blocks().getSelectedBlockClientId(), headline=post().getEditedPostAttribute("title");
    if(tree!==lastBlocks || selected!==lastSelection || headline!==lastTitle) {
      lastBlocks=tree;lastSelection=selected;lastTitle=headline;updateCount();
    }
  });
}

async function initialize() {
  const standalone=document.getElementById("synthesis-story-review-practice");
  if (standalone) {await practice(frame(standalone));return;}
  const {PluginSidebar,PluginSidebarMoreMenuItem}=wp.editor;
  const {createElement:h,Fragment,useEffect,useRef}=wp.element;
  const sessions=new Map();
  function Panel() {
    const mount=useRef(null);
    useEffect(()=>{
      const postId=wp.data.select("core/editor").getCurrentPostId();
      if (!postId) return;
      let session=sessions.get(postId);
      if (!session) {
        for (const old of sessions.values()) old.unsubscribe?.();
        sessions.clear();
        const host=document.createElement("div"); host.className="story-review-panel";
        session={host,unsubscribe:mountEditor(host,postId)}; sessions.set(postId,session);
      }
      mount.current.append(session.host);
      return ()=>session.host.remove();
    },[]);
    return h("div",{ref:mount});
  }
  const icon=h("svg",{xmlns:"http://www.w3.org/2000/svg",viewBox:"0 0 24 24",width:24,height:24,"aria-hidden":true},
    h("path",{fill:"currentColor",d:"M3 3h13v2H5v14h14v-8h2v10H3zm5 5h6v2H8zm0 4h4v2H8zm6 3 6-9 2 1-6 9-3 1z"}));
  wp.plugins.registerPlugin("synthesis-story-review",{icon,render:()=>h(Fragment,null,
    h(PluginSidebarMoreMenuItem,{target:"review",icon},translate("Story Review")),
    h(PluginSidebar,{name:"review",title:translate("Story Review"),icon},h(Panel)))});
}
if (document.readyState==="loading") document.addEventListener("DOMContentLoaded",initialize,{once:true});
else initialize();
