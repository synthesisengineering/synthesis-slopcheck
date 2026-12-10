# Publisher article sources, version 1

A publisher can connect its own content system to a self-hosted Synthesis Story Review editor. A reporter pastes the ordinary story link, chooses **Preview article** and checks the date, edition and ending. The reporter can edit the text before choosing **Review my draft**. Preview makes zero scoring requests. If the publisher supplied only a portion of the story, the reviewer assesses that portion.

## Register an adapter

An adapter is a service that translates a publisher’s record into Synthesis Story Review’s article format. Its operator chooses a fixed HTTPS endpoint, an exact adapter version, the publication hosts and optional story paths. Configure them in a JSON file outside the source checkout. Set `STORY_REVIEW_ARTICLE_SOURCES` to its path. Give each editor replica the same independent `STORY_REVIEW_ARTICLE_SOURCE_RECEIPT_SECRET`, 32 random bytes encoded as base64url without padding. Keep the signing key and service credentials in the installation’s secret manager. [Example configuration](examples/rajiv-com/installation.example.json) · [Configuration schema](schema/installation.v1.json)

Each rule matches an exact host and a path prefix ending at a segment boundary. For example, `/stories` covers `/stories/42`. Register publisher aliases explicitly. The host rejects overlapping rules at startup. The public importer handles links outside the registered rules and applies the same routing decision when it encounters a redirect. An owned rule remains reserved when its adapter is disabled or unavailable. Pasted drafts go directly to the editor.

