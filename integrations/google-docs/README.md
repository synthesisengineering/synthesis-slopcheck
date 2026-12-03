# Review a passage in Google Docs

This Apps Script add-on reads the selected text in a Google document, or the document body when there is no selection. It returns a written analysis in a sidebar. For the SlopCheck radar chart and a separate fact check, use the [web editor](https://tools.synthesiswriting.org/slopcheck/).

## Try the add-on with a test document

1. Create an Editor add-on project in Google Apps Script. Copy [the server code](Code.gs), [the sidebar](sidebar.html) and [the manifest](appsscript.json) into the project, retaining their names. Open the manifest through project settings.
2. Follow Google’s steps for an [Editor add-on test deployment](https://developers.google.com/workspace/add-ons/how-tos/testing-editor-addons). Select a test Google document, authorize the requested access and open that document through the test.
3. In the add-on’s menu, choose **Open Slopcheck sidebar**. Select a fictional paragraph in the document. In the sidebar, choose a provider, enter its API key and choose **Analyze this document**. The reply appears below the button.

Google Apps Script receives the selected text and, when supplied, the key you type in the sidebar. The script sends the text to the chosen provider using that key. The add-on does not write the submitted text, personal key or reply to an Apps Script property or to the document. The document itself remains in Google Docs. Your Google Workspace and provider data policies apply.

## Offer an organization-funded reviewer

An operator who runs the [SlopCheck integrations proxy](../../functions/README.md) can set two **Script properties** in Apps Script project settings. Set `SLOPCHECK_HOSTED_URL` to the installation’s HTTPS integrations endpoint and `SLOPCHECK_INTERNAL_KEY` to its server credential. Restrict project edit access to trusted administrators. The sidebar then offers **Installation reviewer**. That option sends the passage through Apps Script to the installation’s proxy and model provider. A personal provider key is only needed for a direct-provider review. For a sponsored browser review available to the public, [open the editor](https://tools.synthesiswriting.org/slopcheck/).

The manifest requests access to the current document, its user interface and outbound HTTP requests. Distribution to other accounts is a separate Google Workspace publication decision. [Google’s publication guide](https://developers.google.com/workspace/marketplace/how-to-publish)
