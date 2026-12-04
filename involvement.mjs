// Optional, browser-local estimate. The article quality reviewer does not import this module.
export const methodVersion = "draft-origin/1";
const sampleWords = 120;
const widths = 8;
const bins = 5;

export function measurements(draft) {
  if (typeof draft !== "string" || draft.length > 48000) return null;
  const words = draft.trim().match(/\S+/gu) ?? [];
  if (words.length < sampleWords) return null;
  // Three equal windows keep document length from becoming a proxy for authorship.
  const width = sampleWords / 3;
  const middle = Math.floor((words.length - width) / 2);
  const sample = [...words.slice(0,width), ...words.slice(middle,middle+width), ...words.slice(-width)];
  const sizes = sample.map(word => Array.from(word.replace(/[^\p{L}\p{N}]/gu,"")).length);
  const rate = pattern => sample.filter(word => pattern.test(word)).length / sampleWords;
  return [sizes.reduce((a,b)=>a+b,0)/sampleWords, sizes.filter(n=>n>=8).length/sampleWords,
    new Set(sample.map(word=>word.toLowerCase().replace(/[^\p{L}\p{N}]/gu,""))).size/sampleWords,
    rate(/[.!?]["'”’)]*$/u), rate(/[,;:]/u), rate(/\p{N}/u), rate(/["“”]/u), rate(/^(?:and|but|or|so|yet)$/iu)];
}

export function referenceBand(values, model) {
  const signal=values.reduce((sum, value, i)=>sum+(value-model.center[i])*model.weights[i],0);
  const rank=model.cuts.findIndex(cut=>signal<cut);
  return rank<0 ? bins-1 : rank;
}

function validArray(list, size) {
  return Array.isArray(list) && list.length===size && list.every(Number.isFinite);
}

function validCounts(row) {
  return row && [row.human,row.model].every(value=>Number.isSafeInteger(value) && value>=0 && value<=10000000);
}

export function validReference(p) {
  if (!p || p.method!==methodVersion || ![p.id,p.description,p.language,p.genre,p.source].every(
    v=>typeof v==="string" && v.trim().length>0 && v.length<=500)) return false;
  if (p.language.toLowerCase()!=="english") return false;
  if (!p.linear || !validArray(p.linear.center,widths) || !validArray(p.linear.weights,widths) ||
      !validArray(p.linear.cuts,bins-1) || !p.linear.cuts.every((v,i,a)=>!i || v>a[i-1])) return false;
  return [p.calibration,p.test].every(rows=>Array.isArray(rows) && rows.length===bins && rows.every(validCounts)) &&
    [p.calibration,p.test].every(rows=>["human","model"].every(k=>rows.reduce((sum,r)=>sum+r[k],0)>=100));
}

export function publicReference(ref) {
  if (!validReference(ref)) throw new TypeError("Supply a valid drafting-origin reference profile.");
  const {method,id,description,language,genre,source,linear,calibration,test}=ref;
  const counts=rows=>rows.map(({human,model})=>({human,model}));
  return {method,id,description,language,genre,source,
    linear:{center:linear.center,weights:linear.weights,cuts:linear.cuts},
    calibration:counts(calibration),test:counts(test)};
}

// Wilson's 95 percent interval for the model-drafted share of a reference band.
function interval(k, n) {
  const p=k/n, z=1.959964, denom=1+z*z/n;
  const middle=(p+z*z/(2*n))/denom;
  const spread=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/denom;
  return [Math.max(0,middle-spread), Math.min(1,middle+spread)];
}

export function estimateInvolvement(draft, reference, scope={}) {
  const base={version:methodVersion,status:"unavailable",score:null,referenceId:null};
  if (!validReference(reference)) return {...base,reason:"This installation has no validated reference set."};
  base.referenceId=reference.id;
  if (scope.language!==reference.language || scope.genre!==reference.genre || scope.matchesReference!==true) {
    return {...base,status:"unsupported",reason:"This kind of draft is outside the reference you selected."};
  }
  if (scope.mixed===true) return {...base,status:"unsupported",reason:"This reference cannot measure mixed drafting or later assistance."};
  const values=measurements(draft);
  if (!values) return {...base,status:"insufficient-text",reason:"This method needs at least 120 words and accepts up to 48,000 characters."};
  const band=referenceBand(values,reference.linear);
  const group=reference.calibration[band], check=reference.test[band];
  const n=group.model+group.human, held=check.model+check.human;
  const prior=rows=>rows.reduce((v,r)=>v+r.model,0)/rows.reduce((v,r)=>v+r.model+r.human,0);
  const uncertain={...base,status:"indeterminate",reason:"Comparable examples did not give a reliable distinction for this draft."};
  if (n<40 || held<40 || Math.abs(prior(reference.test)-prior(reference.calibration))>.10) return uncertain;
  const p=group.model/n, testP=check.model/held;
  const range=interval(group.model,n), heldRange=interval(check.model,held);
  if (range[1]-range[0]>.30 || Math.abs(testP-p)>.10 || range[0]>heldRange[1] || range[1]<heldRange[0] ||
      (Math.min(range[0],heldRange[0])<=.5 && Math.max(range[1],heldRange[1])>=.5)) return uncertain;
  return {...base,status:"estimated",score:Math.max(1,Math.round(100*p)),
    interval:range.map((x,i)=>i ? Math.ceil(100*x) : Math.floor(100*x)), matched:{...group},
    heldOut:{...check},referenceShare:Math.round(100*prior(reference.calibration))};
}
