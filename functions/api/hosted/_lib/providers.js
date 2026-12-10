import { callModel, modelCatalog } from "../../../../model-api.mjs";

export const ALLOWED_MODELS_DEFAULT = Object.values(modelCatalog)
  .flatMap(provider => provider.models.filter(model => model.hostedTier).map(model => model.id));

// The legacy multi-pass and email allowance is independent of sponsored article slots.
export const ESTIMATED_COST_CENTS = {"claude-haiku-5-5": 10, "gpt-6-luna": 8, "gemini-3.5-flash-lite": 5};

export function jsonResponse(payload, status = 200) {
  return Response.json(payload, {status, headers:{"Cache-Control":"no-store"}});
}

export function callProvider({provider, env, ...request}) {
  const keys = {openai:env.STORY_REVIEW_OPENAI_KEY, anthropic:env.STORY_REVIEW_ANTHROPIC_KEY, google:env.STORY_REVIEW_GOOGLE_KEY};
  return callModel({provider, apiKey:keys[provider], ...request});
}
