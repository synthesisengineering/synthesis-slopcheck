# Review a passage in Slack

Mention your installation’s bot with a passage in a channel or send the passage in a direct message. A mention produces a reply in the thread, visible to people who can read it. A direct message produces a reply in the DM. Look for one change to consider, one detail to keep and any reporting questions, each attached to words in the passage. The bot receives only the submitted text. For five ratings, a radar chart or a comparison against a separate source, use the [web editor](https://storyreview.synthesiswork.org/).

## Install the bot for a workspace

Keep the full Synthesis Story Review checkout on the host. The bot reads the [editorial rubric](../../editorial-rubric.json) locally and imports provider adapters from the repository’s `cli` directory. From the repository root, create an environment for the bot:

~~~sh
python3 -m venv .venv
.venv/bin/python -m pip install -r integrations/slack/requirements.txt
~~~

Create a Slack app for the workspace. Enable Socket Mode and issue an app token with `connections:write`. Give the bot `app_mentions:read`, `chat:write` and the direct-message permissions its conversations require. Subscribe it to `app_mention` and `message.im`. Install the app, invite it to the channel where it will be used, and store `SLACK_APP_TOKEN`, `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` in your service’s secret store. [Slack’s Socket Mode setup](https://docs.slack.dev/apis/events-api/using-socket-mode/)

For direct model access, set `STORY_REVIEW_BYOK_PROVIDER` to `openai`, `anthropic` or `google`, and set `STORY_REVIEW_BYOK_KEY` to a key for that provider. Optionally select a `STORY_REVIEW_BYOK_MODEL` listed in the [catalog](../../model-api.mjs). For an organization that operates the [integrations proxy](../../functions/README.md), set `STORY_REVIEW_HOSTED_URL` and its matching `STORY_REVIEW_INTERNAL_KEY` on the bot instead.

Run `.venv/bin/python integrations/slack/slopcheck_slack_bot.py` under the host’s service manager. Test a mention with a fictional sentence and confirm where the reply appears. Pasting the text directly works even when Slack’s permissions prevent the bot from reading a thread’s parent message.

Slack handles the source message and reply according to workspace policy. The bot sends the passage to the configured reviewer. Use material approved for both destinations.
