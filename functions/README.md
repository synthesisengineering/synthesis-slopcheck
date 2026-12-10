# Operate Synthesis Story Review on Cloudflare Pages

The public editor, article preview and optional integrations have different jobs and different billing controls. A reporter who presses **Review my draft** uses the sponsored article service. A bot sending a short analysis prompt uses the separate integrations proxy.

| Route | What the caller receives | Operator configuration |
| --- | --- | --- |
| `GET /api/review` | The named reviewer, character limit and public browser-challenge settings | [Article review setup](../hosting/README.md#public-sponsored-site) |
| `POST /api/review` | Five writing ratings, supporting passages and source-check decisions for one article | Server-held review key, Turnstile and a D1 daily allowance |
| `POST /api/import` | An editable preview of a public article before a model review | Browser check and public Internet access |
| `POST /api/hosted/analyze` | A text response to the prompts sent by a configured integration | Separate provider credentials, model allowlist and KV counters |

Bulk review belongs on the installing organization’s own service. [Private API and durable request receipts](../hosting/MACHINE-REVIEW.md)

## Configure a sponsored article review

Follow the [hosting guide](../hosting/README.md#public-sponsored-site) to configure the provider key, browser challenge, quota database, and daily allowance. Build the staged public directory with the project’s [Pages packager](../scripts/prepare_pages.py). It includes the assets and Functions the editor needs. Serving the entire Git checkout would expose files outside that package.

## Configure the optional integrations proxy

Use a KV namespace bound as `STORY_REVIEW_KV`. Set the model allowlist and limits in the operator’s Pages configuration. Put secret values in the Pages project’s secret store. With Wrangler, `wrangler pages secret put NAME --project-name PROJECT` prompts for a value. Use the deployment’s actual project name.

- Set `TURNSTILE_SECRET_KEY` for browser checks and `IP_HASH_SALT` for daily network counters.
- Configure dedicated provider credentials for the models the installation offers. The names are `STORY_REVIEW_ANTHROPIC_KEY`, `STORY_REVIEW_OPENAI_KEY` and `STORY_REVIEW_GOOGLE_KEY`. The sponsored article endpoint uses its own `STORY_REVIEW_REVIEW_KEY`.
- A trusted application that runs on your servers can use the installation’s `INTERNAL_PROXY_KEY`. Keep this secret in server-side configuration at both ends of that connection.
- `ALLOWED_MODELS` lists permitted model IDs. `MAX_USER_CONTENT_CHARS` limits an integration’s supplied text. `PER_IP_DAILY_LIMIT` counts successful provider requests per network per UTC day. One detailed analysis may make more than one request.
- `GLOBAL_DAILY_BUDGET_USD` is an estimate used to stop later requests. Compare actual usage with provider billing and configure the provider controls available to your account. [How the proxy accounts for use](../workers/hosted-tier-spec.md)

## Verify an installation

Use an isolated test project, its own database and KV namespace, and a publishable fixture. Open the editor, confirm the provider disclosure, submit the fixture and check that a writing rating opens the cited passage. Check the separate claim results against the fixture’s source. Test an exhausted allowance in the test installation. For an integration, send a test from its normal interface and compare the returned text and usage records with the provider’s dashboard.
