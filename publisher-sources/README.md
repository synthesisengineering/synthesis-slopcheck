# Give Synthesis Story Review the edition a reporter opened

A reporter pastes a story link into the editor. A publisher source adapter lets an installation read that edition from the publisher’s content system with the reader’s existing access. The reporter can inspect the headline, ending and any missing material before requesting a review. Installing Synthesis Story Review by itself registers no publisher sources. [Publisher source contract](CONTRACT.md)

## Try it with a fictional newsroom

Run these commands from the repository root using Node 22 or newer. The examples use the HTML parser and JSON Schema validator already pinned in the two lockfiles.

~~~sh
npm ci --prefix hosting --ignore-scripts --no-audit --no-fund
npm ci --prefix article-input --ignore-scripts --no-audit --no-fund
node publisher-sources/conformance.mjs
node --test publisher-sources/tests/examples.test.mjs
~~~

The conformance command starts a publisher and an adapter on your own computer. It creates separate temporary credentials for them. Nine checks cover two editions with the same headline, a partial edition, reader access, permission for a particular reviewer, a withdrawal, a missing edition and a temporary outage. It prints the case, matching host and path, pinned source, result and any explanation the reporter needs. The morning story ends with rain washing the chalk off the board. The evening story ends with the keeper latching the south gate. Substituting either for the other fails the check. No model runs during this exercise. [Fictional published records](fixtures/published-records.json) · [Expected results](fixtures/starter-cases.json)

To develop against the fictional publisher in a separate process, set a local test credential in `PUBLISHER_SOURCE_TOKEN` and run `node publisher-sources/starter/fixture-source.mjs`. It listens at `http://127.0.0.1:8789` on your computer. Give your starter adapter that origin and source credential, plus its own distinct caller credential. The included cases use the fictional signed-in subject `demo-editor`.

## Check a real published essay

Run this command to read “Building Shared Platforms for Distinctive Media Brands” directly from Rajiv.com. It starts the sample adapter locally, makes one request to the publisher and prints a receipt containing the publication date, credit, revision and block counts. The check compares the opening and ending with fingerprints of the verified edition. If the author revises either, compare the new wording with the site before updating its fingerprint. [Published essay](https://rajiv.com/blog/2026/11/07/building-shared-platforms-for-distinctive-media-brands/) · [Live check](examples/rajiv-com/check-published.mjs)

~~~sh
node publisher-sources/examples/rajiv-com/check-published.mjs
~~~

On this site the article body and the author’s personal profile occupy separate HTML elements. The sample reads the article body, takes the byline from publication metadata and stops at the last editorial paragraph. It retains a mention of the author when it appears inside the story. A separate test gives an editorial heading the same name as the profile to check that useful writing survives. [Essay adapter](examples/rajiv-com/adapter.mjs) · [Fictional article and profile](fixtures/essay-with-profile.html)

The sample permits preview. To authorize review in an installation, the publisher’s operator can set `ESSAY_REVIEWERS` to a JSON array of permitted provider and model pairs, such as `[{"provider":"ollama","model":"your-installed-model"}]`. Permission to read an article and permission to send it to a particular model are separate decisions.

## Build an adapter for your publication

1. **Identify the edition.** Start with a public story URL and the corresponding record in your publishing system. Write down the stable story or edition ID, canonical address, byline and final paragraph. Include an edition with the same headline and different copy in your tests. Configure exact host names and the narrowest story path your publication uses.
2. **Ask the source about access.** The authenticated Synthesis Story Review server sends the URL, purpose and, if required, the signed-in reader’s verified authority and subject. For a review it names the actual provider and model. Use a publisher credential stored exclusively in the adapter to ask your content system whether that reader may see the current edition. The first-party service in the starter expects a subject and answers on every request. [Starter adapter](starter/adapter.mjs) · [Fictional first-party service](starter/fixture-source.mjs)
3. **Return the editorial copy in reading order.** Map paragraphs, headings, quotations, numbered or bulleted items and captions to typed blocks. Preserve qualifications and the ending. Distinguish a caption from text visible only in an image. Include the publisher revision and edition label when available. Mark a known excerpt `partial` and say which material is missing. Use `unknown` when you cannot establish completeness and explain what the reporter should check.
4. **Handle a refusal or change at its source.** Return only the version, pinned adapter version and status for `denied`, `withdrawn`, `not_found` or `unavailable`. A source outage must never substitute a different edition. Give an unauthenticated service caller HTTP 401 or 403. Read the source again before scoring so a withdrawal, correction or change in model permission takes effect. [Request schema](schema/request.v1.json) · [Result schema](schema/result.v1.json)
5. **Check a real reading path.** Copy the fictional cases into a private test file. Replace their host and pin with yours, write the expected ordered blocks and ending, and include a denied edition. Then exercise preview and review in a test installation with an eligible account. Check that a denied or withdrawn edition results in zero scoring calls. Keep restricted reporting, credentials and real reader identifiers in your own environment.

Point the test runner at your adapter’s fixed operation URL. Provide the caller credential through the environment or a secret manager as `STORY_REVIEW_SOURCE_CALLER_TOKEN`. The command prints the name of any mismatched case and exits unsuccessfully.

~~~sh
node publisher-sources/conformance.mjs --endpoint https://adapter.example.org/v1/articles/resolve --cases /path/to/your-cases.json
~~~

## Connect your installation

Choose an operator-controlled HTTPS endpoint for the adapter and install the matching version of its code. The sample installation file shows the essay’s host and path rule, version pin, server credential reference and identity setting. Replace its reserved example endpoint with yours. Set `STORY_REVIEW_ARTICLE_SOURCES` to the installation file’s absolute path. Synthesis Story Review also needs an independent 32-byte base64url `STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET` shared by its editor replicas. It uses that secret to connect a reporter’s preview with the later review. [Example installation file](examples/rajiv-com/installation.example.json) · [Installation schema](schema/installation.v1.json) · [Hosting guide](../hosting/README.md)

Run the essay service with `node publisher-sources/examples/rajiv-com/adapter.mjs`. Run an adapter based on the newsroom starter with `node publisher-sources/starter/adapter.mjs`. Both read `STORY_REVIEW_SOURCE_CALLER_TOKEN` and listen on loopback port 8788 by default. Set `PORT` and `ADAPTER_BIND_HOST` for your host behind HTTPS. The starter additionally requires a fixed `PUBLISHER_SOURCE_ORIGIN` and a distinct `PUBLISHER_SOURCE_TOKEN` for its source. For a publisher that restricts access to employees or subscribers, use `"identity":"required"` and implement that publisher’s entitlement check. Keep the same provider and model policy at preview and review. [MIT license](../LICENSE)
