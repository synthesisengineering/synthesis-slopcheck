import assert from "node:assert/strict";
import test from "node:test";
import {retainReporting} from "../source-retention.mjs";

const article={draft:"The evening route returns.",source:{name:"Desk log",text:"The return bus is at seven.\n\nThe driver counts each boarding.\n\nAn uncited notebook line."}};
const first={name:"Desk log",paragraph:1,start:0,end:27,quote:"The return bus is at seven."};
const second={name:"Desk log",paragraph:2,start:29,end:60,quote:"The driver counts each boarding."};
const review={profile:[{quote:article.draft}],factCheck:{status:"complete",sourceName:"Desk log",claims:[{kind:"source-match",evidence:first},{kind:"source-match",evidence:second},{kind:"needs-reporting",evidence:null}]}};
const excerpt={paragraph:2,quote:second.quote};

test("a private save without a source election keeps the reading but drops the full attachment and citations",()=>{
  for (const selection of [undefined,{mode:"none"}]) {
    const saved=retainReporting(article,review,selection,false);
    assert.equal(saved.input.source,null);
    assert.equal(saved.review.factCheck.sourceName,null);
    assert.equal(saved.review.factCheck.sourceRetention,"none");
    assert.deepEqual(saved.review.factCheck.claims.map(c=>c.evidence),[null,null,null]);
    assert.ok(!JSON.stringify(saved).includes("An uncited notebook line."));
    assert.ok(!JSON.stringify(saved).includes(second.quote));
    assert.equal(review.factCheck.claims[1].evidence,second);
  }
});

test("a private save can keep one checked quotation without retaining another or the attachment",()=>{
  const saved=retainReporting(article,review,{mode:"excerpts",excerpts:[excerpt]},false);
  assert.equal(saved.input.source,null);
  assert.equal(saved.review.factCheck.sourceRetention,"excerpts");
  assert.equal(saved.review.factCheck.sourceName,"Desk log");
  assert.deepEqual(saved.review.factCheck.claims.map(c=>c.evidence),[null,second,null]);
  assert.ok(!JSON.stringify(saved).includes(first.quote));
  assert.ok(!JSON.stringify(saved).includes('An uncited notebook line.'));
});

test("only anchored citations and a separate operator and writer choice can retain reporting",()=>{
  for(const choice of [null,{mode:"excerpts",excerpts:[]},{mode:"excerpts",excerpts:[{...excerpt,paragraph:3}]},
    {mode:"excerpts",excerpts:[excerpt,excerpt]},{mode:"excerpts",excerpts:[{...excerpt,note:"extra text"}]},
    {mode:"none",excerpts:[excerpt]},{mode:"full",anything:true}]) assert.throws(()=>retainReporting(article,review,choice,true));
  assert.throws(()=>retainReporting(article,review,{mode:"full"},false));
  const saved=retainReporting(article,review,{mode:"full"},true);
  assert.equal(saved.input.source.text,article.source.text);
  assert.deepEqual(saved.review.factCheck.claims,review.factCheck.claims);
  assert.equal(saved.review.factCheck.sourceRetention,"full");
  assert.throws(()=>retainReporting({...article,source:null},review,{mode:"full"},true));
});
