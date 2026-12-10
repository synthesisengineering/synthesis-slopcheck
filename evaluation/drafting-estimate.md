# Estimating possible model drafting on an installation

A writer can open **Optional AI-drafting estimate** from the web editor or the FAQ. The article stays in the browser. The ordinary review never opens this check. Its endpoint for configuration serves aggregate reference data. It receives no manuscript and consumes no sponsored review. Synthesis Story Review does not query a watermark detector.

The estimate asks how often comparable texts in a **specified reference population** were drafted by a model. An installation needs examples with documented drafting origins and a mix of human and model writing that represents its intended comparison. Half model and half human in a demonstration does not establish a newsroom’s actual rate. A review log shows that a review took place. An author disclosing a copyedit, an editor accepting a suggested sentence, or a person using a translation tool describes a different activity.

## Prepare a reference

Use material you have permission to evaluate. Create three disjoint sets. The fit set establishes a fixed text signal. The calibration set counts how often each drafting class appears in each of five signal bands. The test set checks whether those frequencies hold on different texts. Keep the same writer, assignment, source story, related versions and near-duplicates in one set. Test the model families, dates, languages, desk conventions and editing processes in scope. Keep a further untouched audit set for the final decision on use. Include documented mixed writing there to measure the limits of this binary comparison.

The metadata JSON has five text fields. Use `id` (a new ID whenever the reference changes), `description` (models, dates and intended population), `language`, `genre` and `source` (the reference’s provenance). These fields will be visible to visitors. Each line of the training input is JSON with `split` (`fit`, `calibration` or `test`), `group` (an opaque grouping ID), `origin` (`human` or `model`) and `text`. Group texts before assigning splits. The builder rejects repeat texts and source groups spanning multiple splits. It cannot infer who wrote an anonymous story.

~~~sh
node evaluation/build-involvement-reference.mjs metadata.json labeled.jsonl reference.json
~~~

Each split needs at least 100 eligible examples of each drafting origin. This minimum lets the program run. A deployment still needs evidence on the population where people will use it. Check coverage, human false positives, missed model drafts, false confidence and uncertainty for each relevant group. Check again when writers, models or editing processes change. If the results fail on a relevant group, narrow the approved population or leave the estimate unavailable.

By default, the editor serves no reference or numerical origin estimate. Once the installation owner has approved the reference and the intended audience, set `STORY_REVIEW_INVOLVEMENT_PROFILE` to the reference file in the Node service or the environment assembling that installation’s Pages package. The packager validates the file and exports only the aggregate counts, coefficients and five descriptive fields. Raw sample files and invalid references fail the build. The reader confirms that their text fits the evaluated population. Mixed drafting has its own unsupported outcome. The [voluntary evidence guide](../hosting/PROVENANCE.md) explains the separate requirements for declarations, signed records and issuer findings.

## Reading the result

The standalone JavaScript function `estimateInvolvement(draft, reference, scope)` in [the implementation](../involvement.mjs) returns a versioned `draft-origin/1` result. Scope supplies the reference language, genre, an explicit `matchesReference` decision and an optional `mixed` flag. A score can appear only for `estimated`. Other statuses are `unavailable`, `unsupported`, `insufficient-text` and `indeterminate`.

The method uses 40-word windows from the start, middle and end. It measures word lengths, vocabulary variety, punctuation, numerals and a small set of English conjunctions. This implementation is for English. It accepts 120 words or more, up to 48,000 characters. A band needs at least 40 examples in both calibration and test. Frequency estimates must agree within ten percentage points and their Wilson intervals must overlap. The method abstains when the intervals span even odds, the calibration interval is too wide, or the overall reference mix has shifted. The displayed score is the rounded observed model-drafted share on a 1–100 scale, with the reference counts, independent check and a 95% interval. The minimum displayed score is 1. Even a score of 100 describes only that reference group. The sampling interval cannot account for a new model or publication. A score cannot distinguish a human writer from one whose draft was reviewed or spell-checked.
