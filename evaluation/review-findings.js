function showReview(c,d,mark,node,levels){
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
