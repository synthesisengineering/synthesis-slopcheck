# Review a message in Discord

Use `/synthesis-story-review` and enter your passage in the **text** field, or open a message’s **Apps** menu and choose **Review this message**. The reply quotes what to change, what to keep and which claims still need reporting. Other people with access to that conversation can read it. The original `/slopcheck` command reviews the passage and points to the new name. For five ratings, a full-article radar chart or a comparison with a separate reporting record, use the [Synthesis Story Review editor](https://storyreview.synthesiswork.org/).

## Install the bot on a server

Deploy the full repository. The bot reads the [editorial rubric](../../editorial-rubric.json) locally and uses the Python provider adapters in the checkout’s `cli` directory. From the root:

~~~sh
python3 -m venv .venv
.venv/bin/python -m pip install -r integrations/discord/requirements.txt
~~~

Create an application in the [Discord developer portal](https://discord.com/developers/applications). Configure a bot with Message Content Intent, and authorize it for the intended server using the `bot` and `applications.commands` scopes and permission to read and send messages where it will be used. Store the bot token as `DISCORD_BOT_TOKEN`. Discord documents both the slash-command text option and message context commands in its [application command guide](https://docs.discord.com/developers/interactions/application-commands).

Set `STORY_REVIEW_BYOK_PROVIDER` to `openai`, `anthropic` or `google`. Set `STORY_REVIEW_BYOK_KEY` to that provider’s credential in the service’s secret store. An optional `STORY_REVIEW_BYOK_MODEL` selects a model from the [catalog](../../model-api.mjs). An organization running its own [integrations proxy](../../functions/README.md) can configure `STORY_REVIEW_HOSTED_URL` and its matching `STORY_REVIEW_INTERNAL_KEY` instead.

Start `.venv/bin/python integrations/discord/slopcheck_discord_bot.py` under a service manager. The bot registers its commands on connection. Test it in a designated channel with a fictional passage. Discord retains messages according to its policies, and the configured reviewer receives the submitted text.
