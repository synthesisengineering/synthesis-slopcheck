import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomBytes,randomUUID,createHash} from "node:crypto";
import {createRequire} from "node:module";
import {pathToFileURL,fileURLToPath} from "node:url";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {localFixture,origin} from "./provenance-fixture.mjs";
import {policySchema} from "../../provenance.mjs";
import {libraryTrial} from "../../library-reading.mjs";
const require=createRequire(new URL("../../hosting/package.json",import.meta.url));
const {generateKeyPair,exportJWK,EncryptJWT,SignJWT}=await import(pathToFileURL(require.resolve("jose")));

test("the private editor checks the permitted text, original file and signed revision with each destination disclosed",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"private-provenance-")),python=process.env.STORY_REVIEW_TEST_C2PA_PYTHON;
  const db=process.env.STORY_REVIEW_TEST_DATABASE_URL;
  assert.ok(python && db && new URL(db).pathname==="/slopcheck_test","Use the pinned verifier and the disposable database.");
  const exec=promisify(execFile);
  await exec(python,[fileURLToPath(new URL("../../hosting/tests/provenance-file-cases.py",import.meta.url)),dir]);
  const library=libraryTrial.input.draft,keys=await generateKeyPair("ES256",{extractable:true});
  const signer={kid:"fixture-1",issuer:"fixture-workflow",label:"Harbor workflow",audience:origin,jwk:await exportJWK(keys.publicKey)};
  const shared={purpose:"Evaluate cleared public material.",handling:"Fixture policy: use in this trial only.",expires:"2099-06-01T00:00:00Z",
    allowUnpublished:false,terms:origin+"/policy"};
  const scope="test-"+randomUUID(), file=join(dir,"policy.json"), referenceFile=join(dir,"reference.json");
  const rows=[10,20,50,80,90].map(model=>({human:100-model,model}));
  await writeFile(referenceFile,JSON.stringify({id:"invented-reports",method:"draft-origin/1",description:"Invented reports for a test",
    source:"Fictional fixture",language:"English",genre:"Report",linear:{center:Array(8).fill(0),weights:Array(8).fill(0),cuts:[-4,-3,-2,-1]},
    calibration:rows,test:rows}));
  const config={schema:policySchema,origin,revision:"1",allowedSubjects:["writer-one"],
    workflow:{...shared,signers:[signer]},mistral:{...shared,dailyLimit:1,counterScope:scope},file:shared};
  await writeFile(file,JSON.stringify(config));
  const preload=join(dir,"issuer-fixture.mjs");
  await writeFile(preload,[
    "const real=globalThis.fetch;",
    "globalThis.fetch=(url,init)=>{const target=new URL(url instanceof Request?url.url:url);",
    "if(target.href==='https://api.mistral.ai/v1/watermarking/detect'){",
    "if(init.redirect!=='error'||init.headers.Authorization!=='Bearer fixture-only') throw new Error('Unexpected transport');",
    "return real(process.env.STORY_REVIEW_TEST_ISSUER_RECEIVER,{method:'POST',headers:{'Content-Type':'application/json'},body:init.body});}",
    "if(target.hostname!=='127.0.0.1') throw new Error('Test prohibits external calls');return real(url,init);};"
  ].join("\n"));
  const secret=randomBytes(32), client="example.apps.googleusercontent.com";
  const fixture=await localFixture(t,{STORY_REVIEW_AUTH_MODE:"google",STORY_REVIEW_AUTH_CLIENT_ID:client,STORY_REVIEW_AUTH_ORIGIN:origin,
    STORY_REVIEW_AUTH_ALLOWED_DOMAINS:"example.org",STORY_REVIEW_AUTH_SESSION_SECRET:secret.toString("base64url"),
    STORY_REVIEW_PROVENANCE_CONFIG:file,STORY_REVIEW_INVOLVEMENT_PROFILE:referenceFile,STORY_REVIEW_MISTRAL_DETECTOR_KEY:"fixture-only",STORY_REVIEW_PROVENANCE_DATABASE_URL:db,
    STORY_REVIEW_C2PA_PYTHON:python,STORY_REVIEW_C2PA_ANCHORS:join(dir,"anchors.pem")},preload);
  async function cookie(sub) {
    return "__Host-slopcheck-session="+await new EncryptJWT({sub,email:sub+"@example.org",hd:"example.org"})
      .setProtectedHeader({alg:"dir",enc:"A256GCM"}).setIssuer(origin).setAudience(client+"/session")
      .setIssuedAt().setExpirationTime("10m").encrypt(secret);
  }
  const outsider=await fetch(fixture.server+"/provenance-policy.json");
  assert.equal(outsider.status,401);
  const other=await fetch(fixture.server+"/provenance-policy.json",{headers:{cookie:await cookie("other-reader")}});
  assert.deepEqual((await other.json()).available,{});
  const {page,requests}=await fixture.visit(await cookie("writer-one"));
  await page.goto(origin+"/provenance.html");
  await page.waitForFunction(()=>!document.getElementById("p-mistral-controls").disabled && !document.getElementById("p-file-controls").disabled);
  await page.getByLabel("Exact words to check").fill(library);
  await page.getByLabel("Writer’s account",{exact:true}).selectOption("human-drafted");
  await page.getByRole("button",{name:"Record declaration in this tab"}).click();
  await page.getByText("Compare the writing with a reference group",{exact:true}).click();
  await page.getByLabel("Which description fits?").selectOption("match");
  await page.getByRole("button",{name:"Run local comparison"}).click();
  await page.locator("#p-results").getByText(/90\/100.*82–95%.*independent check/).waitFor();
  await page.getByText("Verify a signed revision record",{exact:true}).click();
  const receipt=await new SignJWT({schema:"slopcheck.workflow/1",action:"reviewed",scope:"whole_draft",revision:"library.2",
    sha256:createHash("sha256").update(library).digest("hex")}).setProtectedHeader({alg:"ES256",kid:signer.kid,typ:"slopcheck-workflow+jwt"})
    .setIssuedAt().setExpirationTime("5m").setIssuer(signer.issuer).setAudience(origin).sign(keys.privateKey);
  await page.getByLabel("Signed workflow receipt").fill(receipt);
  await page.getByLabel("Permission to check these words and receipt").selectOption("published");
  await page.getByRole("button",{name:"Verify receipt in this browser"}).click();
  await page.locator("#p-results").getByText(/recorded that its workflow reviewed the wording/).waitFor();
  assert.equal(fixture.issuerInputs.length,0);assert.equal(requests.filter(r=>r.method==="POST").length,0);
  await page.getByText("Ask Mistral to check for its text watermark",{exact:true}).click();
  await page.getByRole("button",{name:"Send these words to Mistral"}).click();
  assert.equal(fixture.issuerInputs.length,0);
  await page.getByLabel("Permission to send these words").selectOption("published");
  await page.locator("#p-mistral-ok").check();
  await page.getByRole("button",{name:"Send these words to Mistral"}).click();
  await page.locator("#p-results").getByText(/Mistral reports a supported mark/).waitFor();
  assert.deepEqual(fixture.issuerInputs,[{text:library}]);
  await page.locator("#p-mistral-ok").check();await page.getByRole("button",{name:"Send these words to Mistral"}).click();
  await page.locator("#p-results").getByText(/allowance is exhausted or unavailable/).waitFor();
  await page.getByLabel("Original PNG or JPEG, up to 4 MiB").setInputFiles(join(dir,"original.png"));
  await page.getByLabel("Permission to send this file to this installation").selectOption("published");
  await page.locator("#p-file-ok").check();await page.getByRole("button",{name:"Check this file"}).click();
  await page.locator("#p-results").getByText(/Signer: Harbor desk fixture/).waitFor();
  assert.equal(fixture.issuerInputs.length,1);
  const posted=requests.filter(r=>r.method==="POST");
  assert.deepEqual(posted.map(r=>r.path),["/api/provenance/mistral","/api/provenance/mistral","/api/provenance/file"]);
  assert.deepEqual(posted[2].body,await readFile(join(dir,"original.png")));
  assert.ok(posted.every(r=>!r.body.includes(Buffer.from(receipt))));
  assert.equal(fixture.modelInputs.length,0);
  if(process.env.STORY_REVIEW_TEST_SCREENSHOTS) {
    const evidence=page.locator("#p-results");
    await evidence.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"provenance-private.png")});
    await page.setViewportSize({width:390,height:844});
    await page.getByRole("heading",{name:"Evidence for this version"}).scrollIntoViewIfNeeded();
    await page.screenshot({path:join(process.env.STORY_REVIEW_TEST_SCREENSHOTS,"provenance-phone.png")});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await page.getByLabel("Exact words to check").fill(library+" Amendment.");
  assert.equal(await page.locator("#p-results article").count(),1);
  delete config.mistral;await writeFile(file,JSON.stringify(config));
  await page.reload();await page.waitForFunction(()=>document.getElementById("p-mistral-policy").textContent.includes("no Mistral"));
  assert.equal(fixture.issuerInputs.length,1);
});
