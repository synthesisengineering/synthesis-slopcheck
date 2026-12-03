# slopcheck

Synthesis SlopCheck is an open-source editorial review for journalists, editors and writers. Paste a draft to see what a reader can learn from it, inspect the passage behind a finding and choose what to change or keep. A site operator can sponsor reviews with a server-side credential. Each installation serves the same MIT-licensed code. Operators can give staff and partner sites independent credentials, daily limits and usage counts.

The quality judgment applies the same editorial questions whether you wrote alone or used AI. Try a complete reported feature or a short footbridge guide in your browser. Both examples include a reporting record and use the editor’s real review controls. [Try the website](https://tools.synthesiswriting.org/slopcheck/) · [About SlopCheck](about.html) · [Tutorial](tutorial.html) · [Quality profile](quality-profile.html) · [FAQ](faq.html)

**Support the open-source work:** https://github.com/sponsors/rajivpant (voluntary, any amount, not a gate on anything).

## Review a published story or compare drafts

Paste a public article link into the editor to preview the extracted headline and text. Check the opening and ending, make any corrections, then choose **Review my draft**. The reporting record for fact checking is a separate input. **Compare a revision** opens the earlier and revised passages side by side. The [complete library example](article-example.html) shows a changed lead and a closing detail worth keeping.

For bulk reviews, a team installs SlopCheck and supplies its own provider credentials. The [operator guide](hosting/MACHINE-REVIEW.md) covers the authenticated HTTP API and agent tools. The [batch quickstart](evaluation/README.md) includes two saved model readings, a resumable run and an offline report where editors can record their own judgments before seeing the reviewer’s.

In the installed command-line program, `slopcheck --preview URL` prints the public article that would be reviewed, without a provider key. Use a text file or standard input when the site gives you only a teaser.

## What it does

Paste your writing and select **Review my draft**. The free review takes one provider request. Each note highlights words from your draft, explains their effect on a reader, and offers a specific edit or a question only you can answer. **Edit passage** changes those words when you save. **Keep as written** records your choice for the current review. An exact quote must match once in its numbered paragraph to become a note.

The quality profile opens with a radar chart, five labeled ratings from 1 to 5, and the exact passage behind a suggested edit or a strength worth keeping. Select a different rating to see its evidence. An unassessed dimension has a gap on the chart. Each rating stands on its own. **Across the article** connects two paragraphs when one qualifies or illuminates the other. **Fact check** compares selected claims with a source you supply.

**Explore a full article review** opens a separate practice copy of a nine-paragraph feature. Follow the gate count from the lead to its qualification, find the detail worth keeping in the closing scene, then edit or keep a passage. The example uses a purpose-written editorial reading and sends no draft to a provider. The [short footbridge tutorial](tutorial.html#short-guide) replays a saved model reading.

When a provider cannot complete your review, the page explains what happened, keeps your draft in the tab and offers a retry. Under **Review options** you can separately choose **Check wording on this device**, which looks for a limited set of English phrases.

**Detailed analysis**, under Review options with your own key, fetches the open source skill files and runs the original report covering two axes:

1. **AI-provenance signals.** Which model-family patterns triggered (Claude, GPT, Gemini, Llama, Grok, DeepSeek, Mistral, Qwen). With short quoted examples. With ESL safe-harbor calibration. Family attribution where discernible.
2. **Slop-independence.** Whether the content carries substance and depth, regardless of how it was authored. Good AI-collaborated content passes; empty content fails regardless of provenance.

Plus fact-check items where the content has citations or quotes, top revision recommendations, and an overall verdict.

The [editorial acceptance cases](tests/editorial-acceptance.md) show the readings the next release should produce, the evidence for each, and how an editor can test them.

## Three ways to use it

1. **Sponsored website review (default).** Paste an article and select **Review my draft**. A full review takes one provider request. The public installation has a site-wide daily limit and accepts up to 48,000 characters across the draft and source.
2. **Your own provider key.** Choose this under Review options. The browser sends your key and draft directly to your provider. Your provider's rates and limits apply.
3. **Use it locally or host it for your organization.** The [hosting guide](hosting/README.md) covers the browser app with a local model, the private server image and public hosting. You can also use the Python CLI or synthesis skills in your agent. The CLI requires Python 3.9 or newer, an internet connection and your own provider API key. Provider charges apply.

## Install the CLI

The CLI needs Python 3.9 or newer, an internet connection and your own provider API key. Provider charges apply only when you request an analysis. Installing changes no agent settings, starts no services and sends no content anywhere.

```sh
# Homebrew
brew install synthesisengineering/tap/slopcheck

# npm, or Bun 1.4.2 or newer (both need Node.js 18 or newer)
npm install -g @synthesiswork/slopcheck
bun add -g @synthesiswork/slopcheck

# The release's own installer: checks the archive's SHA-256, then installs to ~/.local/bin
curl -fsSL https://github.com/synthesisengineering/synthesis-slopcheck/releases/latest/download/install.sh | sh
```

Then `slopcheck --list-models` checks the installation without a provider call. The CLI works on its own; for the wider synthesis work system, see the [downloads page](https://synthesiswork.org/download/).

For direct source use, review the [CLI source](cli/slopcheck.py) and [manual setup guide](cli/README.md). The curl installer is generated by the release builder with the archive's exact SHA-256; the template in this checkout deliberately refuses execution before those values are bound.

## Privacy

- **Sponsored article review.** The host sends the draft and any reporting record to the named provider. The public endpoint stores a single daily usage count. The product does not persist articles or answers on the server. The provider’s own data policy applies.
- **Your own key.** The browser sends your draft and key directly to your provider. It stores the key for the browser session unless you select the option to remember it.
- **On-device wording check.** Choose this in Review options before submitting if you want the draft to stay in the browser. If a hosted review has already been attempted, the service may already have received the draft.

Detailed analysis fetches its skill files from GitHub. The draft and key are excluded from those requests. The writing review uses the substance and specificity questions built into the page.

## Hosting

The same web client works at the site root or beneath a path prefix. It sends a sponsored request to the same origin. The server chooses the provider and model, builds the editorial prompt, and reads its key from its own environment. Private installations belong behind the operator’s authenticated ingress. Public installations reserve a daily slot before contacting the provider. The optional personal-key path calls the selected provider directly from the browser. [Installation and runtime settings](hosting/README.md)

## Providers supported

The [model catalog](model-api.mjs) follows [Ragbot’s cloud engines](https://github.com/synthesisengineering/ragbot/blob/2dddff3edb06d00f54920cdd726c0261d12148e6/engines.yaml). The installed CLI reports the same IDs with `slopcheck --list-models`.

- **OpenAI** — GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Terra and GPT-6 Luna.
- **Anthropic** — Claude Fable 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5.
- **Google** — Gemini 4 Carbon, Neon, Hydrogen and Gemini 3.5 Flash Lite.

The site starts with the operator’s model. Personal-key users choose their provider and model in Review options.

## Files

```
synthesis-slopcheck/
├── index.html                       ← main UI
├── style.css                        ← styling
├── app.js                           ← main logic: tier selection, manifest fetch, analysis flow, result rendering
├── writer-review.mjs                ← writing review, source ranges and on-device wording checks
├── writer-view.mjs                  ← passage notes, writer edits and keep decisions
├── providers.js                     ← provider adapters + hosted-tier adapter
├── orchestrator.js                  ← single-pass vs multi-pass strategy selection
├── passes.js                        ← multi-pass pass definitions
├── cli/                             ← CLI tool (Python, stdlib only)
├── platforms/                       ← GPT Store + Claude Project configuration
├── workers/                         ← Cloudflare Worker for hosted tier
│   └── hosted-tier-spec.md          ← spec; Worker code lands when deployed
├── README.md                        ← this file
├── .gitignore                       ← excludes os and editor temp files
└── _headers                         ← Cloudflare Pages headers (CSP, cache, etc.)
```

External resources loaded by the page:

- `marked` (markdown renderer) from `cdn.jsdelivr.net`: small, well-maintained library. Loaded via CDN to keep the page lean. Privacy-conscious users who self-host can replace with a local copy.

## Local development

This is a static site. No build step. To preview locally:

```sh
cd synthesis-slopcheck
python3 -m http.server 8000
# Open http://localhost:8000 in a browser.
```

Or use any other static file server.

## Deployment

Recommended host: Cloudflare Pages.

1. Push this directory to a GitHub repo (e.g. `github.com/synthesisengineering/synthesis-slopcheck`).
2. In Cloudflare Pages, create a new project connected to that repo.
3. Build settings: no build command, output directory is the repo root.
4. Custom domain: `tools.synthesiswriting.org` with path-based routing to `/slopcheck` (or use a dedicated subdomain).
5. The `_headers` file applies a Content-Security-Policy that limits what the page can do.

Alternative hosts: Vercel, Netlify, GitHub Pages, any other static-file host. The app has no server-side dependencies.

## License

MIT. The skill files this app fetches are CC0-1.0.

## Support the open-source work

If slopcheck and the synthesis engineering skills are useful to you, you can support the open-source effort on [GitHub Sponsors](https://github.com/sponsors/rajivpant). Voluntary. Any amount you choose. Not a gate on anything — the tool is free for everyone, and the source is open for anyone to install locally.

## Versioning

Web app: v0.2.0 (2026-05-19).
Skill methodology: synthesis-content-quality v4.0, synthesis-fact-checking v2.0.

Detailed analysis fetches the skill methodology on demand and caches it for 24 hours.

### Website publication

The page's install section lists the published channels.
`bash build.sh cloudflare` checks it with `tests/test_installation_copy.py`, and
Cloudflare Pages must use that build command. Use `bash scripts/publish-site.sh`
for a direct Pages publication; it runs the same check before invoking Wrangler.
