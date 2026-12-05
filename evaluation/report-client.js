(() => {
  "use strict";
  const study=JSON.parse(document.getElementById("study-data").textContent);
  const workspace=document.getElementById("workspace");
  const votes=new Map();
  const levels=["Limited","Developing","Mixed","Strong","Standout"];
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
  const title=node("h1","Blinded article comparison");
  workspace.append(node("p","Synthesis SlopCheck","eyeline"),title,
    node("p","Read the assignment and reporting, then mark the anonymous drafts. Open the reviewer’s findings after recording your own. This file works offline."));
  const tools=node("section",null,"comparison-tools");
  const editor=node("input");editor.type="text";editor.maxLength=100;editor.autocomplete="off";
  formLabel(tools,"Editor name or initials",editor);
  tools.append(button("Download my judgments",()=>{
    if(!editor.value.trim()){status.textContent="Enter an editor label to distinguish your judgments.";editor.focus();return;}
    download("editor-judgments.json",{format:"slopcheck-editor-judgments/1",runId:study.runId,
      editor:editor.value.trim(),cases:[...votes.values()]});
    status.textContent="Downloaded your judgments. Return this file to the person running the comparison.";
  }));
  const resume=node("input");resume.type="file";resume.accept="application/json,.json";
  resume.addEventListener("change",async()=>{
    try{
      const file=resume.files[0];if(!file)return;
      const b=JSON.parse(await file.text());
      if(b.format!=="slopcheck-editor-judgments/1"||b.runId!==study.runId||typeof b.editor!=="string"||!Array.isArray(b.cases))
        throw new Error("Choose judgments from this run.");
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
  function showReview(c,d,mark){
    const container=node("section",null,"review-findings");container.append(node("h3","Reviewer’s reading"));
    if(!d.review){container.append(node("p","Review status: "+d.status+". This draft remains in the run count."));return container;}
    const scores=d.review.scorecard;
    if(!scores?.scored) {
      container.append(node("p","This review has no point scores. Its recorded judgments and passages appear below."));
    } else {
      const mean=scores.mean==null ? "Story mean unavailable. Points were recorded for "+scores.scored+" of 5 dimensions."
        : "Story mean · "+scores.mean+"/100 (five equally weighted dimensions)";
      container.append(node("p",mean,"story-average"));
      const lowest=scores.lowest.map(row=>row.label).join(", ");
      const label=scores.scored===5 ? "Lowest" : scores.scored===1 ? "Only scored dimension" : "Lowest among the "+scores.scored+" scored dimensions";
      container.append(node("p",label+" · "+lowest+" ("+scores.lowest[0].points+"/100)"));
    }
    const links=node("ul",null,"score-passages");
    links.setAttribute("aria-label","Scores and passages for Draft "+d.label);
    container.append(links);
    for(const axis of d.review.profile){
      const number=axis.points!=null ? " ("+axis.points+"/100)" : axis.position!=null ? " ("+axis.position+"/5)" : "";
      const block=node("section");
      block.id=c.id+"-"+d.label+"-"+axis.id;block.tabIndex=-1;
      const item=node("li"),link=node("a",axis.label+" "+(axis.points==null?axis.rating:axis.points+"/100"));
      link.href="#"+block.id;item.append(link);links.append(item);
      block.append(node("h4",axis.label+" · "+axis.rating+number),
        node("p","Paragraph "+axis.paragraph,"caption"),node("blockquote",axis.quote),node("p",axis.reason));
      const advice=axis.recommendation?.text || axis.nextStep;
      if(advice)block.append(node("p",advice));
      const human=mark.ratings[axis.id];
      if(human!=null)block.append(node("p","Your reading · "+levels[human-1]+" ("+human+"/5)","caption"));
      if(mark.quotes[axis.id])block.append(node("blockquote",mark.quotes[axis.id]));
      if(mark.notes[axis.id])block.append(node("p",mark.notes[axis.id]));
      container.append(block);
    }
    const fact=d.review.factCheck;
    container.append(node("h4","Fact check"),node("p",fact.status==="no-source"?"No reporting record was supplied.":
      fact.status==="partial"?"Partial check. Some claims still need checking.":"Checked claims against the supplied reporting."));
    if(mark.sourceVerdict!=="unassessed")container.append(node("p","Your source judgment · "+mark.sourceVerdict,"caption"));
    if(mark.factQuote)container.append(node("blockquote",mark.factQuote));
    if(mark.sourceQuote)container.append(node("blockquote",mark.sourceQuote));
    if(mark.factNote)container.append(node("p",mark.factNote));
    if(!fact.claims.length)container.append(node("p","No claim findings were returned."));
    for(const claim of fact.claims){
      const section=node("section");section.append(node("p",claim.kind==="source-match"?"Proposed source match":claim.kind,"caption"),
        node("blockquote",claim.quote),node("p",claim.reason));
      if(claim.evidence)section.append(node("p","From the reporting · paragraph "+claim.evidence.paragraph,"caption"),node("blockquote",claim.evidence.quote));
      container.append(section);
    }
    return container;
  }
  function draw(){
    const c=study.cases.find(item=>item.id===chooser.value);if(!c)return;
    current.replaceChildren();
    if(!votes.has(c.id))votes.set(c.id,blank(c));
    const ballot=votes.get(c.id);
    current.append(node("h2","Assignment "+(study.cases.indexOf(c)+1)),node("p",c.assignment||"Read each draft for the five writing qualities."));
    if(c.source)current.append(details("Read the source · "+c.source.name,node("p",c.source.text,"preserve-lines")));
    const cards=node("div",null,"comparison-columns");
    for(const d of c.drafts){
      const mark=ballot.drafts.find(x=>x.draft===d.label);
      const card=node("article",null,"comparison-card");card.append(node("h3","Draft "+d.label));
      const story=node("div",null,"article-text");d.draft.split(/\r?\n/).filter(l=>l.trim()).forEach(p=>story.append(node("p",p)));
      card.append(details("Read the full draft",story,!ballot.sealed));
      const marks=node("div");
      for(const axis of study.axes){
        const group=node("fieldset");group.append(node("legend",axis.label));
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
      if(ballot.sealed)card.append(showReview(c,d,mark));cards.append(card);
    }
    current.append(cards);
    if(!ballot.sealed){
      const reveal=button("Reveal reviews for this assignment",()=>{
        for(const mark of ballot.drafts){
          const draft=c.drafts.find(d=>d.label===mark.draft).draft;
          for(const q of [...Object.values(mark.quotes),mark.factQuote]) if(q&&!draft.includes(q)){status.textContent="One quotation in Draft "+mark.draft+" does not match its text. Check the exact words.";return;}
          if(mark.sourceQuote&&!c.source?.text.includes(mark.sourceQuote)){status.textContent="One source quotation does not match the reporting record.";return;}
        }
        ballot.sealed=true;draw();status.textContent="Your independent marks are locked for this assignment. Reviewer findings are now visible.";
      });
      current.append(node("p","Opening the reviews locks your independent marks. Empty ratings stay unassessed."),reveal);
    } else current.append(node("p","Your independent marks are locked for this assignment. Download them when ready."));
  }
  draw();
})();
