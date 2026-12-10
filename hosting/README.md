# Host the journalist review

Synthesis Story Review is distributed under the [MIT license](../LICENSE). Every installation uses the same browser app and editorial rubric. The organization operating an instance owns its access policy, credentials and operating costs. Keep its private configuration outside this repository.

## Private organization site

Build a local image from the supplied Dockerfile by running `docker build -t synthesis-story-review .` at the repository root. Run it on a container service behind the organization's authenticated ingress. Require employee access at the platform, including at the service's underlying address. Expose the app at the root of an internal hostname. The process listens on `PORT` (8080 by default). A GET of `/healthz` reports process readiness and makes no paid request.

Set `STORY_REVIEW_HOST_ACCESS=private` after configuring the access boundary. Inject a dedicated provider credential into `STORY_REVIEW_REVIEW_KEY` with the platform's secret manager. The browser never receives this credential. By default, the server uses the OpenAI default in the [model catalog](../model-api.mjs). To change it, set `STORY_REVIEW_REVIEW_PROVIDER` to `openai`, `anthropic` or `google`, and optionally set `STORY_REVIEW_REVIEW_MODEL` to one of that provider's listed IDs. Do not set `STORY_REVIEW_LOCAL_MODEL` on a server for other people.

For **separate staff and partner access**, deploy two instances and give each its own provider credential and audience-specific ingress policy. Each site runs the same image. The operator can select a different model or allowance for each. Journalists enter through the address intended for their audience.

**Usage accounting and optional daily limits.** Use a PostgreSQL database reachable only by the server. Apply [the quota schema](quota.sql) once. Put its connection string in the secret `STORY_REVIEW_USAGE_DATABASE_URL`. Set `STORY_REVIEW_USAGE_SCOPE` to a distinct label per audience, such as `staff` or `partners`. A positive `STORY_REVIEW_DAILY_LIMIT` sets that scope’s daily allowance. Omit the limit to count requests without setting a ceiling. Multiple replicas reserve against the same database row before contacting the provider. If the database is unavailable, admission closes and the health check reports the failure. A container built from the supplied Dockerfile includes both the hosting and article-import dependencies. For a source installation, follow the local setup below.

Operators can read daily totals with `SELECT scope, day, used FROM review_quota ORDER BY day DESC, scope;`. Counts represent upstream attempts per UTC day. The quota table contains the scope, date and count. A machine installation that accepts keyed requests also stores [review receipts](MACHINE-REVIEW.md). Each installation can also use its own database and account. If accounting is handled entirely by the hosting organization, leave all three usage settings unset. A configured limit always requires durable accounting.

Restrict the private instances to the intended audiences, set billing alerts and monitor readiness. Verify an unauthorized visitor is denied and an authorized reporter can finish a review using publishable text before distributing an address. Keep newsroom-specific plugins and employee drafts in the newsroom’s own environment.

## Migrate installation settings

New installations use `STORY_REVIEW_` followed by the setting's existing suffix. For example, use `STORY_REVIEW_AUTH_MODE` for sign-in, `STORY_REVIEW_API_TOKEN` for machine access, `STORY_REVIEW_DAILY_LIMIT` for the daily allowance and `STORY_REVIEW_REVIEW_KEY` for the funded reviewer. Standard names such as `PORT` and `TURNSTILE_SECRET_KEY` keep their spelling.

1. Deploy a version that understands both prefixes while your existing `SLOPCHECK_` settings are still present. An old installation supplies the same values to the reviewer and access policy.
2. Copy each existing value to its corresponding new name. During a rolling update, old and new replicas must use the same signing secrets, provider credentials, database, quota scope, receipt directory and saved-review settings. Two spellings of a setting may coexist when their values match exactly. Different values, including an empty value paired with a nonempty one, stop the service before it admits a review. Diagnostics identify the variable names.
3. On Cloudflare, keep the existing D1 database ID and KV namespace ID. The Pages packager writes the new binding names. Switch each native binding in one deployment. Two separately created bindings can refer to the same resource but appear as different objects to the Worker. A conflicting binding stops the request before it can use a different counter. The daily total and any funding pause follow their original database, scope and KV keys.
4. Verify the installation's normal sign-in, its denial of an unauthenticated request, the funded review route and the counter. Check that the machine client can read its configuration and that an authorized reporter can reopen an existing saved review if history is enabled. If reverting to an older release, restore its variable and binding names with the same values before routing traffic to it. Retire the old entries after every replica, integration and rollback target supports the new names.

