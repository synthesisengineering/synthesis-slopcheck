# Review a selection or a published article in Chrome or Edge

Select words on a publisher’s page and choose **Review this selection in Synthesis Story Review** in the context menu. The editor opens with that passage ready to review. To bring in the whole article, choose **Preview this article in Synthesis Story Review**, then **Preview article** in the editor. Check the headline and last paragraph. You can repair an incomplete extract or paste the text yourself before choosing **Review my draft**.

The toolbar also accepts pasted text. The extension transfers a selection into the editor tab and keeps it out of the address bar and extension storage. Preview contacts the publisher for a public page. Choosing **Review my draft** sends the text and any reporting record to the named reviewer. [Editor and privacy note](https://storyreview.synthesiswork.org/#draft-privacy)

## Local install (developer mode) for testing

1. Download or clone the [source repository](https://github.com/synthesisengineering/synthesis-story-review). Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Turn on **Developer mode**, choose **Load unpacked** and select the checkout’s `extensions/chrome` folder. Open the browser’s extensions menu to locate or pin Synthesis Story Review.
3. On a public article, try a context-menu selection and compare its exact words with what appears in the editor. You decide when to send a review.

If you installed this extension under the name SlopCheck, update your checkout and choose **Reload** on its extension card. Chrome or Edge may ask you to allow access to the new editor at storyreview.synthesiswork.org. Then try a selection.

## Distribute a browser extension

The [manifest](manifest.json) defines the version, icons and permissions. Package the contents with the manifest at the archive root. Store publication is a separate decision for the operator. The stores describe their own submission requirements. [Chrome Web Store](https://developer.chrome.com/docs/webstore/publish) · [Microsoft Edge Add-ons](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)
