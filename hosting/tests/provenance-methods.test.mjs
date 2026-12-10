import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {exportJWK,generateKeyPair,SignJWT} from "jose";
import {makeSubject,workflow,statistical,schema,policySchema,validateEvidence} from "../../provenance.mjs";
import {mistralFinding,provenanceService} from "../provenance-service.mjs";

const origin="https://desk.example.org";
const text="The keeper entered the ferry departure in the register after the visitor stepped ashore. ".repeat(12);
const subject=makeSubject("whole_draft",text.length);
const grant={purpose:"Check material cleared for this trial.",handling:"Text goes to the named provider under the operator’s agreement.",
  terms:"https://desk.example.org/handling",expires:"2099-06-01T00:00:00Z",allowUnpublished:false,counterScope:"verifier-fixture",dailyLimit:2};
const env={STORY_REVIEW_MISTRAL_DETECTOR_KEY:"test-fixture",STORY_REVIEW_PROVENANCE_DATABASE_URL:"disposable-injected-counter"};
const signed=()=>new Request(origin+"/provenance-policy.json");
const check=(consent,overrides={},body=text)=>new Request(origin+"/api/provenance/mistral",{method:"POST",body,
  headers:{Origin:origin,"Content-Type":"text/plain","X-SlopCheck-Scope":"whole_draft","X-SlopCheck-Subject":subject.id,
    "X-SlopCheck-Consent":consent,"X-SlopCheck-Visibility":"published",...overrides}});
