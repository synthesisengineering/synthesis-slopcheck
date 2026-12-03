# Review a selection or a published article in Chrome or Edge

On a publisher’s page, select the words you want and choose **Review this selection in SlopCheck** in the context menu. The editor opens with that selection ready to read. For the whole story, choose **Preview this article in SlopCheck**, then **Preview article** in the editor. Check the extracted article through its ending before choosing **Review my draft**.

The toolbar also accepts pasted text. The extension transfers a selection directly into the editor tab. It keeps the passage out of the address bar and does not save it in extension storage. Preview retrieves the publisher’s public page. Choosing a review sends the text visible in the editor to the model named there.

## Local install (developer mode) for testing

1. Open `chrome://extensions` (or `edge://extensions`) in your browser.
2. Toggle on **Developer mode** (top right).
3. Click **Load unpacked** and pick this directory (`synthesis-slopcheck/extensions/chrome`).
4. The Slopcheck icon should appear in the toolbar.

## Publishing to the Chrome Web Store

1. Replace the placeholder icons in `icons/` with real ones (16×16, 48×48, 128×128 PNG).
2. Zip the contents of this directory (NOT the directory itself).
3. Sign in at https://chrome.google.com/webstore/devconsole/ (Rajiv's developer account; one-time $5 developer fee).
4. Create a new item. Upload the zip.
5. Listing copy (recommended):
   - **Name:** Slopcheck
   - **Short description:** Open source slop detection. Right-click any selection to analyze with the synthesis engineering skill family.
   - **Detailed description:** see the project README at https://github.com/synthesisengineering/synthesis-slopcheck.
   - **Category:** Productivity (or Writing if available).
   - **Visibility:** Public.
6. Submit for review. Initial review usually takes 1-3 business days.

## Publishing to Microsoft Edge Add-ons

Same source bundle. Submit at https://partner.microsoft.com/dashboard/microsoftedge/. Rajiv's Microsoft Partner account; no fee for individual developers.

## Versioning

The `version` field in `manifest.json` follows the project's main version. Bump on every Web Store publish.
