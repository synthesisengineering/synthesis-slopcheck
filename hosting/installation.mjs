import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

function escapeText(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function label(value, field) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80 || /[\p{Cc}\p{Cf}]/u.test(value)) {
    throw new Error("Set " + field + " to a name of 1 to 80 printable characters.");
  }
  return escapeText(value.trim());
}

const logoTypes = {
  ".png": {suffix:"png", type:"image/png", matches: data => data.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))},
  ".jpg": {suffix:"jpg", type:"image/jpeg", matches: data => data.subarray(0,3).equals(Buffer.from("ffd8ff","hex"))},
  ".webp": {suffix:"webp", type:"image/webp", matches: data => data.toString("ascii",0,4) === "RIFF" && data.toString("ascii",8,12) === "WEBP"},
};

async function readLogo(dir, name) {
  if (typeof name !== "string" || !name || name !== basename(name) || /[\\/:]/u.test(name)) throw new Error("Use a local logo filename beside the installation settings.");
  const extension = extname(name).toLowerCase();
  const format = logoTypes[extension === ".jpeg" ? ".jpg" : extension];
  if (!format) throw new Error("Use a PNG, JPEG or WebP logo.");
  const path = await realpath(join(dir, name));
  if (dirname(path) !== dir) throw new Error("Keep the logo beside the installation settings.");
  const info = await stat(path);
  if (!info.isFile() || info.size > 256 * 1024) throw new Error("Use a logo file up to 256 KiB.");
  const bytes = await readFile(path);
  if (!format.matches(bytes)) throw new Error("The logo does not match its image format.");
  return {file:"installation-logo." + format.suffix, type:format.type, bytes};
}

export async function readInstallation(filename) {
  if (!filename) return null;
  const path = await realpath(filename);
  const config = JSON.parse(await readFile(path, "utf8"));
  const fields = ["displayName", "organization", "logo"];
  if (!config || typeof config !== "object" || Array.isArray(config) || Object.keys(config).some(key => !fields.includes(key))) {
    throw new Error("Installation settings accept displayName, organization and an optional logo.");
  }
  const name = label(config.displayName, "displayName");
  const operator = label(config.organization, "organization");
  const logo = config.logo === undefined ? null : await readLogo(dirname(path), config.logo);
  return {name, operator, logo};
}

export function renderInstallation(html, installation) {
  if (!installation) return html;
  const {name, operator, logo} = installation;
  const title = '<span class="installation-brand">' + (logo ? '<img src="' + logo.file + '" alt="">' : "") + name + '</span>';
  const credit = '<p class="installation-credit">Operated by ' + operator + ' · Built with open-source <a href="about.html">Synthesis Story Review</a> (<a href="LICENSE">MIT license</a>).</p>';
  const brandMarker = "<!-- installation-name -->Synthesis Story Review<!-- /installation-name -->";
  const creditMarker = "<!-- installation-owner -->";
  if (!html.includes(brandMarker) || !html.includes(creditMarker)) throw new Error("This page needs an installation name and operator credit.");
  return html.replace(brandMarker, () => title).replace(creditMarker, () => credit);
}

export function operatorFeedbackUrl(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new TypeError("Set STORY_REVIEW_FEEDBACK_URL to an HTTPS feedback page without credentials.");
  }
  return url.href;
}
