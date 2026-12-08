(() => {
  "use strict";
  const study=JSON.parse(document.getElementById("study-data").textContent);
  const workspace=document.getElementById("workspace");
  const votes=new Map();
  const independent=study.format==="slopcheck-editor-ballot/1";
  const formats=ballotUI.judgmentFormats;
  const levels=ballotUI.scale.map(level=>level.label);
  const node=(tag,text,cls)=>{
    const element=document.createElement(tag);
    if(text!=null)element.textContent=text;if(cls)element.className=cls;return element;
  };
  function button(label,handler) {
    const b=node("button",label);b.type="button";b.addEventListener("click",handler);return b;
  }
  function formLabel(parent,name,field){
    const label=node("label",name);label.append(field);parent.append(label);return field;
  }
  function details(title,content,open=false) {
    const box=node("details");box.append(node("summary",title),content);box.open=open;return box;
  }
  function select(values,value,change){
    const s=node("select");
    for(const [v,t] of values){const option=node("option",t);option.value=v;s.append(option);}
    s.value=value??"";s.addEventListener("change",()=>change(s.value));return s;
  }
  function textArea(value,change,rows=2) {
    const t=node("textarea");t.rows=rows;t.value=value||"";t.addEventListener("input",()=>change(t.value));return t;
  }
  function download(filename,data) {
    const a=node("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  function blank(c) {
    return {id:c.id,sealed:false,drafts:c.drafts.map(d=>({draft:d.label,ratings:{},quotes:{},notes:{},
      sourceVerdict:"unassessed",factNote:"",factQuote:"",sourceQuote:""}))};
  }
  function quotationProblem(c,ballot) {
    for(const mark of ballot.drafts){
      const draft=c.drafts.find(d=>d.label===mark.draft).draft;
      for(const q of [...Object.values(mark.quotes),mark.factQuote])
        if(q&&!draft.includes(q))return "One quotation in Draft "+mark.draft+" does not match its text. Check the exact words.";
      if(mark.sourceQuote&&!(c.sources ?? (c.source ? [c.source] : [])).some(record=>record.text.includes(mark.sourceQuote)))return "One source quotation does not match the reporting record.";
    }
    return "";
  }
  const title=node("h1",ballotUI.title);
  workspace.append(node("p","Synthesis Story Review","eyeline"),title,
    node("p",ballotUI.intro));
  if(independent){
    const guide=node("dl");
    for(const level of ballotUI.scale)guide.append(node("dt",level.label),node("dd",level.meaning));
    workspace.append(details("How to use the five rating levels",guide));
  }
  const tools=node("section",null,"comparison-tools");
  const editor=node("input");editor.type="text";editor.maxLength=100;editor.autocomplete="off";
  formLabel(tools,ballotUI.editorLabel,editor);
  tools.append(button("Download my judgments",()=>{
    if(!editor.value.trim()){status.textContent="Enter an editor label to distinguish your judgments.";editor.focus();return;}
    if(independent)for(const c of study.cases){
      const mark=votes.get(c.id);
      const problem=mark&&quotationProblem(c,mark);
      if(problem){chooser.value=c.id;draw();status.textContent=problem;return;}
    }
    download(independent?"editor-judgments.json":"comparison-notes.json",{format:independent?formats.independent:formats.comparison,runId:study.runId,
      ...(independent?{order:study.order}:{}),editor:editor.value.trim(),cases:[...votes.values()]});
    const finished=[...votes.values()].filter(c=>c.sealed).length;
    status.textContent=independent
      ? "Saved your work. Finished assignments: "+finished+" of "+study.cases.length+". The coordinator counts only finished assignments."
      : "Saved your comparison notes for the debrief.";
  }));
  const resume=node("input");resume.type="file";resume.accept="application/json,.json";
  resume.addEventListener("change",async()=>{
    try{
      const file=resume.files[0];if(!file)return;
      const b=JSON.parse(await file.text());
      if(!b || !Object.values(formats).includes(b.format)||b.runId!==study.runId||typeof b.editor!=="string"||!Array.isArray(b.cases))
        throw new Error("Choose judgments from this run.");
      if(independent && b.format!==formats.independent)
        throw new Error("This ballot can resume only work saved in the current independent editor ballot. Older files and comparison notes can be read in the comparison report.");
      if(independent && b.order!==study.order)
        throw new Error("Use the original ballot from your coordinator to resume in the same reading order.");
      const restored=new Map();
      for(const saved of b.cases){
        const c=study.cases.find(x=>x.id===saved.id);
        if(!c || restored.has(c.id)||!Array.isArray(saved.drafts)||saved.drafts.length!==c.drafts.length)
          throw new Error("The file has an unrecognized assignment.");
        const fresh=blank(c);
        for(const d of fresh.drafts){
          const a=saved.drafts.find(x=>x.draft===d.draft);if(!a)throw new Error("The draft labels do not match.");
          for(const key of ["ratings","quotes","notes"]) if(a[key]&&typeof a[key]==="object") d[key]=a[key];
          for(const key of ["factNote","factQuote","sourceQuote","sourceVerdict"]) if(typeof a[key]==="string") d[key]=a[key];
        }
        fresh.sealed=saved.sealed===true;restored.set(c.id,fresh);
      }
      votes.clear();for(const [k,v] of restored)votes.set(k,v);editor.value=b.editor;draw();status.textContent="Restored your saved marks.";
    }catch(error){status.textContent=error.message;}
  });
  formLabel(tools,"Resume from a judgment file",resume);
  const status=node("p",null,"status");status.setAttribute("role","status");workspace.append(tools,status);
  const chooser=node("select");
  study.cases.forEach((c,i)=>{const opt=node("option","Assignment "+(i+1)+" of "+study.cases.length);opt.value=c.id;chooser.append(opt);});
  chooser.addEventListener("change",draw);formLabel(workspace,"Choose an assignment",chooser);
  const current=node("section");workspace.append(current);
  function draw(){
    const c=study.cases.find(item=>item.id===chooser.value);if(!c)return;
    current.replaceChildren();
    if(!votes.has(c.id))votes.set(c.id,blank(c));
    const ballot=votes.get(c.id);
    current.append(node("h2","Assignment "+(study.cases.indexOf(c)+1)),node("p",c.assignment||"Read each draft for the five writing qualities."));
    if(independent&&c.genre!=="Auto")current.append(node("p","Article type · "+c.genre));
    if(c.excerpt)current.append(node("p","You are reviewing excerpts. Judge only the submitted text."));
    const sources=c.sources ?? (c.source ? [c.source] : []);
    for(const [i,record] of sources.entries()) {
      const title=record.name?"Read the source · "+record.name:c.sources?"Read reporting record "+(i+1):"Read the reporting record";
      current.append(details(title,node("p",record.text,"preserve-lines"),independent));
    }
    if(!sources.length && independent)current.append(node("p","No reporting record was supplied for this assignment."));
    const cards=node("div",null,"comparison-columns");
    for(const d of c.drafts){
      const mark=ballot.drafts.find(x=>x.draft===d.label);
      const card=node("article",null,"comparison-card");card.append(node("h3","Draft "+d.label));
      const story=node("div",null,"article-text");d.draft.split(/\r?\n/).filter(l=>l.trim()).forEach(p=>story.append(node("p",p)));
      card.append(details("Read the full draft",story,!ballot.sealed));
      const marks=node("div");
      for(const axis of study.axes){
        const group=node("fieldset");group.append(node("legend",axis.label));
        if(axis.question)group.append(node("p",axis.question));
        const ranks=[["","Unassessed"],...levels.map((r,i)=>[String(i+1),r+" ("+(i+1)+"/5)"])];
        formLabel(group,"Your rating",select(ranks,mark.ratings[axis.id]==null?"":String(mark.ratings[axis.id]),
          v=>mark.ratings[axis.id]=v===""?null:Number(v)));
        formLabel(group,"Exact words in this draft",textArea(mark.quotes[axis.id],v=>mark.quotes[axis.id]=v,1));
        formLabel(group,"Why you would change or keep them",textArea(mark.notes[axis.id],v=>mark.notes[axis.id]=v));
        group.disabled=ballot.sealed;marks.append(group);
      }
      const facts=node("fieldset");facts.append(node("legend","Source fidelity"));facts.disabled=ballot.sealed;
      formLabel(facts,"How the draft uses the reporting",select([["unassessed","Unassessed"],["sound","Supported by the source"],["concern","A claim needs attention"],["insufficient record","Insufficient reporting"]],
        mark.sourceVerdict,v=>mark.sourceVerdict=v));
      formLabel(facts,"Exact claim in the draft",textArea(mark.factQuote,v=>mark.factQuote=v,1));
      formLabel(facts,"Exact words in the reporting record",textArea(mark.sourceQuote,v=>mark.sourceQuote=v,1));
      formLabel(facts,"Your source note",textArea(mark.factNote,v=>mark.factNote=v));
      marks.append(facts);card.append(details("Your passage judgments",marks));
      if(ballot.sealed&&!independent)card.append(showReview(c,d,mark,node,levels));
      cards.append(card);
    }
    current.append(cards);
    if(!ballot.sealed){
      const seal=button(ballotUI.finish,()=>{
        const problem=quotationProblem(c,ballot);
        if(problem){status.textContent=problem;return;}
        ballot.sealed=true;draw();status.textContent=ballotUI.notice;
      });
      current.append(node("p",ballotUI.hint),seal);
    } else current.append(node("p","Your independent marks are locked for this assignment. Download them when ready."));
  }
  draw();
})();
