# Synthesis Story Review

Synthesis Story Review (formerly SlopCheck) gives a reporter a second editorial read of a draft or a published story. Paste a draft to see a passage to revise, a detail worth keeping and any claims that need more reporting. Five ratings describe what readers get from the piece, what it adds, how specific it is, how clearly it reads and what holds a reader’s attention. Select a rating to see the passage behind it. A separate fact check compares claims with a record you supply. You can copy one finding with your own comment for an editor. The public editor works without an account or personal API key. [Open the editor](https://storyreview.synthesiswork.org/)

## See a review before submitting a draft

- **Read a complete feature.** A fictional library story says longer opening hours brought in twice as many people. The gate counted entries, and a returning visitor could count twice. Follow the reporter’s choice about the lead and see why the closing scene works. This saved review runs in the browser. [Read the full article and review](https://storyreview.synthesiswork.org/article-example.html)
- **Practice on a short news item.** A footbridge guide gives walking advice during a closure. Compare the guide with the works notice, check the hours and the detour separately, then change or keep a passage. [Try the tutorial](https://storyreview.synthesiswork.org/tutorial.html)
- **Read the ratings.** Each spoke shows one editorial judgment. The editor shows all five point scores and their equal-weight average, with the relevant passage beside each judgment. Older saved examples show the five word ratings recorded at the time. [Read the chart](https://storyreview.synthesiswork.org/quality-profile.html#radar-chart) · [Scoring FAQ](https://storyreview.synthesiswork.org/faq.html#overall-score)

A fresh sponsored review sends up to 48,000 characters to the provider named in the editor, including the article, any audience note and the name and text of each reporting record. If the article alone fits, shorten a long source to the lines that bear on its claims. The saved examples remain available if the daily allowance runs out. For a published article, paste its URL and check that the preview includes the ending. A review of a selection applies only to the words you submit. [Long-article options](https://storyreview.synthesiswork.org/faq.html#whole-article) · [Public editor privacy note](https://storyreview.synthesiswork.org/#draft-privacy)

## Compare drafts or review articles in another system

Use the browser to see how a revision changed the prose and which passages the reviewer would keep. An engineering team can install the same reviewer, submit articles through a versioned HTTP API or MCP, and run blind comparisons in bulk using its own model credentials. Start with two fictional drafts and saved readings to see the output without making a provider call. [Compare two drafts](https://storyreview.synthesiswork.org/compare.html#library) · [Batch quickstart](evaluation/README.md) · [Self-hosted API](hosting/MACHINE-REVIEW.md)

For a newsroom or another organization, build the supplied container or run the Node service from a checkout. The operator controls access, model choice, provider costs and storage. A keyed machine request can retain a review receipt containing quotations. The public browser’s daily counter stores usage totals. [Installation and accounting](hosting/README.md) · [Machine request receipts](hosting/MACHINE-REVIEW.md)

## Install the command-line analysis

The Python CLI in this checkout reads your article with five editorial questions. Each word rating appears beside the exact passage, the reason for the judgment and a decision you can make. A final section lists claims that need reporting. This format starts in CLI 0.4.0. Version 0.3.0 gives the earlier detailed analysis. Use the editor or self-hosted API to compare a claim with an independent source.

CLI 0.5.0 reports the editor’s 0–100 scores alongside the five word ratings. Its opening summary shows the five scores, their equal average when all five are available, and the lowest-rated dimensions. [Read a scorecard example](cli/README.md).

The project began as SlopCheck. From CLI 0.6.0, the terminal command is `synthesis-story-review` and the npm package is `@synthesiswork/story-review`. The original [SlopCheck 0.5.0 release](https://github.com/synthesisengineering/synthesis-story-review/releases/tag/v0.5.0) remains available for people reproducing an older review.

Choose one installation method. The CLI needs Python 3.9 or newer. The npm and Bun wrappers also need Node.js 18 or newer.

~~~sh
brew install synthesisengineering/tap/synthesis-story-review
~~~

~~~sh
npm install -g @synthesiswork/story-review
~~~

~~~sh
bun add -g @synthesiswork/story-review
~~~

~~~sh
curl -fsSL https://github.com/synthesisengineering/synthesis-story-review/releases/latest/download/install.sh | sh
~~~

Run `synthesis-story-review --help` and `synthesis-story-review --list-models` to check the commands and models in your installed version. Website and CLI releases ship independently. CLI 0.3.0 includes an article preview. Run `synthesis-story-review --preview article.txt` to inspect a local draft without sending it to a model. [CLI guide](cli/README.md) · [Published releases](https://github.com/synthesisengineering/synthesis-story-review/releases)

## Other places to review writing

Open a published article from the [Chrome or Edge extension](extensions/chrome/README.md) or an [Apple share-sheet shortcut](platforms/apple-shortcuts.md). For a written review inside a chat, use the instructions for [ChatGPT](platforms/gpt-store.md) or [Claude](platforms/claude-project.md). Teams can install their own [Slack bot](integrations/slack/README.md), [Discord bot](integrations/discord/README.md), [Google Docs sidebar](integrations/google-docs/README.md) or [email Worker](workers/email-in/README.md). Each guide explains where the submitted text goes.

## Inspect the rubric or suggest a change

The [review instructions and validation](article-review.mjs) define what counts as evidence. The [editorial acceptance cases](tests/editorial-acceptance.md) show how to test a defensible judgment, including a choice to keep the writer’s words. The [recorded model comparison](evaluation/README.md#replay-two-actual-model-responses) lets you reproduce two different judgments about the same drafts. To challenge a rating, share a public or fictional passage, the intended audience, the judgment you received and what an editor would do differently. [Open an issue](https://github.com/synthesisengineering/synthesis-story-review/issues)

Synthesis Story Review is distributed under the [MIT license](LICENSE). The [CLI source](cli/story_review.py) contains the rubric it sends with a draft. The website’s optional Detailed analysis uses the separately licensed [synthesis skills](https://github.com/synthesisengineering/synthesis-skills). [About the project](https://storyreview.synthesiswork.org/about.html) · [Support the work](https://github.com/sponsors/rajivpant)