The two variable names are aliases for one setting. Omitting both uses the documented default. Existing publisher manifests may keep their credential variable names during migration. The email Worker has a separate deployment and binding. The CLI installer accepts either name for its install directory, and an explicit `--prefix` selects the destination. Applications installed from a previously published package follow that version's instructions.

Keep the same Cloudflare project, database and namespace when rolling out this change. Existing service URLs, signed receipts, browser preferences, cookies and versioned protocol identifiers continue to refer to the same installation.

## Import stories from your publication

An editor can paste a published story link and preview the edition held in your content system. Your installation can register a publisher adapter for selected hosts and paths. The adapter checks the reader’s access and identifies the article, edition and any missing material. When the editor asks for a review, the server checks whether that edition can go to the configured model. Other publications’ links continue through the ordinary public importer.

Use the fictional publisher to try a complete story, a partial story and an access denial with disposable local credentials. The public Synthesis Story Review editor has no private publisher adapters. [Try the fixture and author an adapter](../publisher-sources/README.md) · [Install and operate a versioned source](../publisher-sources/CONTRACT.md).

## Monthly story coverage

To find how many staff originals received a quality review, an operator can join a closed month's publishing inventory to completed reviews on the first-published versions. The offline report also counts optional drafting assessments and documented writing-tool actions separately. [Run the fictional example and prepare the two exports](MONTHLY-REPORT.md).

## Give your installation a name and logo

A reporter can recognize the site their publication operates from any page. The header shows the installation name, its operator and a credit linking to Synthesis Story Review and the MIT license. The original name appears if you omit these settings.

Keep a JSON file outside the source repository. For example:

```json
{
  "displayName": "Harbor Copy Desk",
  "organization": "Harbor Press",
  "logo": "newsroom.png"
}
```

Set `STORY_REVIEW_INSTALLATION_CONFIG` to the path to this file. On the Node server, mount its directory read-only and restart the service. For Cloudflare Pages, set the variable in the build environment when packaging the site. Inspect the resulting header before publishing. The two names are required. The logo is optional and must be a local PNG, JPEG or WebP up to 256 KiB in the same directory. The public pages receive the two names and the selected image.

Set sign-in and usage limits separately. A branded public site still enforces its configured daily allowance. A self-hosted editor with no configured ceiling says so above the draft. The operator’s provider can still apply billing or rate limits.

## Optional Google sign-in

A self-hosted editor can admit selected Google accounts, everyone in selected Google Workspace domains, or the people admitted by an installation’s existing access policy. The default `STORY_REVIEW_AUTH_MODE=off` uses the existing hosting configuration. These settings apply to the Node server in this image. The public website requires no visitor account.

### A Google sign-in button on your own installation

