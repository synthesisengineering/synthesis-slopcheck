# Review an email passage with Cloudflare Email Routing

An organization can assign an address on its own domain to this Worker. A writer puts a passage in the message body and sends it to that address. The Worker reads the plain-text body or converts the HTML body, requests a written analysis from the configured proxy and replies to the original sender. Put the words you want reviewed in the body. Attachments and subject-line commands are outside the reader’s input.

The email review discusses writing patterns, substance and possible revisions. For five ratings, a radar chart and an assessment against a source, use the [SlopCheck web editor](https://tools.synthesiswriting.org/slopcheck/).

## Install and verify before enabling mail

1. Set up Email Routing on the domain that will receive submissions. Prepare an [integrations proxy](../../functions/README.md) that your organization is authorized to use.
2. From this directory run `npm ci` and `npm test`. The tests exercise MIME parsing, the reply format and a local proxy fixture. Receiving mail from an external mailbox requires a separate delivery test after deployment.
3. In the Worker’s installation configuration, bind your KV namespace as `SLOPCHECK_KV`. Set a secret `SENDER_HASH_SALT` and a secret `INTERNAL_PROXY_KEY`. The latter must match the credential on your own Pages proxy. Set `SLOPCHECK_HOSTED_URL` to that service’s HTTPS integrations endpoint. Keep the organization’s settings and secret values out of the public checkout.
4. Deploy to the intended Cloudflare Worker, then route an address on your domain to it. Send a short, fictional paragraph from a test mailbox. Verify that the sender receives a readable reply in the same thread. Record the operator and policies before giving the address to writers. [Cloudflare Email Workers](https://developers.cloudflare.com/email-routing/email-workers/)

## What happens to the text and the count

The configured model provider receives the passage through the proxy. Email services carry the original and the reply. The Worker uses KV for a salted sender counter that expires after 25 hours. It admits up to ten messages per sender per UTC day and accepts a body of up to 200,000 characters. An admitted message can consume a slot even when its provider call fails. The proxy has its own usage controls.

Check the email service’s and the model provider’s retention policies before sending unpublished material. The local [tests](test/email-handler.test.js) show what the Worker sends and stores inside its own code.
