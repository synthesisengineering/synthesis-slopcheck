# Save a private editorial review

A signed-in reporter can save a reviewed draft and return to the passage behind a rating. A private installation can use one of two modes. The default connects to the publication’s content management system (CMS) and lets a reporter share one finding with an eligible colleague. A standalone installation lets a writer save a draft before it has a newsroom link. Only the writer’s signed-in account can open that draft or its findings. The public editor has no saved-review service.

## Saving a standalone draft

Paste the draft and review it without attaching a reporting source. After the review appears, choose **Save a private review**. The editor shows how many days your installation keeps the draft. Saving is a separate choice, and the reading makes no additional model call. Open **Saved reviews** to return to all five ratings, the passages and the fact-check questions. As the owner, you can download the draft and review as JSON or delete the stored copy. Forwarding a link gives another account no access.

If you attach a reporting note, the editor can still compare the story with that note. You can read the result and copy a finding from the tab. That review is ineligible for a standalone save. Removing the attachment after reviewing it does not change which material the model read.

## Saving a story from a publishing system

An ordinary sponsored review returns its reading to the writer’s tab. On a configured private installation, the response also contains a receipt valid for 30 minutes. The editor keeps the receipt in memory. When the writer chooses **Save a private review**, the form shows how long this installation keeps a copy and what it will save. The server validates the article, original reporting and model response in memory. It stores the article and editorial notes. The default excludes the reporting attachment and the quotations cited from it. Saving or reopening a reading makes no additional model call.

A reporter who wants to keep evidence beside a finding can choose **Choose quoted excerpts** and select the exact quotations on screen. Each selection identifies the named record and paragraph. Choosing one passage leaves the other records and excerpts out of the saved copy and its JSON export. A separate installation setting can make **Save the full reporting attachment** available. That choice saves all the supplied records for that review. The reporter must select it for each save. Their own draft and the editorial notes can still repeat or describe what a source said. A colleague receives only the finding the reporter shares.

On save, the writer supplies a link to the story in the publication’s editing system. A publishing system can instead supply its source, parent, story and revision identifiers. The private permission service checks that the account can attach this reading to that exact revision. Synthesis Story Review checks the draft, assignment, reporting record, original model response and reviewer settings against the signed receipt. It reopens the original reading against the submitted text and verifies the passage offsets before storing a copy. A changed draft or reporting record needs its own review. The saved copy is immutable. The writer can delete it.

The owner can return to all five ratings and the fact check. To share one dimension, the writer chooses a colleague by work email and previews the exact passage, rating, reason and suggested next step. The permission service resolves that address to the colleague’s stable, signed-in identity. A recipient must have access to the underlying story whenever they open the finding. A colleague receives the chosen finding only. Check the quoted passage and its explanation for sensitive details before sharing. Revocation closes subsequent reads through the link. A recipient may already have copied the words they could read.

## Configure an installation