With `identity: "required"`, Synthesis Story Review authenticates the reader through its Google sign-in or Google Identity-Aware Proxy integration. It sends only the verified identity provider and the opaque subject. The publisher checks the reader’s entitlement on every request. With `identity: "none"`, the adapter receives `principal: null`. Use that setting for material anyone may read. [Configure employee sign-in](../hosting/README.md#an-installation-already-using-google-identity-aware-proxy)

## Resolve a story

The host posts to the exact HTTPS endpoint in the manifest with `Content-Type: application/json` and a bearer credential for the adapter. The supplied adapter listens at `/v1/articles/resolve`. An operator can mount that operation under a different path. A preview request looks like this.

~~~json
{
  "version": 1,
  "adapterVersion": "1.0.0",
  "purpose": "preview",
  "url": "https://news.example.org/stories/evening-ferry",
  "principal": {"authority": "iap", "subject": "example-editor"}
}
~~~

In `bearer-env` mode the operator names an environment variable holding a dedicated credential of at least 32 characters. In `google-id-token` mode the editor gets an identity token for the configured adapter audience from the Google metadata service. Restrict invocation to the editor’s service identity and configure the receiving service to validate the audience. The publisher adapter controls its own upstream credentials. Browser cookies, pasted reporting, personal model keys and review history stay out of this operation. [Google Cloud service-to-service authentication](https://docs.cloud.google.com/run/docs/authenticating/service-to-service) · [Request schema](schema/request.v1.json)

A successful response uses HTTP 200 and JSON. Return the editorial blocks in publication order. Headings, quotes, list items and captions have explicit types. Use the publication’s record to identify the edition and preserve the genuine ending. This fictional response permits one installed model to review a complete story.

~~~json
{
  "version": 1,
  "adapterVersion": "1.0.0",
  "status": "ok",
  "article": {
    "canonicalUrl": "https://news.example.org/stories/evening-ferry",
    "publication": "Example Gazette",
    "title": "The evening ferry",
    "edition": "Evening",
    "revision": "3",
    "completeness": "complete",
    "blocks": [
      {"kind": "paragraph", "text": "The board minutes put the last ferry at six."},
      {"kind": "caption", "text": "The ticket clerk closes the gate after the last passenger boards."}
    ],
    "links": [{"url": "https://example.org/minutes", "label": "board minutes"}]
  },
  "rights": {"reviewers": [{"provider": "ollama", "model": "desk-reader"}]}
}
~~~

Include the public canonical URL. If the incoming link uses a different address, list it under `article.alternateUrls` only after the publisher establishes that it identifies this edition. The host treats ordinary campaign parameters as incidental. It preserves edition-specific parameters. A shared title or similar text cannot establish a match.

If words in the story link to a source, the adapter can include them in `article.links` in reading order. Each entry names the destination in `url` and its visible words in `label`. Keep those words in the original block. The editor resolves relative addresses against the canonical story URL and shows HTTP or HTTPS links whose words appear in the supplied edition. Return the same links when rechecking that edition. If the story has no links, omit the field.

In the example, the reporter sees **board minutes** under **Links in your draft**. Choosing **Add as reporting** retrieves the linked record so the reporter can read its words before review. Previewing the story alone sends no request for the minutes. If the linked record is itself a managed publisher edition, its access rules still apply.

Include the publisher’s stable story ID, revision, edition, byline and publication or update timestamp when available. Use `completeness: "partial"` for a known omission and `"unknown"` when the ending cannot be confirmed. Describe missing material in `missing`. Use `coverage` for published media, tables or other components that the reader encounters. The full [response schema](schema/result.v1.json) specifies the block types and field limits.

For an embedded social post, use the component kind `post`. Put the wording printed in the article in `text` and its printed credit or label in `label`. Either field can be empty. An author handle or a post address alone supplies no wording. The reporter can check the post’s current contents at the publisher.

## Recheck permission before scoring

The preview includes a signed receipt that expires in one hour. The editor sends it in `X-SlopCheck-Article-Source` on the review request. The host repeats the lookup with `purpose: "review"` and a `reviewer` object naming the actual provider and model. The adapter rechecks the reader, the current edition and the publisher’s permitted uses. It receives the original URL and identity again. The reporter’s edits go only to the permitted reviewer.

List allowed provider and model pairs in `rights.reviewers`. The installed editor recognizes `openai`, `anthropic`, `google` for Gemini, and `ollama` for a local model. An empty array permits preview only. A model value of `"*"` permits any model from the named provider. A rights notice gives the reporter a short explanation. Permission can change between preview and review. Synthesis Story Review checks it before reserving a review or calling the model. A corrected edition requires another preview. The editor lets the reporter compare the current text with their own changes. Private review history issues no save receipt for this flow.

## Handle a closed or interrupted lookup

Return an article only on success. For example, an authorized adapter that finds a withdrawn story returns HTTP 200 with the following body.

~~~json
{"version":1,"adapterVersion":"1.0.0","status":"withdrawn"}
~~~

| Adapter outcome | What the reporter can do |
| --- | --- |
| `denied`, `withdrawn`, `not_found` | Ask the installation operator about access. The host ends the lookup and gives the same public explanation for these three outcomes to protect restricted publication information. |
| `unavailable`, timeout or a failed service credential | Retry when the publication connection recovers. The reporter can still use the editor for another draft. |
| Model absent from `rights.reviewers` | Inspect the preview and ask the operator about the permitted reviewers. The draft stays in the tab. |
| Changed edition or expired receipt | Refresh the preview and check it against the draft before submitting. |

Return HTTP 401 or 403 when the calling service itself lacks authorization. The host allows four simultaneous requests per adapter per editor process, gives each request eight seconds, bounds response bodies to one MiB and rejects redirects. It retains no persistent cache of publisher articles. Operators collecting diagnostics can log the pinned version, elapsed time, outcome and a request ID. Omit story text, identifying URLs, user identities and credentials.

## Release and roll back an adapter

Run the [fixture suite and authoring guide](README.md) against each prospective version. Use a complete edition, an incomplete one and a denial. Test a correction and withdrawal after preview, including whether a model request actually occurs. Build and deploy the reviewed adapter artifact by immutable digest or equivalent release identifier. Set the manifest version to the version that service returns and restart the editor replicas with the updated configuration. The host rejects a version mismatch. Restore the previous service artifact and manifest together to roll back, or set `enabled: false` on its routes to take the adapter out of service. The open-source editor and a publisher’s private adapter have separate release cycles.
