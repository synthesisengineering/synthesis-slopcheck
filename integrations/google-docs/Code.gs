/**
 * Slopcheck Google Docs add-on.
 *
 * Adds a menu item "Slopcheck → Analyze this document" that opens a sidebar.
 * The sidebar shows the current document's content and, on click, sends it
 * to the slopcheck hosted-tier API (or BYOK if the user pastes a key in the
 * sidebar). Returns the structured analysis inline.
 *
 * This is an Apps Script project. To deploy:
 *   1. Open Google Apps Script (https://script.google.com).
 *   2. Create a new project.
 *   3. Paste this file as `Code.gs`.
 *   4. Add the `sidebar.html` file in the same project.
 *   5. Deploy → New deployment → Test → Pick "Editor Add-on" or "Web app."
 *   6. For organization-wide use, submit to the Google Workspace Marketplace.
 *
 * Privacy: this add-on does not store any document content. The sidebar's
 * "Use BYOK key" option keeps the key in the sidebar's session only.
 */

const SLOPCHECK_HOSTED_URL = "https://tools.synthesiswriting.org/slopcheck/api/hosted/analyze";

function onOpen(e) {
  DocumentApp.getUi()
    .createAddonMenu()
    .addItem("Open Slopcheck sidebar", "showSidebar")
    .addToUi();
}

function onInstall(e) {
  onOpen(e);
}

function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("Slopcheck")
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

  const systemPrompt = (
    "You are Slopcheck, an editorial analyst applying the synthesis engineering slop-detection methodology. " +
    "Apply the two-axis discipline: AI-provenance signals (Axis 1) and slop-independence (Axis 2). Report both separately. " +
    "Honor ESL safe-harbor. Use zero em-dashes in your output. " +
    "Use plain-text Markdown suitable for a sidebar (no tables, short headings)."
  );
  const userPrompt = (
    "Analyze this content. Return: (1) AI-provenance verdict; (2) slop-independence verdict; " +
    "(3) top 3 revision recommendations; (4) one-paragraph overall verdict.\n\n---\n\n" + text
  );

  if (options.useByok && options.byokKey && options.byokProvider) {
    return callByok(options.byokProvider, options.byokKey, options.byokModel, systemPrompt, userPrompt);
  }
  return callHosted(systemPrompt, userPrompt);
}

function callHosted(systemPrompt, userPrompt) {
  const payload = {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    systemPrompt: systemPrompt,
    userPrompt: userPrompt,
    maxTokens: 6000,
  };
  const response = UrlFetchApp.fetch(SLOPCHECK_HOSTED_URL, {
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

function callByok(provider, apiKey, model, systemPrompt, userPrompt) {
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