1. Configure [Google sign-in or Identity-Aware Proxy](README.md#optional-google-sign-in). Serve the editor through HTTPS. Set `STORY_REVIEW_HOST_ACCESS=private`. The Node editor’s `google` or `iap` mode verifies the individual account for each history request.
2. Provision a dedicated PostgreSQL database and role for editorial history. Apply [the saved-review schema](schema/saved-reviews.sql) with a migration account. The CMS tables are `saved_reviews`, `saved_review_grants` and `saved_review_receipts`. Standalone mode uses `standalone_saved_reviews` and `standalone_saved_review_receipts`. Give each service role read and write access only to its mode’s tables. Set access controls, encryption and backup expiry. Keep editorial history separate from metrics, machine request receipts and audit logs.
3. Provide the settings below on every replica. Pass secrets through the host’s secret manager. Set the mode and retention period for this installation. For CMS mode, connect the publication’s story permission adapter.
4. Check `/healthz`, then use a fictional story and two eligible accounts. For a standalone installation, save a draft with the first account, open its link with the second and verify the second account cannot read it. A review with attached reporting should stay readable in the editor without a save button. For a CMS installation, grant the second account one finding and revoke it. Also withdraw its story permission while a grant exists. Both withdrawals should close the finding.

| Setting | Operator decision |
| --- | --- |
| `STORY_REVIEW_HISTORY_ENABLED` | Set to `true` to start the private service. Leave history variables unset to keep it off. |
| `STORY_REVIEW_HISTORY_MODE` | `cms` (default) uses current CMS permissions and permits named sharing. `standalone` permits only owner-only saves of reviews made without attached reporting. The operator selects the mode for the whole installation. |
| `STORY_REVIEW_HISTORY_ORIGIN` | Public-facing HTTPS origin used by the private editor. Mutations require this browser origin. Google mode can inherit `STORY_REVIEW_AUTH_ORIGIN`. |
| `STORY_REVIEW_HISTORY_SCOPE` | Unique, stable identifier for this installation’s records and receipts. Set a different scope for audiences whose histories must stay separate. |
| `STORY_REVIEW_HISTORY_DATABASE_URL` | PostgreSQL connection string for this installation’s history database. |
| `STORY_REVIEW_HISTORY_RETENTION_DAYS` | Whole days until the saved content and its grants expire, from 1 to 36,500. Choose the period under the publication’s retention policy. |
| `STORY_REVIEW_HISTORY_ALLOW_FULL_SOURCE` | In CMS mode, defaults to `false`. Set to `true` only if a reporter may choose to retain the entire reporting attachment. The selection initially excludes the attachment on every save. Standalone reviews with an attachment cannot be saved under either setting. |
| `STORY_REVIEW_HISTORY_RECEIPT_SECRET` | An independent 32-byte cryptographically random secret, encoded as base64url without padding. All replicas use the same secret. Rotating it invalidates unsubmitted receipts and pagination cursors. |
| `STORY_REVIEW_HISTORY_POLICY_URL` | CMS mode’s fixed HTTPS endpoint for current story permissions. Synthesis Story Review sends the writer’s CMS link to this adapter only. Standalone mode makes no story-adapter request. |
| `STORY_REVIEW_HISTORY_POLICY_TOKEN` | CMS mode’s dedicated high-entropy service credential for the story adapter, at least 32 characters. The browser never receives it. |

Use separate installation addresses and database roles if both workflows are available. The browser cannot select the mode. Even with the same database, scope and signing key, the modes use separate tables and receipt audiences. Switching modes leaves the earlier records in their original tables and preserves their expiry dates. It grants no new access. Reapply the current schema before enabling standalone mode on a database first installed with CMS tables only.

Private saved reviews, machine-request receipts and provider usage have separate purposes and retention settings. A machine client using an idempotency key may persist a result even when browser history is off. [Machine request storage](MACHINE-REVIEW.md#resume-safely-and-control-retention)

## Connect a publishing system

The adapter implements a single authenticated HTTPS POST. Verify the installation’s bearer credential and bind it to its permitted installation and identity authority. Synthesis Story Review takes the opaque subject from its verified Google or IAP sign-in. Incoming browser headers, email arguments and URL parameters cannot choose that subject. The request contains the operation, reference and SHA-256 digest of the exact UTF-8 draft. Article text, reporting notes, provider credentials and user cookies stay out of the permission request.

For example, a reporter grants a colleague access to a Clarity finding. Synthesis Story Review sends this JSON to the configured adapter with `Authorization: Bearer <service credential>`.

```json
{
  "version": 1,
  "installation": "sample-editor",
  "authority": "google",
  "subject": "account-73",
  "action": "share_finding",
  "story": {"source":"cms","parent":"river-desk","id":"feature-14","version":"7"},
  "draftHash": "<SHA-256 of the exact draft as lowercase hexadecimal>",
  "axis": "clarity",
  "recipientEmail": "editor@example.org"
}
```

The adapter checks the writer’s authority, the current story permissions of both people, the parent and revision, and any restrictions on sharing editorial findings. An explicit allowance returns HTTP 200 with `Content-Type: application/json`.

```json
{
  "allowed": true,
  "story": {"source":"cms","parent":"river-desk","id":"feature-14","version":"7"},
  "draftHash": "<the confirmed draft digest>",
  "recipientSubject": "account-39"
}
```

On `attach`, the incoming `story` can also be `{"url":"https://news.example.org/edit/feature-14"}`. Resolve that link using the publication’s own catalog, confirm the exact reviewed text matches the declared story revision, check the verified writer and return its canonical four identifiers and digest. Derive the hash from the text in the CMS. An adapter that simply echoes back the caller’s digest could attach unrelated text to a story. If the CMS includes fields that the editor strips, supply the same editorial body representation to both, or decline to attach.

A CMS opening the editor for a known story can pass its opaque reference as the four query parameters `storySource`, `storyParent`, `storyId` and `storyVersion`. URL-encode each value. Use identifiers that can appear in a browser’s history. Keep article text, access tokens and credentials out of the URL. The private permission check on save still resolves and confirms the reference.

On subsequent requests, verify the complete registered tuple and confirm the same digest. Require the story’s **current** permissions, including parent access, and check that the requested revision can still be read under that parent. A later published revision can coexist with an accessible earlier revision if the newsroom’s policy allows it. An unavailable, removed or moved revision cannot release a saved reading through its old link. A recipient’s address can be reassigned. Return the stable subject that actually owns the address when authorizing a grant.

| Action | What the adapter is deciding |
| --- | --- |
| `attach` | The signed-in reporter can attach this reviewed text to this exact CMS revision. |
| `read_review` | The owner may reopen the full reading or see one review’s preview in their saved list. The server checks each listed record. |
| `read_finding` | This person may see the requested dimension of this revision. Synthesis Story Review also verifies ownership or a current grant for that dimension. |
| `share_finding` | The owner can share that dimension with this colleague. Return the recipient’s verified, opaque subject in `recipientSubject`. |
| `revoke_finding`, `delete_review` | The owner can withdraw a grant or erase the saved record. |
| `export` | The owner may export this reading and its input. The operator can restrict export separately from on-screen reading. |

A denial can use HTTP 403, HTTP 404, or HTTP 200 with `{"allowed":false}`. Each allowed decision must confirm the canonical tuple and draft digest. A bare HTTP 204, malformed response, redirect, timeout or unavailable policy grants no access. The adapter and its logs should retain only the minimum metadata the publication has authorized. Keep the service credential out of logs.

## Private editor HTTP contract

Paths below are relative to the installation’s editor. The server accepts same-origin browser mutations under its verified sign-in. Responses use `Cache-Control: no-store`. Mismatches, missing grants and deleted or expired records disclose no saved content.

In standalone mode, `GET api/review` adds `mode:"standalone"` to `history`. Only a draft originally reviewed without an attachment receives a `saveReceipt`. Submit `{receipt,input,text}` to create a save. Story references and mode overrides are rejected. The signed-in owner can list, read, export and delete their records. The same person can read one axis directly. Grant endpoints are unavailable. A record and its list response include `mode:"standalone"`, and its CMS story reference is null.

| Request | Result |
| --- | --- |
| `GET api/review` | A configured private host advertises `history: {enabled:true,retentionDays:N,allowFullSource:false}`. |
| `POST api/review` | A completed sponsored reading returns its original `text`, `reviewer` and short-lived `saveReceipt`. Use the request and response already in the tab. |
| `POST api/saved-reviews` | Send `{receipt,input,text,story,sourceRetention}`. Use `{"mode":"none"}` (the default), `{"mode":"excerpts","excerpts":[{"name":"Ferry log","paragraph":2,"quote":"…"}]}`, or `{"mode":"full"}` when the host permits it. Use each quotation exactly as supplied by the review. The record name is required when several records were attached. A first save returns 201 and `{id,savedAt,expiresAt}`. An identical retry returns 200 and the same ID. Reusing a receipt with a different storage choice returns 409. |
| `GET api/saved-reviews?cursor=…` | The owner’s current page of `items`, each with its ID, dates, canonical story reference and a short preview, plus an opaque `nextCursor` or null. Omit the cursor for the first page. |
| `GET api/saved-reviews/:id` | Owner’s saved article, validated reading with retained citations, story, grants and dates. The result records the chosen retention mode under `review.factCheck.sourceRetention`. Omitted citations carry `sourceQuoteOmitted:true`. |
| `GET api/saved-reviews/:id?axis=clarity` | The owner or named recipient gets one dimension’s exact finding and its dates. The private editor link is `saved-view.html?review=:id&axis=clarity`. |
| `POST api/saved-reviews/:id/grants` | Send `{email,axis}` to grant a named account one dimension. Success returns `{id,email,axis}`. Repeating the grant returns its existing ID. |
| `DELETE api/saved-reviews/:id/grants/:grantId` | The owner revokes the grant. Success returns 204. |
| `GET api/saved-reviews/:id/export` | Owner’s permission-checked JSON export, including the article, editorial notes and reporting the writer selected. Treat the downloaded copy as private. |
| `DELETE api/saved-reviews/:id` | Erases the saved review and all its grants. Success returns 204. An old receipt cannot recreate it. |

The five axis identifiers are `reader-value`, `contribution`, `specificity`, `clarity` and `engagement`. Offsets in a saved finding use the same UTF-16 indexing as the draft in the browser. A stable link alone cannot admit another reader.

## Expiry and deletion

Expired records stop answering immediately. A running service deletes expired records from its mode’s live tables on startup and every minute. It also removes spent save identifiers when the 30-minute receipt expires. When a mode is inactive or the service scales to zero, schedule database cleanup under the publication’s retention policy. Delete rows whose `expires_at <= CURRENT_TIMESTAMP` from each provisioned mode’s review and receipt tables. CMS grant rows follow the review by foreign-key cascade. Scope the job to its authorized installation if the database serves multiple installations.

Choose database backup expiry, restore procedures and export handling separately. A stored backup or personal download follows its own retention policy. A revoked grant, changed permission or disappeared review closes live access on the next request.
