# Optional evidence about how a draft was made

A reporter can follow **How was this draft made?** from the editor, paste an exact version and record a first-person account. This works on a stock installation. Opening the writing review or submitting an article starts no authorship check. The evidence page opens empty and collects only what the reporter enters there. An ordinary review with a named model still sends its usual draft and reporting to that reviewer.

The evidence page keeps independent findings in browser memory. Changing the words clears their findings. Choosing another original file clears its findings. A declaration can say the reporter wrote a draft while a receipt records a later translation. Both accounts stay visible. Synthesis Story Review does not combine them into a verdict or a quality score.

## Choose which methods to offer

| Method | What it can establish | What the operator supplies |
| --- | --- | --- |
| Writer’s declaration | What the person at the keyboard says about this text. It is a self-report with no independent identity attestation. | Nothing. The words and declaration stay in the tab. |
| Statistical comparison | The share of model-drafted examples in a matching band of a named reference population, with held-out counts and a sampling interval. Mixed drafting, unfamiliar populations and short samples can receive no estimate. | A validated reference approved for this installation’s language, population and genre. The stock build has none. See [building and testing the reference](../evaluation/drafting-estimate.md). |
| Issuer watermark | Mistral’s response about its own text mark on the submitted wording. Eligible drafting, translation or editing can leave a mark. A negative leaves authorship open. | Private access approved for this use, a server credential, specific handling terms, a dedicated quota and an explicit choice to send the words. [Mistral API and model coverage](https://docs.mistral.ai/inference/watermarking) · [Mistral terms](https://legal.mistral.ai/terms/commercial-terms-of-service/) |
| Embedded file credentials | Which signer and actions an original image contains, when the embedded signature and asset validate under the installation’s local trust anchors. A photograph’s credential covers the image. | A pinned offline verifier and operator-maintained public trust anchors for eligible PNG and JPEG files. [Content Credentials Python binding](https://github.com/contentauth/c2pa-python) |
| Signed workflow event | One trusted writing system recorded drafting, editing, translation or review of that exact revision or selected passage. | The authorized signer’s public verification key and audience. The writing system issues the signed record. |

The stock public site offers the writer’s declaration. A Pages installation can also offer a browser-local estimate when its owner explicitly supplies an approved reference at build time. Its external-verifier policy stays empty. OpenAI’s text-provenance detector and Anthropic’s detector program have their own access requirements. This version includes no integration with those programs or a Google production text verifier. An operator’s API key for **writing reviews** grants no detector rights. [OpenAI’s text provenance announcement](https://openai.com/index/eu-text-provenance/) · [Anthropic’s preview access](https://support.claude.com/en/articles/16266773-how-claude-marks-ai-generated-content) · [Google DeepMind SynthID](https://deepmind.google/models/synthid/)

## Private installation policy, version 1

Enable [Google or Identity-Aware Proxy sign-in](README.md#optional-google-sign-in) on the self-hosted Node service. Mount a read-only JSON file and set `STORY_REVIEW_PROVENANCE_CONFIG` to its absolute path. This example enables only Mistral. Supply your HTTPS origin, actual verified Google/IAP subject identifiers, purpose, handling and retention terms, agreement expiry and a distinct counter scope. The terms link is shown to the journalist before each transfer. Review your proxy body logging, your operator agreement and your retention settings when writing the disclosure. The application keeps request bytes in memory and stores only an aggregate reservation in the quota database.

~~~json
{
  "schema": "slopcheck.provenance-policy/1",
  "revision": "desk-policy-1",
  "origin": "https://editor.example.org",
  "allowedSubjects": ["replace-with-verified-opaque-subject"],
  "mistral": {
    "purpose": "Check published wording cleared for this publication’s evaluation.",
    "handling": "Only the selected text goes to Mistral. Our agreed processing and retention terms are linked below.",
    "terms": "https://editor.example.org/verification-terms",
    "expires": "2027-01-31T00:00:00Z",
    "allowUnpublished": false,
    "counterScope": "desk-verifier",
    "dailyLimit": 20
  }
}
~~~

The application reads policy for the signed-in subject at page load and again before each check. A missing method, expired grant, unapproved subject or unavailable verifier disables that method. Removing a grant or changing its handling terms invalidates the previous transfer consent. Choose an expiry that reflects the operator’s actual permission. Set `allowUnpublished` to true only if the operator has authority and a disclosed agreement for that input. The reporter has to select the permission and explicitly submit the text or original file.

- **Mistral** — Set the secret `STORY_REVIEW_MISTRAL_DETECTOR_KEY` and `STORY_REVIEW_PROVENANCE_DATABASE_URL`. Apply the existing [quota schema](quota.sql) in PostgreSQL. The counter’s scope must differ from the article review scope. The allowance counts admitted verifier attempts per UTC day, including failed upstream attempts. A short input with fewer than 100 whitespace-separated words receives a local inconclusive result without an issuer call. Longer text can still lack a detectable mark. The only issuer destination is an HTTPS POST to `https://api.mistral.ai/v1/watermarking/detect`, with a server-held bearer credential and a JSON body containing only `text`. Redirects are disabled. Obtain any required rights before making a real call. [Documented endpoint and response](https://docs.mistral.ai/inference/watermarking)
- **Original file** — Add a `file` object with the same five policy fields as Mistral up through `allowUnpublished`. Set `STORY_REVIEW_C2PA_PYTHON` to a private interpreter with [c2pa-python 0.39.1](https://pypi.org/project/c2pa-python/0.39.1/) and its bundled c2pa-rs 0.92.4, and `STORY_REVIEW_C2PA_ANCHORS` to a readable PEM file containing the certificate authorities the operator accepts for manifest signing. Both paths must be absolute. On a compatible private Python platform install `python -m pip install --only-binary=:all: c2pa-python==0.39.1` into an isolated environment. The stock Node container supplies the helper script. Use a private image with a compatible interpreter and wheel to enable it. The helper checks versions and trust configuration before advertising availability. It accepts original PNG or JPEG data up to 4 MiB and allows two concurrent checks per process. It disables remote manifests, network verification and online revocation. Update trust anchors as the trust policy changes. A trusted local chain alone cannot establish current online revocation status.
- **Workflow receipt** — Add a `workflow` object with the five shared policy fields and a `signers` array. Each signer has `kid`, `issuer`, `label`, `audience` equal to the installation’s exact HTTPS origin, and `jwk` containing only the public P-256 coordinates `kty`, `crv`, `x`, `y`. Publish no private signing keys. Use the receipt format below. The browser checks permission and the current installation keys, then verifies the receipt locally. The server never receives the receipt or its text.
- **Statistical comparison** — On the Node service or when assembling an operator’s Pages installation, set `STORY_REVIEW_INVOLVEMENT_PROFILE` to the explicitly approved aggregate reference. It defaults to off. The Pages builder publishes the checked reference statistics and rejects invalid references or raw sample sets. The reader confirms that the current draft fits the reference. A structural validation pass alone cannot establish population coverage or editorial fairness.

## Evidence and transfer contract

`GET /provenance-policy.json` returns `{"schema":"slopcheck.provenance-policy/1","available":{}}` when there are no methods for this reader. An available method contains the five public policy fields and a `consent` digest binding those terms to the current config revision. Workflow additionally lists the public verification keys. The ordinary article review endpoint never receives any of these fields.

`POST /api/provenance/mistral` accepts exact UTF-8 `text/plain` up to 48,000 UTF-16 code units. `POST /api/provenance/file` accepts raw `image/jpeg` or `image/png` bytes. Both require the same signed-in session, the configured HTTPS `Origin`, and these headers:

| Header | Value |
| --- | --- |
| `X-SlopCheck-Consent` | The current method’s consent digest obtained for the signed-in subject |
| `X-SlopCheck-Visibility` | `published` or the explicitly permitted `cleared_unpublished` |
| `X-SlopCheck-Subject` | A random version-4 UUID for this browser input, generated anew after an edit |
| `X-SlopCheck-Scope` | `whole_draft`, `selected_passage` or `original_file` as appropriate |

The response uses `slopcheck.provenance-evidence/1`. Every record has `method`, `version`, `kind`, `issuer`, `reportedBy`, `subject` (id, scope, length), `scope` (method coverage), `handling`, `at` (UTC ISO timestamp), `outcome` and `reason`. Method-specific `details` can include the exact issuer verdict, a signed action or reference-population counts. Only a matching statistical comparison supplies a number. An optional issuer explanation may be shown as reported. It is never interpreted as a probability.

| Outcome | Interpretation |
| --- | --- |
| `declared` | The writer supplied this account. |
| `estimated` | A validated reference produced a value, interval, calibration counts and held-out counts for comparable samples. |
| `recorded` | The file verifier or the trusted workflow signer supplied a verified, scoped record. |
| `signal_detected` | The issuer reports its supported mark in this input. |
| `no_supported_signal` | A completed supported check found no mark or no embedded credential. |
| `not_checked` | The issuer returned an empty verdict or the credential requires an online lookup that this installation does not perform. |
| `inconclusive` | For example, the sample is too short, the signer is untrusted, or a receipt covers different words. |
| `unsupported` | The input type, scope, language or reference population falls outside this method. |
| `unavailable` | The configured permission, reference, verifier or allowance is unavailable. |
| `error` | The attempted check failed or returned an unrecognized result. |

Mistral’s published contract uses strings `"true"` and `"false"` or JSON `null` for the text-watermark verdict. File metadata from the same API cannot substitute for its text verdict. Admission can return HTTP 401/403, a bad input 400/413/415 and a wrong method 405. Those responses carry no issuer verdict. The editor displays concurrent findings separately and discards a late response if the writer has changed the input.

### Signed workflow receipt

Use a compact ES256 JWS. The protected header is `{"alg":"ES256","typ":"slopcheck-workflow+jwt","kid":"desk-key-1"}`. The payload carries:

~~~json
{
  "schema": "slopcheck.workflow/1",
  "iss": "desk-workflow",
  "aud": "https://editor.example.org",
  "iat": 1893456000,
  "exp": 1893542400,
  "scope": "selected_passage",
  "revision": "desk.42",
  "action": "translated",
  "sha256": "replace-with-lowercase-hex-sha256-of-exact-utf8-text"
}
~~~

Choose current epoch times. Allowed actions are `drafted`, `edited`, `translated` and `reviewed`. Compute SHA-256 from the precise, unnormalized UTF-8 text, including case, spaces and line endings. The browser validates the signature, issuer, audience, times, action, scope and digest before it displays the revision. The digest is used only to bind the supplied receipt to the current words. The application never publishes it as an article identifier.
