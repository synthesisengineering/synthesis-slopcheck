# How the integrations proxy accounts for requests

Synthesis Story Review’s Slack bot, Discord bot, Google Docs sidebar and email Worker can submit a short written analysis to an operator’s Cloudflare Pages proxy. The public website’s five-rating article review uses a separate provider credential and a database reservation for each admitted review. [Article-review accounting](../hosting/README.md#public-sponsored-site)

## What an integration sends

The integration supplies a provider, model, system instructions and a user prompt to `POST /api/hosted/analyze`. It can include the original user content and an output-token request. The proxy checks the installation’s settings and calls the provider on the integration’s behalf. A successful response contains a `text` field. The [handler](../functions/api/hosted/analyze.js) is the source for the request and error formats.

## What the counters mean

The proxy records daily network usage and an estimated cost in Cloudflare KV. Network keys use a salted hash. A successful provider response increases the network counter and the cost estimate for its model. Counter entries expire after 25 hours. Reaching the configured estimate threshold stops later admissions for that UTC day. Each provider determines the actual charge, and concurrent requests can overlap. An operator reconciling a bill should use the provider’s usage records.

The article editor reserves capacity in D1 before it calls the model. Its daily count therefore has a different meaning from the proxy’s count of successful responses. The [Pages runbook](../functions/README.md) lists the routes, credentials and settings for each service.
