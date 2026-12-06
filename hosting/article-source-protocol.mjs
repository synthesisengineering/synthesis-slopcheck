import { readFileSync } from "node:fs";
import Ajv from "ajv";

// The adapter authoring tools and the installed host read the same wire schemas.
const ajv = new Ajv({strict:true, strictRequired:false});
function validator(name) {
  const file = new URL("../publisher-sources/schema/" + name + ".v1.json", import.meta.url);
  return ajv.compile(JSON.parse(readFileSync(file,"utf8")));
}
export const validSourceInstallation = validator("installation");
export const validSourceRequest = validator("request");
export const validSourceResult = validator("result");