1. Give the service an HTTPS origin, such as `https://editor.example.org`. Create a Google OAuth web client. Register that origin as an authorized JavaScript origin and register `https://editor.example.org/auth/google` as an exact authorized redirect URI. Follow [Google’s web client setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
2. Set `STORY_REVIEW_AUTH_MODE=google`, `STORY_REVIEW_AUTH_ORIGIN` to that origin and `STORY_REVIEW_AUTH_CLIENT_ID` to the web client ID. The sign-in button requests identity only. It asks for no access to mail, files or other Google services. Supply a shared 32-byte base64url key as `STORY_REVIEW_AUTH_SESSION_SECRET` from the installation’s secret store. All replicas use the same key. Rotating it signs existing browser sessions out.
3. Set `STORY_REVIEW_AUTH_ALLOWED_EMAILS` to comma-separated exact accounts, `STORY_REVIEW_AUTH_ALLOWED_DOMAINS` to comma-separated exact Workspace domains, or both. A verified identity that matches either list qualifies. The domain check uses Google’s signed hosted-domain claim. For example, an account using a secondary email domain may belong to a different hosted domain. Check what Google issues for the accounts you intend to admit. For a single account the native sign-in accepts a managed Google Workspace address or a verified Gmail address.
4. Open the editor and choose **Sign in with Google**. After a successful sign-in the reader returns to the page they requested. The encrypted, host-only browser session expires within an hour and the allowed list is checked on each request. The editor’s **Sign out** button ends that browser session. Operator-funded reviews use the installation’s server-held provider credential. [Google’s identity-token verification guidance](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)

### An installation already using Google Identity-Aware Proxy

Set `STORY_REVIEW_AUTH_MODE=iap` and `STORY_REVIEW_IAP_AUDIENCE` to the exact signed-header audience of the protected service. The server verifies Google’s signed assertion for that service. The user signs in at the proxy once. Apply at least one allowed account, hosted domain or installation policy. Keep the platform’s access rules on all routes to the service. [Google’s signed-header configuration](https://docs.cloud.google.com/iap/docs/signed-headers-howto)

To use an existing access list, configure `STORY_REVIEW_AUTH_POLICY_URL` with the HTTPS address of your trusted policy service. Synthesis Story Review reads `X-Goog-IAP-JWT-Assertion` at its own gateway and verifies it. On each protected browser request Synthesis Story Review sends a GET to the configured policy address with that same signed assertion in `Authorization: Bearer <assertion>`. The request carries only the identity assertion and follows no redirects. The policy service validates Google’s signature and the original Synthesis Story Review service audience, then consults its own access rules.

| Policy response | What the editor receives |
| --- | --- |
| HTTP 204, or HTTP 200 and JSON `{"allowed":true}` | Access, subject to any local allowlists |
| HTTP 401, HTTP 403, or HTTP 200 and JSON `{"allowed":false}` | Access denied |
| Timeout, redirect, unreadable response or service error | Access temporarily unavailable |

An operator can use a policy on its own or require both the policy and a local allowlist match. Changes to a policy take effect on the next request. The application protects the editor, page assets, link import and sponsored article reviews. The readiness endpoint `/healthz` makes no provider call. The separately enabled machine API requires its own operator-issued bearer token.

## Private saved reviews

The self-hosted editor offers [private saved reviews](SAVED-REVIEWS.md). A standalone installation lets a writer save a draft before it has a newsroom link. The draft must have been reviewed without an attached source, and only its owner can open it. A publication can instead connect an installation to its publishing system so a reporter can share a finding with a colleague who has current story access. Both use verified sign-in, a separate history database and a retention period the operator sets.

## Self-hosted review API and agent tools

A publishing system can submit its original article text and reporting directly to this installation. A model-evaluation team can submit anonymous draft IDs under the same assignment and reviewer configuration. The [API reference and operator guide](MACHINE-REVIEW.md) covers credentials, validated responses, persistent retries and the MCP tools. The [OpenAPI definition](schema/openapi.json) and [result schema](schema/review-result.json) are included with the source.

## Public sponsored site

The Pages Function at `/api/review` takes one full article review per admitted request. It accepts a draft, genre and optional named source. The server sets the rubric, model, input limit (48,000 characters) and output-token limit (8,192). A reporter never selects billing or enters a key. Review options also offers direct access with a personal key.

1. Give the public installation a **separate provider credential** in the Pages secret `STORY_REVIEW_REVIEW_KEY`. Configure its Turnstile secret as `TURNSTILE_SECRET_KEY` and its public site key as `STORY_REVIEW_SITE_KEY`. The deployment owner chooses the public account, model and daily allowance. Establish provider-side limits that the chosen account actually supports.
2. Create a D1 database for this installation. Apply [the quota schema](quota.sql) to it and export its ID as `STORY_REVIEW_REVIEW_DATABASE_ID` for packaging. Set `STORY_REVIEW_DAILY_LIMIT` to the approved number of upstream attempts per UTC day. A single conditional database write reserves a slot before each provider call. Failed or timed-out upstream calls keep their slot because they can incur charges. A refused browser check consumes none. The next UTC day starts a fresh allowance and the previous day’s total remains available. The scope defaults to `public`. Set a distinct `STORY_REVIEW_USAGE_SCOPE` if multiple sites share a database. A missing setting or unavailable database closes admission.
3. From the repository root, use Node.js 22 or later and run `npm ci --prefix workers/email-in` to install the locked Cloudflare compiler used by the public site and the email Worker. With the non-secret settings above exported, run `bash scripts/build-pages.sh OUTPUT_DIRECTORY` with an empty destination. It packages the public editor and compiles its review service locally. The compiled worker is in `OUTPUT_DIRECTORY/bundle`. This build needs no Cloudflare login or model key.
4. To publish to the Pages project named `slopcheck` in your Cloudflare account, run `bash scripts/publish-site.sh` after signing in to that account. It runs the same local build before uploading. For a deployment pipeline that handles its own compilation, `python3 scripts/prepare_pages.py OUTPUT_DIRECTORY` prepares the files in an empty destination. Set the model and provider in the packaging environment if overriding their defaults. Store secrets in Pages.
5. At the permanent site, verify a full reading, independent source comparison, a refused browser check and the limit reached in a capped test environment. Monitor service errors and provider usage. The count bounds upstream attempts. The bill depends on the chosen model and input/output lengths.

`GET /api/review` exposes the provider’s display name, browser-challenge site key, input limit and this installation’s current allowance. Reading it consumes no review. For a capped installation the response includes, for example, `"allowance":{"limit":100,"remaining":7,"resetsAt":"2027-01-02T00:00:00.000Z"}`. A zero balance means all attempts for the UTC day have been used. If the count cannot be read, `remaining` is null. An uncapped self-hosted installation returns `"allowance":{"limit":null}`. Each browser sees a shared balance. The server reserves the next available slot when it accepts a submission.

`POST /api/review` returns the completed reading. If it returns HTTP 429, the response tells the editor what the writer can do next.

| Response code | What the writer sees |
| --- | --- |
| `daily_allowance_exhausted` | All sponsored attempts for this UTC day are used. The editor shows when the allowance resets. |
| `sponsor_funding_paused` | OpenAI has reported a spending limit or exhausted credits. Daily slots may still be available. The writer can keep the draft in the tab, try the saved example, use their own key or run the open-source editor. |
| `reviewer_busy` | The provider is temporarily at capacity. The writer can retry. A gateway can also return an unclassified 429. |

After an explicit funding refusal, the public site can remember the pause in its existing `STORY_REVIEW_KV` binding for five minutes. A visitor who arrives while the pause is visible sees it beside the daily counter. Checking availability makes no model request. After the pause expires, the next writer who submits a draft tries the provider again. An operator managing a monthly budget should also check which spending controls their provider account supports. Some limits can take time to take effect. [OpenAI project settings](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform) · [OpenAI spending-limit errors](https://help.openai.com/en/articles/6614457-troubleshooting-api-usage-and-spend-limits).

The public browser endpoint does not save the draft or response. The public counter stores the scope, UTC day and number of attempts. The separate integrations proxy uses its own keys and allowances.

## Try the whole site locally

Local model reviews can take a few minutes for a complete feature. The private editor allows five minutes by default with Ollama and 85 seconds with a hosted provider. Set `STORY_REVIEW_REVIEW_TIMEOUT_MS` to match the installation, up to one hour. The editor reads that setting from the service. The separate machine request timeout is described in the [operator guide](MACHINE-REVIEW.md).

Use Node.js 22.13 or newer. From the repository root, install both locked dependency sets. The article importer needs its own packages even when the editor can already open a pasted draft.

~~~sh
npm ci --prefix hosting
npm ci --prefix article-input
~~~

Start Ollama and use `ollama list` to find an installed model name. Set `STORY_REVIEW_LOCAL_MODEL` to that exact name in the server environment, then run `node hosting/server.mjs`. Open `http://127.0.0.1:8080/`. The editor sends the draft and rubric to the local model and displays its judgments. For an offline exercise without a model, open the worked tutorial from the website or run the [saved two-draft comparison](../evaluation/README.md#try-two-drafts-without-a-key).

### Optional drafting estimate

The writing editor works independently of the drafting estimate. A self-hoster can enable that separate, browser-local check with `STORY_REVIEW_INVOLVEMENT_PROFILE` after evaluating a reference on the kinds of writing the installation serves. The [operator guide](../evaluation/drafting-estimate.md) explains the population, test data, versioned result and unavailable cases.

### Voluntary evidence about a draft

Reporters can record how they used a tool or check evidence about a particular passage or original file. A private installation can offer a specific issuer check, signed revision records or offline verification of original images. The [version 1 policy and evidence contract](PROVENANCE.md) covers consent, access, storage, licensing and each method’s limits.

## Voluntary editorial feedback

A writer can compose a short note after reviewing an article and copy it to a desk editor. The form begins empty and makes no request when the writer types or copies. On a self-hosted installation, the default is private handoff. Set `STORY_REVIEW_FEEDBACK_URL` to an HTTPS page you operate if you want to show a feedback link. The editor opens the configured address without appending the note. The writer decides what to paste and submit.
