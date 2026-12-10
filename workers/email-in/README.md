# Review an email passage with Cloudflare Email Routing

An organization can assign an address on its own domain to this Worker. A writer puts a passage in the message body and sends it to that address. The Worker reads the plain-text body or converts the HTML body, requests a written analysis from the configured proxy and replies to the original sender. Put the words you want reviewed in the body. Attachments and subject-line commands are outside the reader’s input.

The reply quotes one passage to consider changing and one detail worth keeping when the text supports each choice. It explains what each does for a reader. Under **What still needs checking**, it quotes claims that raise reporting questions. If a draft promises twice as many riders, for example, the reply can ask which counts support that comparison. A question in the reply tells you what to check. To compare your draft with a separate reporting record or see all five ratings, use the [Synthesis Story Review web editor](https://storyreview.synthesiswork.org/).

## Install and verify before enabling mail

1. Set up Email Routing on the domain that will receive submissions. Prepare an [integrations proxy](../../functions/README.md) that your organization is authorized to use.
2. Work from a full source checkout. The Worker bundles the same [editorial rubric](../../editorial-rubric.json) and [passage format](../../integrations/passage-format.json) as the other passage clients. From this directory run `npm ci` and `npm test`. The tests exercise MIME parsing, the reply format and a local proxy fixture. Receiving mail from an external mailbox requires a separate delivery test after deployment.
3. In the Worker’s installation configuration, bind your KV namespace as `STORY_REVIEW_KV`. Set a secret `SENDER_HASH_SALT` and a secret `INTERNAL_PROXY_KEY`. The latter must match the credential on your own Pages proxy. Set `STORY_REVIEW_HOSTED_URL` to that service’s HTTPS integrations endpoint. Keep the organization’s settings and secret values out of the public checkout.
4. Deploy to the intended Cloudflare Worker, then route an address on your domain to it. Send a short, fictional paragraph from a test mailbox. Verify that the sender receives a readable reply in the same thread. Record the operator and policies before giving the address to writers. [Cloudflare Email Workers](https://developers.cloudflare.com/email-routing/email-workers/)

## What happens to the text and the count

The configured model provider receives the passage through the proxy. Email services carry the original and the reply. The Worker uses KV for a salted sender counter that expires after 25 hours. It admits up to ten messages per sender per UTC day and accepts a body of up to 200,000 characters. An admitted message can consume a slot even when its provider call fails. The proxy has its own usage controls.

Check the email service’s and the model provider’s retention policies before sending unpublished material. The local [tests](test/email-handler.test.js) show what the Worker sends and stores inside its own code.
