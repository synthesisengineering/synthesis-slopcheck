import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readInstallation, renderInstallation } from "../installation.mjs";
import { reviewAllowance } from "../usage.mjs";

test("operator names render as text and only a supported local logo is published", async t => {
  const dir = await mkdtemp(join(tmpdir(),"slopcheck-logo-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const filename = join(dir,"installation.json");
  const config = {displayName:"News <Desk>", organization:"Copy $& Print"};
  await writeFile(filename,JSON.stringify(config));
  const template = "<!-- installation-name -->Synthesis Story Review<!-- /installation-name --><!-- installation-owner -->";
  assert.equal(renderInstallation(template,await readInstallation()),template);
  const html = renderInstallation(template,await readInstallation(filename));
  assert.match(html,/News &lt;Desk&gt;/);
  assert.match(html,/Copy \$&amp; Print/);
  await writeFile(join(dir,"logo.png"),"a text file");
  for (const extra of [{logo:"logo.png"},{logo:"https://example.org/logo.png"},{logo:"../outside.png"},{logo:"logo.svg"},
    {displayName:" "},{theme:"unspecified"}]) {
    await writeFile(filename,JSON.stringify({...config,...extra}));
    await assert.rejects(readInstallation(filename));
  }
});

test("UTC rollover changes the day even when local daylight saving or month boundaries differ", async () => {
  const days = [];
  const used = day => { days.push(day); return day === "2026-10-31" ? 101 : 0; };
  assert.deepEqual(await reviewAllowance(100,used,new Date("2026-10-31T23:59:59.999Z")),
    {limit:100,remaining:0,resetsAt:"2026-11-01T00:00:00.000Z"});
  assert.deepEqual(await reviewAllowance(100,used,new Date("2026-11-01T00:00:00.000Z")),
    {limit:100,remaining:100,resetsAt:"2026-11-02T00:00:00.000Z"});
  assert.deepEqual(days,["2026-10-31","2026-11-01"]);
});
