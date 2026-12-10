# Review a passage in Google Docs

This Apps Script add-on reads the selected text in a Google document, or the document body when there is no selection. The sidebar quotes a passage to consider changing and a detail worth keeping. **What still needs checking** lists claims to follow up with your sources. The add-on only receives the submitted text. To attach a reporting record for comparison or see the five ratings and radar chart, use the [web editor](https://storyreview.synthesiswork.org/).

## Try the add-on with a test document

1. Create an Editor add-on project in Google Apps Script. Copy [the server code](Code.gs), [the passage reviewer](EditorialReview.gs), [the sidebar](sidebar.html) and [the manifest](appsscript.json) into the project, retaining their names. Open the manifest through project settings.
2. Follow Google’s steps for an [Editor add-on test deployment](https://developers.google.com/workspace/add-ons/how-tos/testing-editor-addons). Select a test Google document, authorize the requested access and open that document through the test.
3. In the add-on’s menu, choose **Open Synthesis Story Review sidebar**. Select a fictional paragraph in the document. In the sidebar, choose a provider, enter its API key and choose **Analyze this document**. The reply appears below the button.

Google Apps Script receives the selected text and, when supplied, the key you type in the sidebar. The script sends the text to the chosen provider using that key. The add-on does not write the submitted text, personal key or reply to an Apps Script property or to the document. The document itself remains in Google Docs. Your Google Workspace and provider data policies apply.

## Offer an organization-funded reviewer

An operator who runs the [Synthesis Story Review integrations proxy](../../functions/README.md) can set two **Script properties** in Apps Script project settings. Set `STORY_REVIEW_HOSTED_URL` to the installation’s HTTPS integrations endpoint and `STORY_REVIEW_INTERNAL_KEY` to its server credential. Restrict project edit access to trusted administrators. The sidebar then offers **Installation reviewer**. That option sends the passage through Apps Script to the installation’s proxy and model provider. A personal provider key is only needed for a direct-provider review. For a sponsored browser review available to the public, [open the editor](https://storyreview.synthesiswork.org/).

The manifest requests access to the current document, its user interface and outbound HTTP requests. Distribution to other accounts is a separate Google Workspace publication decision. [Google’s publication guide](https://developers.google.com/workspace/marketplace/how-to-publish)

The passage reviewer bundles the [editorial rubric](../../editorial-rubric.json), [reply format](../passage-format.json) and [renderer](../passage-review.cjs) so Apps Script can review a document without fetching instructions from another site. When updating those sources, regenerate the companion with `python3 integrations/google-docs/build_review.py` from the repository root. Use `--check` to verify it.
