# Host the journalist review

SlopCheck is distributed under the [MIT license](../LICENSE). Every installation uses the same browser app and editorial rubric. The organization operating an instance owns its access policy, credentials and operating costs. Keep its private configuration outside this repository.

## Private organization site

Build the supplied image from the repository root with `docker build -t slopcheck .`. Run it on a container service behind the organization's authenticated ingress. Require employee access at the platform, including at the service's underlying address. Expose the app at the root of an internal hostname. The process listens on `PORT` (8080 by default). A GET of `/healthz` reports process readiness and makes no paid request.

Set `SLOPCHECK_HOST_ACCESS=private` after configuring the access boundary. Inject a dedicated provider credential into `SLOPCHECK_REVIEW_KEY` with the platform's secret manager. The browser never receives this credential. By default, the server uses the OpenAI default in the [model catalog](../model-api.mjs). To change it, set `SLOPCHECK_REVIEW_PROVIDER` to `openai`, `anthropic` or `google`, and optionally set `SLOPCHECK_REVIEW_MODEL` to one of that provider's listed IDs. Do not set `SLOPCHECK_LOCAL_MODEL` on a server for other people.

For **separate staff and partner access**, deploy two instances and give each its own provider credential and audience-specific ingress policy. Each site runs the same image. The operator can select a different model or allowance for each. Journalists enter through the address intended for their audience.

**Usage accounting and optional daily limits.** Use a PostgreSQL database reachable only by the server. Apply [the quota schema](quota.sql) once. Put its connection string in the secret `SLOPCHECK_USAGE_DATABASE_URL`. Set `SLOPCHECK_USAGE_SCOPE` to a distinct label per audience, such as `staff` or `partners`. A positive `SLOPCHECK_DAILY_LIMIT` sets that scope’s daily allowance. Omit the limit to count requests without setting a ceiling. Multiple replicas reserve against the same database row before contacting the provider. If the database is unavailable, admission closes and the health check reports the failure. For local source execution with accounting, install the hosting package’s locked dependencies. The published container build includes them.

Operators can read daily totals with `SELECT scope, day, used FROM review_quota ORDER BY day DESC, scope;`. Counts represent upstream attempts per UTC day. Storage contains the scope, date and count only. Each installation can also use its own database and account. If accounting is handled entirely by the hosting organization, leave all three usage settings unset. A configured limit always requires durable accounting.

Restrict the private instances to the intended audiences, set billing alerts and monitor readiness. Verify an unauthorized visitor is denied and an authorized reporter can finish a review using publishable text before distributing an address. Keep newsroom-specific plugins and employee drafts in the newsroom’s own environment.

## Self-hosted review API and agent tools

A publishing system can submit its original article text and reporting directly to this installation. A model-evaluation team can submit anonymous draft IDs under the same assignment and reviewer configuration. The [API reference and operator guide](MACHINE-REVIEW.md) covers credentials, validated responses, persistent retries and the MCP tools. The [OpenAPI definition](schema/openapi.json) and [result schema](schema/review-result.json) are included with the source.

## Public sponsored site

The Pages Function at `/api/review` takes one full article review per admitted request. It accepts a draft, genre and optional named source. The server sets the rubric, model, input limit (48,000 characters) and output-token limit (8,192). A reporter never selects billing or enters a key. Review options also offers direct access with a personal key.

1. Give the public installation a **separate provider credential** in the Pages secret `SLOPCHECK_REVIEW_KEY`. Configure its Turnstile secret as `TURNSTILE_SECRET_KEY` and its public site key as `SLOPCHECK_SITE_KEY`. The deployment owner chooses the public account, model and daily allowance. Establish provider-side limits that the chosen account actually supports.
2. Create a D1 database for this installation. Apply [the quota schema](quota.sql) to it and export its ID as `SLOPCHECK_REVIEW_DATABASE_ID` for packaging. Set `SLOPCHECK_DAILY_LIMIT` to the approved number of upstream attempts per UTC day. A single conditional database write reserves a slot before each provider call. Failed or timed-out upstream calls keep their slot because they can incur charges. A refused browser check consumes none. The next UTC day starts a fresh allowance and the previous day’s total remains available. The scope defaults to `public`. Set a distinct `SLOPCHECK_USAGE_SCOPE` if multiple sites share a database. A missing setting or unavailable database closes admission.
3. Use `python3 scripts/prepare_pages.py OUTPUT_DIRECTORY` to prepare the public assets, Functions and deployment bindings in an empty directory. The packager reads the non-secret settings above. Store secrets in Pages. The explicit site publish script uses the same package for deployment. Set the model and provider on the packaging process if overriding their defaults.
4. At the permanent site, verify a full reading, independent source comparison, a refused browser check and the limit reached in a capped test environment. Monitor service errors and provider usage. The count bounds upstream attempts. The bill depends on the chosen model and input/output lengths.

GET `api/review` exposes the provider's display name, browser-challenge site key and character limit. POST returns the reading for this article. No article or reply is persisted by SlopCheck. The public counter stores the scope, UTC day and number of attempts. The separate integrations proxy uses its own keys and allowances.

## Try the whole site locally

Local model reviews can take a few minutes for a complete feature. The private editor allows five minutes by default with Ollama and 85 seconds with a hosted provider. Set `SLOPCHECK_REVIEW_TIMEOUT_MS` to match the installation, up to one hour. The editor reads that setting from the service. The separate machine request timeout is described in the [operator guide](MACHINE-REVIEW.md).

With Node 22 or newer and an Ollama model already installed, run `SLOPCHECK_LOCAL_MODEL=YOUR_INSTALLED_MODEL node hosting/server.mjs` from the checkout. Open the loopback address on port 8080. The server sends the same rubric and draft to the local Ollama process. The real model produces the ratings. Paste a second piece to see its own passages and results. This mode binds only to loopback.
