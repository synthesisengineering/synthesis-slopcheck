# Self-hosted review service

An installing organization can use one reviewer for its editor, a publishing system and a model evaluation. Every machine result contains the five passage-backed readings and a separate set of factual claims. The calling application sends an installation credential. The operator supplies the reviewing model and pays for any provider calls.

Send the complete draft for a whole-article review. For a passage taken from a larger piece, set the optional boolean `excerpt` to `true`. The reviewer will assess the submitted passage without assuming what the rest of the article says. The same field is available through the MCP tool and batch input.

If the article importer returns `coverage`, pass that object alongside the draft. It records the page’s identifiable components, their nearby words, and the captions, labels or rows available to the reviewer. The result carries that list and attaches `componentScope` to a finding that relies on a component. Supply any independent results sheet or transcript under `source`. The importer reads a single page. Playback, voting and linked tools require inspection on the publisher’s site.

## Start a private service

Use Node 22.13 or newer, or the supplied container. In a source checkout, run `npm ci --prefix hosting` and `npm ci --prefix article-input` from the repository root. A build from the supplied Dockerfile includes both dependency sets. Enable machine access by setting `STORY_REVIEW_API_TOKEN` to a randomly generated secret of at least 32 characters. Inject this secret into the server and authorized applications using your secret manager. Keep it distinct from the model provider’s key. A private cloud deployment still needs the [authenticated ingress and provider configuration](README.md#private-organization-site). Protect the browser endpoint at ingress too.

For a single local process, choose a persistent directory owned by the service user and set `STORY_REVIEW_API_STATE_DIR` to that path. For an installation with multiple replicas, use the existing PostgreSQL usage configuration and apply [the request receipt table](schema/request-state.sql) to that database. Use the same database and scope across replicas. A configured local directory takes precedence. SQLite belongs on a local persistent volume serving one instance. Restart the service and check `GET /healthz` after configuring storage.

For a local model, set `STORY_REVIEW_LOCAL_MODEL` to an installed Ollama model ID and run `node hosting/server.mjs`. This mode binds to loopback. The default Ollama address is `http://127.0.0.1:11434`. A local test can specify the model server using `STORY_REVIEW_OLLAMA_URL`. This is an operator setting. Incoming reviews cannot select a server address, model, API key or rubric.

| Operator setting | Meaning |
| --- | --- |
| `STORY_REVIEW_API_TOKEN` | Enables the self-hosted machine routes. The public sponsored Pages Function serves the interactive editor. |
| `STORY_REVIEW_API_STATE_DIR` | Persistent local receipt database for a single instance. A multi-replica service can use its configured PostgreSQL database instead. |
| `STORY_REVIEW_API_MAX_CONCURRENT` | Number of machine calls admitted together per instance. Default 4. |
| `STORY_REVIEW_API_TIMEOUT_MS` | Time allowed per reviewing provider call. Default 85,000 ms. |
| `STORY_REVIEW_REVIEW_REVISION` | Optional operator-recorded identifier for a fixed model snapshot or local model digest. Include it in an evaluation when the installed provider offers one. |
| `STORY_REVIEW_DAILY_LIMIT` | Optional shared UTC-day allowance when PostgreSQL usage accounting is configured. The website and machine calls on this installation use its own counter. |

Supply a separate internal service and provider account if evaluation and newsroom traffic need different budgets. The public Synthesis Story Review site supplies interactive reviews. Teams use their own installation for bulk processing.

## Submit a single article

An optional `question` of up to 600 characters asks for advice about a specific editorial decision. The same review returns `writerAnswer` alongside the five ratings and fact check. A source-based answer includes a quotation from a named record. An answer with `kind: "unavailable"` explains why the question is still open.

Give the draft an ID your application can look up. Keep the names of writing models and reviewers outside the assignment text when comparing anonymous drafts. A `source` is an independent record the editor can check. The optional `assignment` tells the reviewer who will read the piece and where they may start. For example, a transit newsletter for passengers and a methods digest for statisticians can explain the same survey differently. A reader sees only the draft. Include in it anything a reader needs from the assignment or a private source. For an FAQ, give each question its own line and follow it with its answer. Synthesis Story Review groups separately opened answers and keeps the original paragraph numbers for every quotation. Continuous articles retain their normal reading order.

```json
{
  "draftId": "library-A",
  "draft": "The branch logged 24 entries on Thursday evening.",
  "genre": "Report",
  "assignment": "Tell local readers what the library learned about evening use.",
  "source": {
    "name": "Gate log",
    "text": "Thursday, 5 to 8 p.m. The gate recorded 24 entries, including repeat entries."
  }
}
```

Save the request as `article.json`. With the service running locally and the token available through the environment, these calls inspect the reviewer and submit one article. A fresh submission can incur a provider charge.

```sh
curl --fail-with-body -H "Authorization: Bearer ${STORY_REVIEW_API_TOKEN}" \
  http://127.0.0.1:8080/v1/reviews/meta

curl --fail-with-body -H "Authorization: Bearer ${STORY_REVIEW_API_TOKEN}" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: library-comparison-A-1' \
  --data-binary @article.json http://127.0.0.1:8080/v1/reviews
```

The [OpenAPI document](schema/openapi.json), [request schema](schema/review-input.json), [result schema](schema/review-result.json), [metadata schema](schema/review-meta.json) and [error schema](schema/review-error.json) also live under `/v1/schema/` on an enabled installation. They use the same bearer authentication. The total limit is 48,000 UTF-16 code units across the draft, assignment, page material and all reporting names and texts.

Supply a single `source` or a `sources` array of up to 32 records, each with a distinct `name` and its original `text`. Each record starts at paragraph 1. To locate a factual citation, find the input record whose name equals `evidence.name`, then use its paragraph or slice its text with `evidence.start` and `evidence.end`. An evidence quote without a matching named record leaves the claim open. All records travel in one review request.

## Read the result

- `profile` contains reader value, contribution, specificity, clarity and engagement in rubric order. Each entry includes the rating word, its ordinal position from 1 to 5, the exact passage and its reason. `recommendation` supplies the same label and action the editor sees. Its kind distinguishes an edit, a detail to keep, missing evidence or an editorial question. The provider’s specific advice stays in `nextStep` when supplied. Unassessed dimensions carry their written label and a null position.
- `paragraph` numbers start at 1 and count nonempty lines of text. `start` and `end` count UTF-16 code units in the exact original string. The end is exclusive. For example, JavaScript’s `draft.slice(start, end)` recovers the quote. Other languages should convert those offsets or use the numbered paragraph and quote. Source evidence uses the same rule on the original source text.
- `factCheck.claims` keeps the claim, source excerpt, explanation and decision state together. A `source-match` with `sourceMatch: "pending"` asks the editor to confirm whether the record applies. Its `proposal` can say what the reviewing model inferred. An editor’s choice is a separate decision. `factCheck.status` is `complete`, `partial` or `no-source`. Completion describes the check that ran. Individual claims can still need reporting. `incomplete` records missing or unusable fact output even if no source was supplied. The five valid writing ratings remain usable when a fact check is partial.
- `findings` holds additional editorial passage notes and revision prompts. A finding with `category: "reader-context"` identifies a reference the intended reader cannot place. Its `quote`, `reason` and `nextStep` locate the gap and suggest a small edit. The same words may have a separate, source-supported entry in `factCheck.claims`. `structure` can tie two different paragraphs together. The five dimensions remain separately inspectable.
- `draftHash` is SHA-256 of the exact UTF-8 draft. `inputHash` also binds genre, assignment, the optional editorial question and independent reporting. `rubricVersion`, `rubricHash`, `engineVersion` and `reviewer` identify the rules and reviewing configuration. Current readings also return `editorialRubric.version` and `editorialRubric.sha256`, the version and SHA-256 of the shared editorial criteria. The separate `rubricHash` identifies the complete reviewer instructions, including how to format the response. The `fingerprint` binds the reviewer, its settings, and those criteria together. Saved readings keep the identifiers that were recorded at the time. It describes the provider model ID and declared settings, including any operator-supplied snapshot identity. Record the generator and its settings independently. Sampling and provider updates can produce different readings of the same text.

The [bundled editorial criteria](../editorial-rubric.json) come from the content-quality skill in the synthesis-skills repository. This edition uses version 1.0.0 from source commit `269845d84770d92586dfab54eaf1d131f41f606a`, at `skills/synthesis-content-quality/assets/editorial-rubric-v1.json`. To adopt a later release, compare the criteria, copy its exact bytes to the bundled file, run `python3 scripts/sync_editorial_rubric.py`, and test the editing decisions against their original sources. Installed reviewers read their bundled edition even if the upstream skill subsequently changes.

For a multi-draft run, read `GET /v1/reviews/meta` once. Send its `fingerprint` as `X-SlopCheck-Review-Fingerprint` on each POST. A changed reviewing configuration returns HTTP 412 before a provider call.

## Resume safely and control retention

An `Idempotency-Key` represents exactly one intended review of a particular draft ID, input and reviewing configuration. Reusing it returns the original completed response. The service atomically claims the operation before contacting a provider. Simultaneous callers, replicas sharing PostgreSQL, and restarts of the persistent store all see the same claim. A deliberately fresh review uses a new key. Without a key each POST requests a fresh review.

The error object includes `code`, `message`, `retryable` and `attempt`. A quota refusal or a busy service reports `not-started`. An active operation returns HTTP 409 with `in_progress`; poll with the same key. A different input or reviewing setup under an existing key returns `idempotency_conflict`. An unusable returned model response reports `used`. A timeout, lost provider response or interrupted receipt can report `unknown`. Reconcile the original provider attempt before intentionally starting another. If an application loses its HTTP response, its first recovery action is a repeat with the original key.

Receipts include quoted draft and source passages and the completed review. Protect the receipt database, restrict readers and apply your organization's retention schedule. Keep receipts through the retry and benchmark-reproduction period. Purging a key ends its replay protection. The daily usage counter holds counts separately. Unkeyed requests produce no stored review receipt. The service writes neither article text nor credentials to its application log.

## Connect an MCP client

Use the standard stdio transport. In your agent client's MCP server settings, run `node` with the absolute path to `hosting/mcp.mjs` from the installed checkout. Set `STORY_REVIEW_API_URL` to the base URL of the private installation and pass `STORY_REVIEW_API_TOKEN` through the client's secret or environment binding. The adapter accepts HTTPS for remote services and HTTP on loopback. It uses the [official MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk).

First call **get_review_configuration**. It makes no provider call. Then use **review_article** with the same request fields as HTTP. The optional `idempotencyKey` and `expectedFingerprint` tool arguments correspond to the HTTP headers described above. An agent can inspect `structuredContent.profile`, `structuredContent.factCheck.claims` and the exact passage ranges directly. The service selected by the operator performs all review and validation.

### Story scores and edit suggestions

A new reading can include integer `points` from 0 to 100 on each of the five profile rows. A missing point score is `null`. The `editing` object (version `1.0`) contains `mean` and up to three `suggestions`. The mean is the sum of all five point scores divided by five. A missing score leaves the mean null. Earlier stored readings can omit these fields. Keep the quoted passage, reason and reader decision with each dimension.

A suggestion identifies a paragraph and its exact quotation and offsets. A replacement supplies alternative wording. A move includes the full source and destination paragraphs and places the former immediately before the latter. A reporting question or an invitation to keep a passage changes no text. Match an edit to its original draft before applying it. Source verification and the optional drafting estimate have separate results.
