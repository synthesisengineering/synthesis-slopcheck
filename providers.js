import { callModel, modelCatalog } from "./model-api.mjs";
window.STORY_REVIEW_PROVIDERS = Object.fromEntries(Object.entries(modelCatalog).map(([provider, entry]) =>
  [provider, { ...entry, analyze: request => callModel({ ...request, provider, browser: true }) }]));
// An open editor may still have the previous browser script in its cache.
window.SLOPCHECK_PROVIDERS = window.STORY_REVIEW_PROVIDERS;
