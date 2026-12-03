import {readFile} from "node:fs/promises";

export async function loadReportAssets() {
  const [script,css]=await Promise.all([readFile(new URL("./report-client.js",import.meta.url),"utf8"),
    readFile(new URL("../compare.css",import.meta.url),"utf8")]);
  return {script,css};
}
export async function renderReport(study) { return composeReport(study,await loadReportAssets()); }
export function composeReport(study,{script,css}) {
  const json=JSON.stringify(study).replaceAll("<","\\u003c").replaceAll("\u2028","\\u2028").replaceAll("\u2029","\\u2029");
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>Blinded article comparison | SlopCheck</title><style>'+css+'</style><body class="offline-comparison"><main id="workspace"></main>' +
    '<script type="application/json" id="study-data">'+json+'</script><script>'+script+'</script></body></html>';
}
