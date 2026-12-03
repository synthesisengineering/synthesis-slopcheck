import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readInstallation, renderInstallation } from "../hosting/installation.mjs";

const [config, directory] = process.argv.slice(2);
const installation = await readInstallation(config);
for (const name of await readdir(directory)) {
  if (!name.endsWith(".html")) continue;
  const file = join(directory, name);
  await writeFile(file, renderInstallation(await readFile(file, "utf8"), installation));
}
if (installation.logo) await writeFile(join(directory, installation.logo.file), installation.logo.bytes);
