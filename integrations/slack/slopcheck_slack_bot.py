#!/usr/bin/env python3
"""Synthesis Story Review Slack bot.

A self-hosted Slack bot. When mentioned in a channel or DM'd, it grabs the
message text (or a thread parent's text), reviews it via the hosted
tier (or BYOK if configured), and replies with the analysis.

The bot uses the hosted passage-review endpoint or an operator's provider key.
This bot does not duplicate any analysis logic — it sends the text to
https://storyreview.synthesiswork.org/api/hosted/analyze and posts the response
back.

Privacy: this bot does not store conversation history. Slack itself keeps the
messages in the workspace, same as any other Slack interaction.

Deployment options:
  1. Fly.io / Render / Railway / your own server. Python 3.10+.
  2. Cloudflare Workers (would require rewriting in JS; this scaffold is
     Python for simplicity and self-host friendliness).

Required environment variables:
  SLACK_BOT_TOKEN          — xoxb-... from your Slack app's OAuth & Permissions
  SLACK_SIGNING_SECRET     — from your Slack app's Basic Information
  STORY_REVIEW_HOSTED_URL     — optional; default https://storyreview.synthesiswork.org/api/hosted/analyze
  STORY_REVIEW_INTERNAL_KEY   — optional; shared secret to bypass Turnstile on the hosted tier
  STORY_REVIEW_BYOK_PROVIDER  — optional; if set, use BYOK instead of hosted tier
  STORY_REVIEW_BYOK_KEY       — required if STORY_REVIEW_BYOK_PROVIDER is set
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

# The deployed repository includes the same standard-library adapters as the CLI.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "cli"))
from story_review import PROVIDERS, PROVIDER_CALL
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from installation_settings import installation_setting
from passage_review import format_passage_review, review_system_prompt


try:
    from slack_bolt import App
    from slack_bolt.adapter.socket_mode import SocketModeHandler
except ImportError:
    sys.stderr.write(
        "slack_bolt is required. Install with: pip install slack-bolt\n"
    )
    sys.exit(2)


HOSTED_URL = installation_setting(
    os.environ, "HOSTED_URL", "https://storyreview.synthesiswork.org/api/hosted/analyze"
)
INTERNAL_KEY = installation_setting(os.environ, "INTERNAL_KEY", "")
BYOK_PROVIDER = installation_setting(os.environ, "BYOK_PROVIDER", "")
BYOK_KEY = installation_setting(os.environ, "BYOK_KEY", "")
DEFAULT_MODEL = "claude-haiku-5-5"
MAX_INPUT_CHARS = 200000


app = App(
    token=os.environ["SLACK_BOT_TOKEN"],
    signing_secret=os.environ["SLACK_SIGNING_SECRET"],
)


@app.event("app_mention")
def handle_mention(event, say, client):
    """Respond when @slopcheck is mentioned in a channel."""
    text = strip_mentions(event.get("text", ""))
    # If the mention has no content, try the thread parent.
    if not text.strip() and event.get("thread_ts"):
        text = fetch_thread_parent(client, event["channel"], event["thread_ts"])
    if not text.strip():
        say(
            text="Mention me with the passage you want reviewed, or mention me in a thread to review its first message.",
            thread_ts=event.get("ts"),
        )
        return

    if len(text) > MAX_INPUT_CHARS:
        say(
            text=(
                f"That's {len(text):,} characters — over the {MAX_INPUT_CHARS:,} cap on this channel. "
                "Select a shorter passage and send that passage to the bot."
            ),
            thread_ts=event.get("ts"),
        )
        return

    say(text="Analyzing…", thread_ts=event.get("ts"))
    try:
        analysis = run_slopcheck(text)
    except Exception as e:
        say(text=f"Synthesis Story Review error: {e}", thread_ts=event.get("ts"))
        return

    say(text=format_slack_response(analysis), thread_ts=event.get("ts"))


@app.event("message")
def handle_dm(event, say, client):
    """Respond to direct messages."""
    if event.get("channel_type") != "im":
        return
    if event.get("subtype") or event.get("bot_id"):
        return
    text = event.get("text", "").strip()
    if not text:
        return

    if len(text) > MAX_INPUT_CHARS:
        say(text=(
            f"That's {len(text):,} characters — over the {MAX_INPUT_CHARS:,} cap. "
            "Select a shorter passage and send that passage to the bot."
        ))
        return

    say(text="Analyzing…")
    try:
        analysis = run_slopcheck(text)
    except Exception as e:
        say(text=f"Synthesis Story Review error: {e}")
        return
    say(text=format_slack_response(analysis))


def strip_mentions(text: str) -> str:
    """Remove <@U123456> mentions so the model sees clean content."""
    return re.sub(r"<@[A-Z0-9]+>", "", text).strip()


def fetch_thread_parent(client, channel: str, thread_ts: str) -> str:
    try:
        result = client.conversations_replies(channel=channel, ts=thread_ts, limit=1)
        messages = result.get("messages", [])
        if messages:
            return strip_mentions(messages[0].get("text", ""))
    except Exception:
        return ""
    return ""


def run_slopcheck(text: str) -> str:
    """Send the text to the hosted-tier Function (or BYOK if configured)."""
    raw = call_byok(text) if BYOK_PROVIDER else call_hosted(text)
    return format_passage_review(raw, text)


def call_hosted(text: str) -> str:
    payload = {
        "provider": "anthropic",
        "model": DEFAULT_MODEL,
        "systemPrompt": review_system_prompt(),
        "userPrompt": "Submitted passage:\n\n" + text,
        "userContent": text,
        "maxTokens": 6000,
    }
    headers = {"Content-Type": "application/json"}
    if INTERNAL_KEY:
        headers["X-Internal-Proxy-Key"] = INTERNAL_KEY
    req = urllib.request.Request(
        HOSTED_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("text", "") or "(empty response)"
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"hosted-tier {e.code}: {body[:200]}")


def call_byok(text: str) -> str:
    if BYOK_PROVIDER not in PROVIDERS or not BYOK_KEY:
        raise RuntimeError("Set a supported STORY_REVIEW_BYOK_PROVIDER and its STORY_REVIEW_BYOK_KEY.")
    catalog = PROVIDERS[BYOK_PROVIDER]
    model = installation_setting(os.environ, "BYOK_MODEL") or catalog["default_model"]
    if model not in {entry["id"] for entry in catalog["models"]}:
        raise RuntimeError("Choose a model in the provider catalog.")
    return PROVIDER_CALL[BYOK_PROVIDER](BYOK_KEY, model, review_system_prompt(), "Submitted passage:\n\n" + text, 6000)


def format_slack_response(analysis: str) -> str:
    return (
        analysis
        + "\n\n"
        + "_Synthesis Story Review source: github.com/synthesisengineering/synthesis-story-review • "
        + "Web app: storyreview.synthesiswork.org • Support: github.com/sponsors/rajivpant_"
    )


if __name__ == "__main__":
    socket_token = os.environ.get("SLACK_APP_TOKEN")
    if not socket_token:
        sys.stderr.write(
            "SLACK_APP_TOKEN required for Socket Mode. Create one at "
            "api.slack.com → your app → Basic Information → App-Level Tokens "
            "with the connections:write scope.\n"
        )
        sys.exit(2)
    SocketModeHandler(app, socket_token).start()
