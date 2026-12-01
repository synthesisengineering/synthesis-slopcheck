# Host the journalist review

SlopCheck is distributed under the [MIT license](../LICENSE). Every installation uses the same browser app and editorial rubric. The organization operating an instance owns its access policy, credentials and operating costs. Keep its private configuration outside this repository.

## Private organization site

Build the supplied image from the repository root with `docker build -t slopcheck .`. Run it on a container service behind the organization's authenticated ingress. Require employee access at the platform, including at the service's underlying address. Expose the app at the root of an internal hostname. The process listens on `PORT` (8080 by default). A GET of `/healthz` reports process readiness and makes no paid request.

Set `SLOPCHECK_HOST_ACCESS=private` after configuring the access boundary. Inject a dedicated provider credential into `SLOPCHECK_REVIEW_KEY` with the platform's secret manager. The browser never receives this credential. By default, the server uses the OpenAI default in the [model catalog](../model-api.mjs). To change it, set `SLOPCHECK_REVIEW_PROVIDER` to `openai`, `anthropic` or `google`, and optionally set `SLOPCHECK_REVIEW_MODEL` to one of that provider's listed IDs. Do not set `SLOPCHECK_LOCAL_MODEL` on a server for other people.

The private service relies on authenticated ingress and the operator's provider-account and capacity controls. The container does not enforce the public site's daily allowance. Restrict concurrent instances, set billing alerts and watch readiness under the organization's usual procedures. Verify an unauthorized visitor is denied and an authorized reporter can finish a review using publishable text before distributing the address. Keep newsroom-specific plugins and employee drafts in the newsroom's own environment.

## Public sponsored site

The Pages Function at `/api/review` takes one full article review per admitted request. It accepts a draft, genre and optional named source. The server sets the rubric, model, input limit (48,000 characters) and output-token limit (8,192). A reporter never selects billing or enters a key. Review options also offers direct access with a personal key.

1. Give the public installation a **separate provider credential** in the Pages secret `SLOPCHECK_REVIEW_KEY`. Configure its Turnstile secret as `TURNSTILE_SECRET_KEY` and its public site key as `SLOPCHECK_SITE_KEY`. The deployment owner chooses the public account, model and daily allowance. Establish provider-side limits that the chosen account actually supports.
2. Create a D1 database for this installation. Apply [the quota schema](quota.sql) to it and export its ID as `SLOPCHECK_REVIEW_DATABASE_ID` for packaging. Set `SLOPCHECK_DAILY_LIMIT` to the approved number of upstream attempts per UTC day. A single conditional database write reserves a slot before each provider call. Failed or timed-out upstream calls keep their slot because they can incur charges. A refused browser check consumes none. The next UTC day starts a fresh allowance. A missing setting or unavailable database closes admission.
3. Use `python3 scripts/prepare_pages.py OUTPUT_DIRECTORY` to prepare the public assets, Functions and deployment bindings in an empty directory. The packager reads the non-secret settings above. Store secrets in Pages. The explicit site publish script uses the same package for deployment. Set the model and provider on the packaging process if overriding their defaults.
4. At the permanent site, verify a full reading, independent source comparison, a refused browser check and the limit reached in a capped test environment. Monitor service errors and provider usage. The count bounds upstream attempts. The bill depends on the chosen model and input/output lengths.

GET `api/review` exposes the provider's display name, browser-challenge site key and character limit. POST returns the reading for this article. No article or reply is persisted by SlopCheck. The public counter stores only the UTC day and number of attempts. The separate integrations proxy uses its own keys and allowances.

## Try the whole site locally

With Node 22 or newer and an Ollama model already installed, run `SLOPCHECK_LOCAL_MODEL=YOUR_INSTALLED_MODEL node hosting/server.mjs` from the checkout. Open the loopback address on port 8080. The server sends the same rubric and draft to the local Ollama process. The real model produces the ratings. Paste a second piece to see its own passages and results. This mode binds only to loopback.
