# Synthesis SlopCheck

SlopCheck gives a reporter a second editorial read before filing a story. Paste a draft to see a passage to revise, a detail worth keeping and any claims that need more reporting. Five ratings describe what readers get from the piece, what it adds, how specific it is, how clearly it reads and what holds a reader’s attention. Select a rating to see the passage behind it. A separate fact check compares claims with a record you supply. You can copy one finding with your own comment for an editor. The public editor works without an account or personal API key. [Open the editor](https://tools.synthesiswriting.org/slopcheck/)

## See a review before submitting a draft

- **Read a complete feature.** A fictional library story says longer opening hours brought in twice as many people. The gate counted entries, and a returning visitor could count twice. Follow the reporter’s choice about the lead and see why the closing scene works. This saved review runs in the browser. [Read the full article and review](https://tools.synthesiswriting.org/slopcheck/article-example.html)
- **Practice on a short news item.** A footbridge guide gives walking advice during a closure. Compare the guide with the works notice, check the hours and the detour separately, then change or keep a passage. [Try the tutorial](https://tools.synthesiswriting.org/slopcheck/tutorial.html)
- **Read the ratings.** Each spoke shows one editorial judgment. The editor shows all five point scores and their equal-weight average, with the relevant passage beside each judgment. Older saved examples show the five word ratings recorded at the time. [Read the chart](https://tools.synthesiswriting.org/slopcheck/quality-profile.html#radar-chart) · [Scoring FAQ](https://tools.synthesiswriting.org/slopcheck/faq.html#overall-score)

A fresh sponsored review sends up to 48,000 characters to the provider named in the editor, including the article, any audience note and the source name and text. If the article alone fits, shorten a long source to the lines that bear on its claims. The saved examples remain available if the daily allowance runs out. For a published article, paste its URL and check that the preview includes the ending. A review of a selection applies only to the words you submit. [Long-article options](https://tools.synthesiswriting.org/slopcheck/faq.html#whole-article) · [Public editor privacy note](https://tools.synthesiswriting.org/slopcheck/#draft-privacy)

## Compare drafts or review articles in another system

Use the browser to see how a revision changed the prose and which passages the reviewer would keep. An engineering team can install the same reviewer, submit articles through a versioned HTTP API or MCP, and run blind comparisons in bulk using its own model credentials. Start with two fictional drafts and saved readings to see the output without making a provider call. [Compare two drafts](https://tools.synthesiswriting.org/slopcheck/compare.html#library) · [Batch quickstart](evaluation/README.md) · [Self-hosted API](hosting/MACHINE-REVIEW.md)

For a newsroom or another organization, build the supplied container or run the Node service from a checkout. The operator controls access, model choice, provider costs and storage. A keyed machine request can retain a review receipt containing quotations. The public browser’s daily counter stores usage totals. [Installation and accounting](hosting/README.md) · [Machine request receipts](hosting/MACHINE-REVIEW.md)

## Install the command-line analysis

The Python CLI in this checkout reads your article with five editorial questions. Each word rating appears beside the exact passage, the reason for the judgment and a decision you can make. A final section lists claims that need reporting. This format starts in CLI 0.4.0. Version 0.3.0 gives the earlier detailed analysis. Use the editor or self-hosted API to compare a claim with an independent source.

The published 0.4.0 CLI shows each word rating and its position on the five-level scale. The 0.5.0 release candidate in this checkout adds the editor’s 0–100 scale. Its opening summary shows the five scores, their equal average when all five are available, and the lowest-rated dimensions. [Read a scorecard example](cli/README.md).

Choose one installation method. The CLI needs Python 3.9 or newer. The npm and Bun wrappers also need Node.js 18 or newer.

~~~sh
brew install synthesisengineering/tap/slopcheck
~~~

~~~sh
npm install -g @synthesiswork/slopcheck
~~~

~~~sh
bun add -g @synthesiswork/slopcheck
~~~

~~~sh
curl -fsSL https://github.com/synthesisengineering/synthesis-slopcheck/releases/latest/download/install.sh | sh
~~~

Run `slopcheck --help` and `slopcheck --list-models` to check the commands and models in your installed version. Website and CLI releases ship independently. CLI 0.3.0 includes an article preview. Run `slopcheck --preview article.txt` to inspect a local draft without sending it to a model. [CLI guide](cli/README.md) · [Published releases](https://github.com/synthesisengineering/synthesis-slopcheck/releases)

## Other places to review writing

Open a published article from the [Chrome or Edge extension](extensions/chrome/README.md) or an [Apple share-sheet shortcut](platforms/apple-shortcuts.md). For a written review inside a chat, use the instructions for [ChatGPT](platforms/gpt-store.md) or [Claude](platforms/claude-project.md). Teams can install their own [Slack bot](integrations/slack/README.md), [Discord bot](integrations/discord/README.md), [Google Docs sidebar](integrations/google-docs/README.md) or [email Worker](workers/email-in/README.md). Each guide explains where the submitted text goes.

## Inspect the rubric or suggest a change

The [review instructions and validation](article-review.mjs) define what counts as evidence. The [editorial acceptance cases](tests/editorial-acceptance.md) show how to test a defensible judgment, including a choice to keep the writer’s words. The [recorded model comparison](evaluation/README.md#replay-two-actual-model-responses) lets you reproduce two different judgments about the same drafts. To challenge a rating, share a public or fictional passage, the intended audience, the judgment you received and what an editor would do differently. [Open an issue](https://github.com/synthesisengineering/synthesis-slopcheck/issues)

SlopCheck is distributed under the [MIT license](LICENSE). The [CLI source](cli/slopcheck.py) contains the rubric it sends with a draft. The website’s optional Detailed analysis uses the separately licensed [synthesis skills](https://github.com/synthesisengineering/synthesis-skills). [About the project](https://tools.synthesiswriting.org/slopcheck/about.html) · [Support the work](https://github.com/sponsors/rajivpant)
