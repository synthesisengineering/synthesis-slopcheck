# Contributing to Synthesis Story Review

Synthesis Story Review is an MIT-licensed editorial reviewer. The browser editor, optional self-hosted service, command-line analysis and integrations have different inputs and outputs. Identify the entry point a user will actually run before changing a claim or a test.

## Source map

- The journalist editor starts in `index.html` and `app.js`. Article review instructions and validation live in `article-review.mjs`. The chart and passages are rendered by `article-view.mjs`. The worked pages use saved fictional material.
- `article-input/` extracts text from public articles. `functions/` hosts the sponsored browser review on Pages. `hosting/` implements the private service, metering, versioned machine API and MCP adapter. `evaluation/` builds and replays blinded comparisons.
- `cli/story_review.py` produces the terminal’s written analysis. `packages/` holds the npm launcher, installer and packaging sources. `workers/email-in/`, `integrations/` and `extensions/chrome/` have instructions next to their implementations.
- The [distribution workflow](.github/workflows/distribution.yml) defines what runs for a pull request. The [editorial acceptance guide](tests/editorial-acceptance.md) describes decisions that a test of syntax or navigation cannot establish.

## Change and test rules

Write the failing test first for a change to the CLI, installer, distribution builder, website installation instructions or email Worker. Keep the CLI and its tests runnable with Python 3.9, including Apple’s system interpreter. Keep credentials, private deployment details and personal paths out of the public source and examples.

From the repository root, run the relevant workflow commands. For the full Python, browser and service checks, install the locked Node dependencies before exercising article import, MCP or the browser.

~~~sh
python3 -m unittest discover -s tests -v
sh -n packages/curl/install.sh
node --check packages/npm/bin/story-review.js
python3 -m compileall -q cli scripts
npm ci --prefix article-input --ignore-scripts --no-audit --no-fund
npm ci --prefix hosting --ignore-scripts --no-audit --no-fund
node --test tests/writer-review.test.cjs tests/article-review.test.mjs tests/game-listings.test.mjs tests/google-docs.test.mjs
node --test tests/article-input.test.mjs tests/service-contract.test.mjs tests/batch-compare.test.mjs
~~~

Run the Chromium suite from `tests/browser` after `npm ci` and `npx --no-install playwright-core install --only-shell chromium`. Run `npm test` there. In `workers/email-in`, use `npm ci`, `npm test` and `npx --no-install wrangler deploy --dry-run --outdir /absolute/path/to/new-bundle` to check the mail handler’s distributable bundle. The database job uses a temporary PostgreSQL instance to test persistence and concurrent reservations.

## Merge, release and deployment

Changes reach `main` through pull requests. The required `ci` job depends on the operating-system matrix, email Worker and database tests. The check applies to administrators too. Merging source, publishing a CLI package and deploying a site are separate operations.

- To release the CLI, change the version in `packages/npm/package.json`, include the matching changelog entry if the repository keeps one, and merge the checked revision. The release tool verifies a clean, current `main` with successful CI, checks the proposed version, builds from a fresh GitHub clone, and verifies the uploaded assets and the Homebrew tap. Follow the [release procedure](packages/npm/PUBLISHING.md). Owner approval applies to the specific release. npm publication is separately approved. Use the release tool for tags and releases.
- Prepare the website from the intended revision and installation settings using the [hosting guide](hosting/README.md#public-sponsored-site). `scripts/publish-site.sh` builds and uploads the curated Pages package. The [mail Worker](workers/email-in/README.md) deploys independently. Obtain the owner’s approval for each production deployment.
