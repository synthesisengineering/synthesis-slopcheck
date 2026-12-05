// Native API IDs from Ragbot engines.yaml at 2dddff3edb06d00f54920cdd726c0261d12148e6.
// Each standalone CLI distribution embeds the same catalog; the parity test compares them.
function catalog(name, defaultModel, contextLimit, entries) {
  return { name, defaultModel, models: entries.map(([id, label], i) => ({
    id, label, contextLimit, hostedTier: i === entries.length - 1,
  })) };
}

export const modelCatalog = {
  openai: catalog("OpenAI", "gpt-6.2-sol", 922000, [
    ["gpt-6.2-astra", "GPT-6.2 Astra"], ["gpt-6.2-sol", "GPT-6.2 Sol"],
    ["gpt-6.1-terra", "GPT-6.1 Terra"], ["gpt-6-luna", "GPT-6 Luna"],
  ]),
  anthropic: catalog("Anthropic", "claude-sonnet-5-5", 1000000, [
    ["claude-fable-5-2", "Claude Fable 5.2"], ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5"], ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ]),
  google: catalog("Google", "gemini-4-hydrogen", 1048576, [
    ["gemini-4-carbon", "Gemini 4 Carbon"], ["gemini-4-neon", "Gemini 4 Neon"],
    ["gemini-4-hydrogen", "Gemini 4 Hydrogen"], ["gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite"],
  ]),
};

// OpenAI distinguishes these funding denials by error.code. Its error.type can
// say insufficient_quota for different causes. Keep account details upstream.
const openaiFundingCodes = new Set([
  "api_key_spend_limit_exceeded", "project_spend_limit_exceeded", "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded", "credit_balance_exhausted",
]);

export async function callModel({provider, model, apiKey, systemPrompt, userPrompt, maxTokens = 8192,
                                signal, browser = false, fetcher = fetch}) {
  if (!Object.hasOwn(modelCatalog, provider) || !modelCatalog[provider].models.some(m => m.id === model)) {
    throw new Error("Choose a model in the current provider catalog.");
  }
  if (!apiKey) throw new Error("The provider credential is missing.");
  const headers = { "Content-Type": "application/json" };
  let url, body;
  if (provider === "openai") {
    url = "https://api.openai.com/v1/chat/completions";
    headers.Authorization = "Bearer " + apiKey;
    body = {model, max_completion_tokens: maxTokens, messages:[
      {role:"system", content:systemPrompt}, {role:"user", content:userPrompt},
    ]};
  } else if (provider === "anthropic") {
    url = "https://api.anthropic.com/v1/messages";
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2026-10-21";
    if (browser) headers["anthropic-dangerous-direct-browser-access"] = "true";
    body = {model, max_tokens:maxTokens, thinking:{type:"adaptive"}, system:systemPrompt,
      messages:[{role:"user",content:userPrompt}]};
  } else {
    url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
    headers["x-goog-api-key"] = apiKey;
    body = {systemInstruction:{parts:[{text:systemPrompt}]}, contents:[{role:"user",parts:[{text:userPrompt}]}],
      generationConfig:{maxOutputTokens:maxTokens}};
  }
  const response = await fetcher(url, {method:"POST", headers, body:JSON.stringify(body), signal});
  if (!response.ok) {
    const error = new Error(modelCatalog[provider].name + " could not complete the request (HTTP " + response.status + ").");
    error.status = response.status;
    if (provider === "openai" && response.status === 429) {
      const data = await response.json().catch(() => null);
      if (openaiFundingCodes.has(data?.error?.code)) error.fundingDenied = true;
    }
    throw error;
  }
  const data = await response.json();
  let text;
  if (provider === "openai") text = data.choices?.[0]?.message?.content;
  else if (provider === "anthropic") text = data.content?.filter(b => b.type === "text").map(b => b.text).join("");
  else text = data.candidates?.[0]?.content?.parts?.filter(b => !b.thought && typeof b.text === "string").map(b => b.text).join("");
  if (typeof text !== "string" || !text.trim()) throw new Error("The provider returned no review text.");
  return text;
}
