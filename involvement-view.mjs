import {estimateInvolvement, validReference} from "./involvement.mjs";

const scope=document.getElementById("origin-scope");
const form=document.getElementById("origin-form");
const result=document.getElementById("origin-result");
let reference;
try {
  const response=await fetch("./involvement-profile.json",{cache:"no-store"});
  if (response.ok) reference=await response.json();
} catch { /* The editor remains independently usable without a reference. */ }
if (validReference(reference)) {
  scope.textContent="Reference set · " + reference.description + " Source: " + reference.source;
  document.getElementById("origin-choice").textContent=reference.genre+" in "+reference.language+" within the reference described above";
  form.hidden=false;
} else {
  scope.textContent="This installation has no validated reference set for estimating drafting origin. You can still get a full writing review.";
}

form.addEventListener("input",()=>{result.hidden=true; result.replaceChildren();});
form.addEventListener("submit",event=>{
  event.preventDefault();
  const choice=document.getElementById("origin-match").value;
  const reading=estimateInvolvement(document.getElementById("origin-text").value,reference,{
    language:reference.language,genre:reference.genre,matchesReference:choice!=="other",mixed:choice==="mixed",
  });
  result.replaceChildren();
  function line(tag,text) { const node=document.createElement(tag); node.textContent=text; result.append(node); }
  if (reading.status==="estimated") {
    line("h2","Estimated likelihood of model drafting · "+reading.score+"/100");
    const {matched,heldOut}=reading;
    line("p","Among reference texts with similar patterns, "+matched.model+" of "+(matched.model+matched.human)+" were model-drafted. In an independent test group, "+heldOut.model+" of "+(heldOut.human+heldOut.model)+" were model-drafted.");
    line("p","The 95% sampling interval for the reference group is "+reading.interval.join("–")+"%. The reference contained "+reading.referenceShare+"% model drafts overall. A different mix of writers and models can change the estimate.");
    line("p","This number describes a comparison across whole drafts. It cannot tell you which words a person wrote or whether they used an editing tool.");
    if (reading.score===100) line("p","A score of 100 is rounded from the observed share in this sample. A human could still have written this draft.");
  } else {
    line("h2","No estimate for this draft");
    line("p",reading.reason);
  }
  result.hidden=false;
});
