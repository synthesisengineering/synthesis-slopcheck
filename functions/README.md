# Pages Functions — slopcheck hosted tier

This directory contains the Cloudflare Pages Functions that implement the honor-system hosted tier. Architecture and policy live in [../workers/hosted-tier-spec.md](../workers/hosted-tier-spec.md). This README is the deployment runbook.

The browser’s sponsored article endpoint, independent credential, daily limit and installable private server are described in the [hosting guide](../hosting/README.md). The remaining sections describe the integrations proxy.

The public editor also calls `POST /api/import` when a writer previews a link. It uses the same browser check, reads a bounded public HTML page through the Worker's default Internet service and returns editable plain text. Use public-only egress for this route. It needs no provider credential or private-network binding. The authenticated bulk endpoint runs on the [self-hosted installation](../hosting/MACHINE-REVIEW.md).

## Filesystem routing

Pages Functions auto-route by filesystem path. The current routes:

| Path | Function | Purpose |
|------|----------|---------|
| `POST /api/hosted/analyze` | [`api/hosted/analyze.js`](api/hosted/analyze.js) | Hosted-tier proxy with seven safety layers |

Shared utilities live under [`api/hosted/_lib/`](api/hosted/_lib/) and are not exposed as routes (Pages ignores `_lib`).

## Bindings and secrets

### KV namespace

Create the namespace once:

```sh
wrangler kv:namespace create slopcheck_hosted_tier --preview false
```

Paste the returned id into [`../wrangler.toml`](../wrangler.toml) under the `[[kv_namespaces]]` block.

### Secrets

Set each secret via:

```sh
wrangler pages secret put SLOPCHECK_ANTHROPIC_KEY --project-name slopcheck
wrangler pages secret put SLOPCHECK_OPENAI_KEY --project-name slopcheck
wrangler pages secret put SLOPCHECK_GOOGLE_KEY --project-name slopcheck
wrangler pages secret put TURNSTILE_SECRET_KEY --project-name slopcheck
wrangler pages secret put IP_HASH_SALT --project-name slopcheck
wrangler pages secret put INTERNAL_PROXY_KEY --project-name slopcheck
```

`INTERNAL_PROXY_KEY` must match the email Worker's secret. The hosted Function
accepts that key instead of Turnstile for the email channel; leave Turnstile
enabled for web requests.

The three API keys are **dedicated slopcheck keys**, isolated from Ragbot's keys. Create each at the provider console BEFORE this step:

- Anthropic: https://console.anthropic.com/settings/keys
- OpenAI: https://platform.openai.com/api-keys
- Google: https://aistudio.google.com/apikey

Apply the monthly spend cap on each provider dashboard before deploying the Function. Recommended default: $200/mo per provider.

The Turnstile secret comes from https://dash.cloudflare.com → Turnstile → new site. Mode: Managed. Save the **site key** (public, embedded in the frontend) and the **secret key** (private, set via the command above).

Generate `IP_HASH_SALT` once with a CSPRNG and save it to your password manager:

```sh
node -e "console.log(crypto.randomBytes(32).toString('hex'))" | wrangler pages secret put IP_HASH_SALT --project-name slopcheck
```

## Env vars (non-secret)

Set in [`../wrangler.toml`](../wrangler.toml) and adjustable per environment:

| Var | Default | Purpose |
|-----|---------|---------|
| `PER_IP_DAILY_LIMIT` | `5` | Successful provider requests per IP per UTC day. A writing review uses one. A detailed report can use several. |
| `GLOBAL_DAILY_BUDGET_USD` | `25` | Daily ceiling; kill switch flips at 95% |
| `MAX_USER_CONTENT_CHARS` | `200000` | Hosted user-content cap; BYOK uses provider limits |
| `ALLOWED_MODELS` | (see toml) | Comma-separated model id allowlist |

## Local dev

```sh
wrangler pages dev .
# Static site + Functions both served at http://localhost:8788
```

Local development requires a `.dev.vars` file (gitignored) for the secrets above. Use placeholder API keys with $0 cap on each provider for local testing.

## Production deploy

The explicit site publishing script bundles the page and its Functions. A source-branch update does not run that script.

The frontend's `HOSTED_WORKER_BASE_URL` in [`../providers.js`](../providers.js) should point at the same-origin path:

```js
const HOSTED_WORKER_BASE_URL = "/slopcheck/api/hosted";
```

This is the current frontend value. The `tools.synthesiswriting.org` router
strips `/slopcheck` before forwarding to the Pages project, whose Function route
is `/api/hosted/analyze`.

## Verifying the safety layers in production

After first deploy, smoke-test each layer:

1. **L7 — Turnstile.** Send a request without `X-Turnstile-Token`. Expect 403.
2. **L6 — Model allowlist.** Send a request with `model: "claude-fable-5-2"`. Expect 400 with `allowed` list in the response.
3. **L5 — Input size.** Send a request whose user-content section exceeds `MAX_USER_CONTENT_CHARS` (200,000 by default). Expect 413.
4. **L3 — Per-IP limit.** From one IP, send 6 valid requests. The 6th should return 429.
5. **L4 — Kill switch.** Set `GLOBAL_DAILY_BUDGET_USD` to a tiny value like `0.05`, send a few requests, confirm the kill switch flips. Reset to the real value.
6. **L1 — Provider caps.** Verify the monthly caps are set on each provider dashboard before any real traffic.

Keep a local record of the test runs.
