=== Synthesis Story Review ===
Tags: block editor, editing, journalism, fact checking
Requires at least: 7.0
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 0.1.0
License: MIT
License URI: https://opensource.org/license/mit

Get a second editorial read inside the block editor. Check a claim against your reporting, try a revision and keep the passages that work.

== Description ==

A writer can ask for a reading of an entire story or a selected passage. Five writing ratings lead back to the words behind them. A separate fact check compares the story with reporting excerpts the writer supplies. You decide which edits belong in the post. You can adapt a suggestion in your own words, keep a passage, copy one finding with a comment or undo an individual change. Saving and publishing use the usual WordPress controls.

After activation, open Tools → Story Review. Read the fictional library feature, inspect the gate log and try a revision on the practice copy. This example runs in the browser from files installed with the plugin. It requires no model account.

== Installation ==

1. Upload the release ZIP under Plugins → Add Plugin and activate it.
2. Try the included library feature under Tools → Story Review.
3. For live reviews, an administrator opens Settings → Story Review and selects a registered WordPress AI connector and model, or the publisher’s private Story Review service. Choose the eligible roles and site allowance.
4. Edit a post in the block editor. Open Story Review from the toolbar or the editor's Options menu. Add any reporting excerpts and choose Run review. The panel names the destination before you send the post.

WordPress core supplies the AI Client. A compatible provider connector and its credentials or local model must already be available to the site. A personal chat subscription or another plugin’s allowance does not supply credits to this plugin. For a private installation, set SYNTHESIS_STORY_REVIEW_SERVICE_TOKEN in the host environment or configuration. Use a private HTTPS service that retains idempotency receipts for at least 24 hours. The service's operator manages provider billing and retention.

== External services and privacy ==

The bundled example makes no external request. A live review starts only when the writer chooses Run review. The site sends the visible story or excerpt, its named reporting passages, editorial question, audience information and any available component descriptions to the model connection the administrator selected. Site-model usage is charged under that connection’s terms. A local model can run on the publisher's own hardware. For the optional private service, the plugin first checks its reviewer configuration and then sends the same material over HTTPS with the installation credential.

The plugin stores the operation status and a keyed fingerprint for 24 hours to prevent duplicate calls and administer site limits. The WordPress plugin puts no draft or review text into its operation table. The tab holds review notes. Applying a passage edit changes ordinary WordPress draft content, which WordPress can autosave. The provider, publisher service and host may keep their own records. Read the site's policy before submitting unpublished reporting. The public Story Review site's sponsored allowance is separate.

The administrator selects the provider. For provider terms and data handling, consult the selected service, for example [OpenAI terms](https://openai.com/policies/services-agreement/) and [privacy](https://openai.com/policies/privacy-policy/), [Anthropic terms](https://www.anthropic.com/legal/commercial-terms) and [privacy](https://www.anthropic.com/legal/privacy), or [Google API terms](https://ai.google.dev/gemini-api/terms) and [privacy](https://policies.google.com/privacy). A publisher operating its own service supplies the retention notice displayed to its writers.

== Frequently Asked Questions ==

= Can I review an already published post? =
Yes. Open it in the block editor and request a reading. Opening and running a review do not publish changes. You can keep the published wording or choose a revision in the editor.

= Will this decide whether a person or a model wrote my story? =
Story Review assesses what a reader gets from the writing and which claims the supplied reporting supports. The library example shows the difference between evidence for a count and evidence for a conclusion.

= What happens to locked or shared blocks? =
You can read the finding and copy it. Automatic editing requires a current, editable block and an exact match to the reviewed text. If applying a change would lose inline formatting or overwrite a newer version, the panel asks you to edit that passage yourself.

== Source ==
The plugin shares its editorial rubric, source checks and review interface with the [open-source project](https://github.com/synthesisengineering/synthesis-story-review). The source and reproducible build are under integrations/wordpress.
