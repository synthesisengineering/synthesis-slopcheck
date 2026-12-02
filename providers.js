import { callModel, modelCatalog } from "./model-api.mjs";
window.SLOPCHECK_PROVIDERS = Object.fromEntries(Object.entries(modelCatalog).map(([provider, entry]) =>
  [provider, { ...entry, analyze: request => callModel({ ...request, provider, browser: true }) }]));
