import {readFile, writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {measurements, methodVersion, referenceBand, validReference, publicReference} from "../involvement.mjs";

const roles=["fit","calibration","test"];
const kinds=["human","model"];
const average=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;

// Scale each feature by pooled variance and project onto the two class means.
export function buildReference(metadata, records) {
  const partitions=Object.fromEntries(roles.map(role=>[role,[]]));
  const groups=new Map(), seen=new Set();
  for (const row of records) {
    if (!roles.includes(row.split) || !kinds.includes(row.origin) || typeof row.group!=="string" ||
        !row.group.trim() || typeof row.text!=="string") throw new TypeError("Supply a role, source group, text and known drafting origin for each reference.");
    if (groups.has(row.group) && groups.get(row.group)!==row.split) throw new Error("A source group crosses reference splits.");
    groups.set(row.group,row.split);
    const digest=createHash("sha256").update(row.text.toLowerCase().replace(/\s+/gu," ").trim()).digest("hex");
    if (seen.has(digest)) throw new Error("A reference text appears more than once.");
    seen.add(digest);
    const values=measurements(row.text);
    if (values) partitions[row.split].push({origin:row.origin,values});
  }
  for (const role of roles) for (const origin of kinds) {
    if (partitions[role].filter(r=>r.origin===origin).length<100) throw new Error("Each split requires at least 100 eligible independent texts per drafting class.");
  }
  const fit=partitions.fit;
  const center=[],weights=[];
  for (let i=0;i<fit[0].values.length;i++) {
    const samples=kinds.map(kind=>fit.filter(r=>r.origin===kind).map(r=>r.values[i]));
    const [human,model]=samples.map(average);
    const variance=average(samples.map((values,k)=>average(values.map(v=>(v-[human,model][k])**2))));
    center.push((human+model)/2);
    weights.push(variance>1e-10 ? (model-human)/variance : 0);
  }
  const signal=fit.map(r=>r.values.reduce((s,v,i)=>s+(v-center[i])*weights[i],0)).sort((a,b)=>a-b);
  const linear={center,weights,cuts:[1,2,3,4].map(i=>signal[Math.floor(i*signal.length/5)])};
  function count(role) {
    const counts=Array.from({length:5},()=>({human:0,model:0}));
    for (const row of partitions[role]) counts[referenceBand(row.values,linear)][row.origin]++;
    return counts;
  }
  const {id,description,language,genre,source}=metadata;
  const profile={method:methodVersion,id,description,language,genre,source,linear,calibration:count("calibration"),test:count("test")};
  if (!validReference(profile)) throw new Error("The reference is missing metadata or distinguishable score bands.");
  return profile;
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [description,input,output]=process.argv.slice(2);
  if (description==="--export") {
    const reference=publicReference(JSON.parse(await readFile(input,"utf8")));
    await writeFile(output,JSON.stringify(reference,null,2)+"\n",{flag:"wx"});
  } else {
    if (!(description && input && output)) throw new Error("Supply reference metadata JSON, labeled JSON lines and a new output filename.");
    const metadata=JSON.parse(await readFile(description,"utf8"));
    const rows=(await readFile(input,"utf8")).split(/\r?\n/u).filter(line=>line.trim()).map(line=>JSON.parse(line));
    const profile=buildReference(metadata,rows);
    await writeFile(output,JSON.stringify(profile,null,2)+"\n",{flag:"wx"});
  }
}
