# Story Review in the WordPress block editor

Open **Story Review** from the post toolbar or the editor’s Options menu. A reporter can read the current unsaved story, add named reporting excerpts and an editorial question, and apply or adapt individual suggestions in the open post. **Tools → Story Review** opens a fictional feature and its saved reading. Anyone with access to that example can try the editing decisions without a provider key.

## Installing the plugin

Build the ZIP from a repository checkout with Python 3 and Bun or Node 22.13+. The WordPress host needs the resulting ZIP and WordPress 7.0 or later. Upload the ZIP under **Plugins → Add Plugin**. Activation starts in practice mode.

~~~sh
python3 integrations/wordpress/package.py /tmp/synthesis-story-review.zip
~~~

For live reviews, configure the site’s chosen provider connector and select it under **Settings → Story Review**. Enter the exact model ID and choose the eligible roles and per-site limits. A writer must also be able to edit the individual post. See the [installed plugin readme](readme.txt) for the private HTTPS service option, billing and retention. Story Review never uses the sponsor allowance from the public editor.

## How a reading reaches the post

The release builder copies the standalone review renderer and its dependencies and generates the fixed instructions from the canonical article request. The PHP endpoint builds the request from typed post text, sources and optional editorial context. Live requests use the site's WordPress AI Client or the administrator's private service. The browser validates the response against the exact draft and named records before displaying findings.

The block adapter maps story offsets to Gutenberg client IDs. Text changes use WordPress rich-text operations so links and inline emphasis stay attached. If the block is shared, locked or different from the reviewed copy, the reporter can copy the finding and edit manually. An accepted change participates in ordinary WordPress autosave. Story Review does not call Save, Update or Publish.

## Checking a build

Run the packaging tests from the repository root. They require PHP on the command path or the `PHP_BINARY` environment variable pointing to a PHP executable. The tests compare the packaged adapter with the standalone reviewer for a full story, an excerpt, a question from the writer, an ordered guide, independent FAQ answers, question headings without an assigned reading order, linked records, page components, sports listings and Unicode text.

~~~sh
node --test integrations/wordpress/tests/package.test.mjs
node integrations/wordpress/tests/request-cases.mjs /tmp/story-review-requests.json
~~~

On a disposable WordPress site running this exact ZIP, run the PHP parity check using WP-CLI. The two arguments are paths visible to that site.

~~~sh
wp eval-file /path/to/integrations/wordpress/tests/check-requests.php /tmp/story-review-requests.json
~~~

The [directory preview](directory-assets/blueprints/blueprint.json) opens the saved story. It expects an accepted directory slug. The directory assets are maintained outside the install ZIP.
