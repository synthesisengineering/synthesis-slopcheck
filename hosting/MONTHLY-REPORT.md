# Monthly editorial coverage on a private installation

A publication can use this offline report to answer three questions about a closed month. How many staff originals received a Synthesis Story Review quality review? How many received a separate drafting assessment that yielded a usable result? Which drafting or feedback actions did participating tools actually record? Each original counts once, against the version first published.

Run the report from a source checkout with Node 22 or later. The command reads two local JSON files and writes the report to standard output. It needs no server, database or provider key. The public editor collects none of these records.

## Try a fictional month

```sh
node hosting/monthly-report.mjs --census hosting/examples/report-census.json --activity hosting/examples/report-activity.json
```

The example site published five posts in November. Four were staff originals. Two received a quality review of the published revision, giving 50% coverage. A repeat review adds nothing to that count. A review of a different revision and a review of a syndicated story also fall outside that count.

Two of the four eligible revisions received the optional drafting assessment. One yielded a usable reading. The other fell outside the reference population. The remaining two were unscreened. In this example, both the share screened (2 of 4) and the share of screened revisions with a usable reading (1 of 2) happen to be 50%. They answer different questions.

The example tools recorded three drafting actions and two feedback actions. At the story level, the records show drafting alone for one original, feedback alone for one, both for one and neither for one. A reporter can get editing advice on a draft they wrote themselves. Work outside the participating tools remains unknown. The reference and observations in the example are invented.

## Prepare the two exports

The [CMS census](examples/report-census.json) lists published stories, including stories Synthesis Story Review never saw. The [activity export](examples/report-activity.json) lists completed actions. A quota counts review attempts and can include retries or failures. It cannot supply the publication inventory.

Set the same four fields in both exports. `site` identifies the publication and `integration` identifies its publishing-system integration. Use opaque lower-case UUIDv4 values for both. `month` takes the form `YYYY-MM`. `timeZone` is `UTC` or a named IANA zone such as `America/New_York`. The month changes at local midnight at the start of the next month. A complete export requires a closed month.

- **Census.** Set `schema` to `slopcheck.census/1`. In `stories`, record the stable `story` ID, its first-published `revision` ID, the UTC instant `publishedAt` and the CMS classification `origin`. Use `staff-original`, `other` or `unknown`. Use a null revision when the first-published version is inaccessible. The operator defines staff-original eligibility from the publishing record. Mark wire copy, imports and republications according to that policy. Identical rows count once. Conflicting first-publication information for one story stops the report.
- **Activity.** Set `schema` to `slopcheck.activity/1`. Every row in `events` has a `kind`, `story`, `revision` and UTC timestamp `at`. Use the same IDs as the census. Use timestamps such as `2025-11-25T09:00:00Z`, with optional three-digit milliseconds. Include activity on the exact first-published version up to the month’s end. An edit completed on that version before publication can count even if the work took place in the preceding month. A later revision has a different ID.
- **Completeness.** Set `completeness` on each export. A `complete` CMS census covers all potential staff originals in the site-month. A `complete` activity export covers participating tools through month end. Use `partial` for an incomplete extract. If the CMS census is missing entirely, omit `--census`. A partial census, unresolved origin or inaccessible staff first version leaves the total eligible unknown. The report still gives the number of eligible revisions it could confirm. A partial activity export preserves observed matches and leaves the unscreened count unknown. In JSON, `null` means unknown or undefined. A percentage with a zero denominator is undefined.

### Three totals, each with its own evidence

| Total | Evidence the operator supplies |
| --- | --- |
| All published posts | In the census, set `published` to an object with an exact `count` and `source` of `cms` or `public-listing`. The source must cover the complete month for this site and integration. Set the field to `null` if the total is unknown. |
| Eligible staff originals | A complete CMS census establishes staff origin and identifies the first-published version. The report counts distinct eligible story IDs. Zero requires evidence that the complete pool contains no eligible story. |
| Scored originals | Matching completed quality-review receipts and a complete census and activity export establish the count. Keep `verifiedScored` at `null` unless an independent closed-month audit establishes the exact number of distinct staff-original first versions scored at that site and integration. Keep the underlying audit in the installation. Conflicting totals stop the report. |

