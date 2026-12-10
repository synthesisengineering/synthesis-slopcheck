/**
 * Editor add-on for the current Google document. Google Apps Script receives
 * the selected text and any user key. See README.md for installation.
 */
function operatorProperty_(properties, suffix) {
  const name = "STORY_REVIEW_" + suffix;
  const previous = "SLOPCHECK_" + suffix;
  const value = properties.getProperty(name);
  const prior = properties.getProperty(previous);
  if (value !== null && prior !== null && value !== prior) {
    throw new Error("Conflicting installation settings " + name + " and " + previous + ".");
  }
  return value === null ? prior : value;
}

function hostedSettings_() {
  const properties = PropertiesService.getScriptProperties();
  const url = operatorProperty_(properties, "HOSTED_URL");
  const key = operatorProperty_(properties, "INTERNAL_KEY");
  if (!url || !url.startsWith("https://") || !key) return null;
  return { url: url, key: key };
}

function hasHostedReviewer() {
  return Boolean(hostedSettings_());
}

function onOpen(e) {
  DocumentApp.getUi()
    .createAddonMenu()
    .addItem("Open Synthesis Story Review sidebar", "showSidebar")
    .addToUi();
}

function onInstall(e) {
  onOpen(e);
}

function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("Synthesis Story Review")
    .setWidth(360);
  DocumentApp.getUi().showSidebar(html);
}

/**
 * Returns the full text of the current document, or the current selection if
 * the user has selected text.
 */
function getDocumentText() {
  const doc = DocumentApp.getActiveDocument();
  const selection = doc.getSelection();

  if (selection) {
    const elements = selection.getRangeElements();
    const parts = [];
    elements.forEach((re) => {
      const el = re.getElement();
      if (el.editAsText) {
        const text = el.editAsText().getText();
        if (re.isPartial()) {
          parts.push(text.substring(re.getStartOffset(), re.getEndOffsetInclusive() + 1));
        } else {
          parts.push(text);
        }
      }
    });
    return parts.join("\n").trim();
  }

  return doc.getBody().getText().trim();
}

/**
 * Sends the text to the hosted-tier API (or BYOK provider) and returns the
 * analysis. Called from sidebar.html.
 */
function analyzeText(text, options) {
  options = options || {};
  if (!text || text.length === 0) {
    throw new Error("No content to analyze. Place the cursor in the document or select text first.");
  }
  if (!options.useByok && text.length > 200000) {
    throw new Error(
      "This document is " + text.length.toLocaleString() + " characters, over the 200,000-character hosted-tier cap. " +
      "Bring your own API key (BYOK) for longer documents, or select a smaller portion."
    );
  }

  const userPrompt = "Submitted passage:\n\n" + text;
  let raw;
  if (options.useByok) {
    if (!options.byokKey || !options.byokProvider) throw new Error("Choose a provider and enter its API key.");
    raw = callByok_(options.byokProvider, options.byokKey, options.byokModel, installationReviewPrompt_(), userPrompt);
  } else {
    raw = callHosted_(installationReviewPrompt_(), userPrompt, text);
  }
  return formatPassageReview(raw, text);
}

function callHosted_(systemPrompt, userPrompt, text) {
  const settings = hostedSettings_();
  if (!settings) throw new Error("Choose a provider and enter its API key, or use the sponsored web editor.");
  const payload = {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    systemPrompt: systemPrompt,
    userPrompt: userPrompt,
    maxTokens: 6000,
    userContent: text,
  };
  const response = UrlFetchApp.fetch(settings.url, {
    followRedirects: false,
    headers: { "X-Internal-Proxy-Key": settings.key },
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  const body = response.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error("Hosted-tier " + code + ": " + body.slice(0, 250));
  }
  const data = JSON.parse(body);
  return data.text || "(empty response)";
}

// Apps Script is installed separately. The catalog parity test checks these native API IDs.
function getProviderModels() {
  return {
    openai: {defaultModel:"gpt-6.2-sol", models:["gpt-6.2-astra","gpt-6.2-sol","gpt-6.1-terra","gpt-6-luna"]},
    anthropic: {defaultModel:"claude-sonnet-5-5", models:["claude-fable-5-2","claude-opus-5-5","claude-sonnet-5-5","claude-haiku-5-5"]},
    google: {defaultModel:"gemini-4-hydrogen", models:["gemini-4-carbon","gemini-4-neon","gemini-4-hydrogen","gemini-3.5-flash-lite"]},
  };
}

function callByok_(provider, apiKey, model, systemPrompt, userPrompt) {
  const catalog = getProviderModels()[provider];
  if (!catalog || !catalog.models) throw new Error("Choose a listed provider.");
  model = model || catalog.defaultModel;
  if (!catalog.models.includes(model)) throw new Error("Choose a listed model for this provider.");
  if (provider === "anthropic") {
    const payload = {
      model: model,
      max_tokens: 8000,
      thinking: {type: "adaptive"},
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    };
    const response = UrlFetchApp.fetch("https://api.anthropic.com/v1/messages", {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2026-10-21",
      },
      muteHttpExceptions: true,
    });
    const data = JSON.parse(response.getContentText());
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    if (text) return text;
    throw new Error("Anthropic returned an empty response.");
  }
  if (provider === "openai") {
    const payload = {
      model: model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_completion_tokens: 8000,
    };
    const response = UrlFetchApp.fetch("https://api.openai.com/v1/chat/completions", {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      headers: { Authorization: "Bearer " + apiKey },
      muteHttpExceptions: true,
    });
    const data = JSON.parse(response.getContentText());
    if (data.choices && data.choices.length > 0 && data.choices[0].message) {
      return data.choices[0].message.content;
    }
    throw new Error("OpenAI returned an empty response.");
  }
  if (provider === "google") {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent";
    const payload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: { maxOutputTokens: 8000 },
    };
    const response = UrlFetchApp.fetch(url, {
      method: "post",
      headers: {"x-goog-api-key": apiKey},
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
    const data = JSON.parse(response.getContentText());
    const content = (data.candidates || [])[0];
    const text = (content && content.content && content.content.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join("");
    if (text) return text;
    throw new Error("Google returned an empty response.");
  }
  throw new Error("Unknown provider: " + provider);
}