const response=data=>Response.json(data);
test("the issuer’s true, false and empty findings preserve method, scope and limits; transport failures have no verdict",async()=>{
  let calls=0;
  async function run(result) {
    const record=await mistralFinding(text,subject,grant,{key:"example-credential",fetcher:async(url,req)=>{
      calls++;
      assert.equal(url,"https://api.mistral.ai/v1/watermarking/detect");
      assert.deepEqual(JSON.parse(req.body),{text});
      assert.deepEqual(Object.keys(req.headers).sort(),["Authorization","Content-Type"]);
      assert.equal(req.redirect,"error");
      assert.equal(req.credentials,"omit");
      if(result instanceof Error) throw result;
      return result;
    }});
    assert.equal(record.schema,schema);assert.equal(record.subject.id,subject.id);
    assert.ok(!JSON.stringify(record).includes("example-credential"));
    assert.equal(record.details?.probability,undefined);
    return record;
  }
  for(const [verdict,outcome] of [["true","signal_detected"],["false","no_supported_signal"],[null,"not_checked"]]) {
    const r=await run(response({watermarked:verdict,watermarked_reason:"Fixture issuer explanation",metadata_valid:"true"}));
    assert.equal(r.outcome,outcome); assert.equal(r.reportedBy,"Mistral");
    assert.deepEqual(r.details,{issuerVerdict:verdict,issuerReason:"Fixture issuer explanation"});
    assert.ok(validateEvidence(r,subject));
    assert.ok(!validateEvidence({...r,details:{...r.details,probability:99}},subject));
    assert.ok(!validateEvidence({...r,outcome:"estimated"},subject));
  }
  for(const [result,outcome] of [[response({metadata_valid:"true"}),"error"],[response({watermarked:true}),"error"],
    [new Response(null,{status:401}),"unavailable"],[new Response(null,{status:429}),"unavailable"],
    [new Response(null,{status:503}),"error"],[new Error("timeout"),"error"]]) {
    const r=await run(result);assert.equal(r.outcome,outcome);assert.equal(r.details,undefined);
  }
  assert.equal(calls,9);
});
test("the estimate records its population, interval and held-out counts and abstains on mixed work",()=>{
  const rows=[10,20,50,80,90].map(model=>({human:100-model,model}));
  const reference={id:"invented-samples",method:"draft-origin/1",description:"Invented harbor reports",source:"Contract fixture",
    language:"English",genre:"service report",linear:{center:Array(8).fill(0),weights:Array(8).fill(0),cuts:[-4,-3,-2,-1]},
    calibration:rows,test:rows};
  const input={language:reference.language,genre:reference.genre,matchesReference:true};
  const r=statistical(subject,text,reference,input);
  assert.equal(r.outcome,"estimated");assert.ok(validateEvidence(r,subject));
  assert.equal(r.details.value,90);assert.deepEqual(r.details.interval95,[82,95]);assert.deepEqual(r.details.heldOut,{human:10,model:90});
  assert.equal(r.details.unit,"reference share on a 1–100 scale");assert.equal(r.details.source,reference.source);
  assert.ok(!validateEvidence({...r,details:{...r.details,heldOut:null}},subject));
  assert.equal(statistical(subject,text,reference,{...input,mixed:true}).outcome,"unsupported");
});
test("private policy, consent changes, a revoked grant and allowance are rechecked before an issuer can receive text",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"evidence-policy-")),file=join(dir,"policy.json");
  let config={schema:policySchema,origin,revision:"1",allowedSubjects:["reporter"],mistral:{...grant}};
  const write=()=>writeFile(file,JSON.stringify(config));await write();
  let contacts=0,reservations=0;
  const settings={...env,STORY_REVIEW_PROVENANCE_CONFIG:file};
  const dependencies={authenticated:true,openAdmissions:async()=>({ready:async()=>true,reserve:async()=>++reservations<=1}),
    fetcher:async(url,options)=>{contacts++;assert.equal(JSON.parse(options.body).text,"\uFEFF"+text);return response({watermarked:"false"});}};
  const serve=provenanceService(settings,dependencies), reporter={subject:"reporter"};
  const policy=async()=>((await (await serve(signed(),reporter)).json()).available);
  assert.deepEqual((await (await serve(signed(),{subject:"other"})).json()).available,{});
  assert.deepEqual((await (await provenanceService(settings)(signed(),reporter)).json()).available,{});
  const first=(await policy()).mistral;
  assert.equal((await serve(check(first.consent,{Origin:"https://other.example.org"}),reporter)).status,403);
  assert.equal((await serve(check(first.consent,{"X-SlopCheck-Visibility":"cleared_unpublished"}),reporter)).status,403);
  assert.equal((await serve(check(first.consent),{subject:"other"})).status,403);
  assert.equal((await (await serve(check(first.consent,{},"Short dispatch"),reporter)).json()).outcome,"inconclusive");
  assert.equal(reservations,0);assert.equal(contacts,0);
  config.mistral.handling="New input handling terms.";await write();
  assert.equal((await serve(check(first.consent),reporter)).status,403);
  const current=(await policy()).mistral;
  const exact=await (await serve(check(current.consent,{},"\uFEFF"+text),reporter)).json();
  assert.equal(exact.outcome,"no_supported_signal");assert.equal(exact.subject.length,text.length+1);
  assert.equal((await (await serve(check(current.consent),reporter)).json()).outcome,"unavailable");assert.equal(contacts,1);
  config.mistral.expires="2000-01-01T00:00:00Z";await write();
  assert.equal((await serve(check(current.consent),reporter)).status,403);
  assert.deepEqual(await policy(),{});assert.equal(contacts,1);
});
test("a trusted workflow receipt binds an action to the exact revision, audience and selected scope",async()=>{
  const keys=await generateKeyPair("ES256",{extractable:true}),jwk=await exportJWK(keys.publicKey);
  const signer={kid:"fixture-1",issuer:"harbor-workflow",label:"Harbor workflow",audience:origin,jwk};
  async function sign(overrides={}) {
    return new SignJWT({schema:"slopcheck.workflow/1",action:"reviewed",scope:"whole_draft",revision:"tide.7",
      sha256:createHash("sha256").update(text).digest("hex"),...overrides})
      .setProtectedHeader({typ:"slopcheck-workflow+jwt",alg:"ES256",kid:signer.kid}).setIssuedAt().setExpirationTime("5m")
      .setIssuer(signer.issuer).setAudience(origin).sign(keys.privateKey);
  }
  const token=await sign();
  const run=(words=text,receipt=token,trust=[signer],s=subject)=>workflow(s,words,receipt,trust);
  assert.equal((await run()).outcome,"recorded");
  assert.equal((await run()).details.action,"reviewed");
  assert.equal((await run(text+" edited")).outcome,"inconclusive");
  assert.equal((await run(text,token,[])).outcome,"unavailable");
  assert.equal((await run(text,token,[{...signer,audience:"https://other.example.org"}])).outcome,"unavailable");
  assert.equal((await run(text,token.slice(0,-8)+"AAAAAAAA")).outcome,"error");
  assert.equal((await run(text,await sign({scope:"selected_passage"}))).outcome,"inconclusive");
  assert.equal((await run(text,await sign({action:"translated"}))).details.action,"translated");
  assert.equal(statistical(makeSubject("selected_passage",text.length),text,null,{}).outcome,"unsupported");
});