For example, a publication’s complete listing shows 18 posts. Its staff-origin register, first versions and scoring receipts are unavailable. Supply a partial census with `published: {"source":"public-listing","count":18}`, an empty `stories` array and a partial activity export with `verifiedScored: null`. The report shows **18 published, eligible unknown, scored unknown**. The coverage percentage stays unavailable. If a separate audit establishes that two eligible originals were scored, the report can show **2 scored** while the eligible total stays unknown. Use a verified zero for an independently established empty count.

### What counts as an action?

| Event kind | Record it when | How it counts |
| --- | --- | --- |
| `quality-review` | The editorial reading completed on the specified revision. Omit submitted, failed and canceled attempts. | One reviewed revision, regardless of retries. |
| `drafting-record` | A participating writing tool has evidence that it generated draft wording for the recorded revision. | Each distinct `eventId` contributes one documented drafting action. |
| `feedback-record` | A participating tool has evidence that it provided comments or editing advice on that revision. | Each distinct `eventId` contributes one documented feedback action. A quality-review row alone contributes only to editorial coverage. |
| `drafting-estimate` | The separate optional assessment returned a status on that revision. | The latest in-scope outcome counts once. An unassessable final outcome supersedes an earlier usable reading. Conflicting results at the same time require correction at the source. |

Give every drafting and feedback action an opaque UUIDv4 `eventId`. Export an existing event with the same ID every time. Reusing one ID for different actions stops the report. Individual action counts and distinct story counts are shown separately.

### What makes an assessment usable?

Put one `assessor` in the activity export, or use `null` when the installation has no reference. A configured assessor declares its method (`draft-origin/1`), reference version (`reference`), evaluated population (`population`), `language` (`en`), `genre` and `validation` status. Use separate opaque UUIDv4 values for the reference version and population. Record their exact definitions and validation evidence in the operator’s private register. Choose the closest genre from `news-report`, `feature`, `service`, `opinion`, `mixed-genres` or `other-defined`. Changes to the reference receive a new ID. The [reference preparation guide](../evaluation/drafting-estimate.md) explains the independent checks.

Each assessment row carries the same method, reference and population. Mixed versions or populations stop the report. With a null assessor, use `reference: null`, `population: null` and status `unavailable`. An `estimated` result needs `validation: "approved"` and the 95% `interval` from that reading, expressed as two integer percentage points from 0 to 100. An operator marks an unapproved research reference `research`. Its readings cannot count as usable estimates. Other final statuses are `unavailable`, `unsupported`, `insufficient-text` and `indeterminate`. They count as checked and unassessable. Export their status alone, without an interval.

The report names the version and evaluation population and shows the widest reference interval among usable results. The interval describes model-drafted examples in a matched reference group. It cannot measure what share of the publication’s writing involved a tool. An optional assessment makes no change to the writing-quality scores.

## Protect the records and read the output

Use a private lookup to assign each story, revision and event a random, stable UUIDv4 before exporting. Store the lookup separately. Supply only the fields the examples show. Titles, names, addresses, URLs, passages and provider responses have no field. The parser rejects unexpected fields and identifies the row without returning its contents.

Add `--json` to obtain machine-readable counts. The output includes the opaque scope and reference IDs. It omits story, revision and event IDs. `percentOfEligible` and `percentOfEligibleChecked` use the whole eligible census. `percentOfCheckedUsable` describes the screened revisions in the supplied, fully extracted activity on the known eligible rows. Percentages are rounded to one decimal.

Keep the input files in operator-controlled storage and apply the publication’s retention and access rules. A count of one can disclose activity to a reader who already knows the story. The operator decides which audience can see a report and whether counts need pooling or suppression. Producing this report does not enable private review history, collect browser events or publish the results.
