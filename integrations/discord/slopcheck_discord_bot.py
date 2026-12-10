#!/usr/bin/env python3
"""Synthesis Story Review Discord bot.

A self-hosted Discord bot. Use `/synthesis-story-review` with the text to review,
or choose “Review this message” from a message’s Apps menu.

Architecture mirrors the Slack scaffold: this bot is a thin wrapper around
the hosted editorial reviewer or a provider configured by the operator.

Privacy: this bot does not store conversation history. Discord itself keeps
the messages in the server, same as any other Discord interaction.

Required environment variables:
  DISCORD_BOT_TOKEN        — from your Discord application's Bot section
  STORY_REVIEW_HOSTED_URL     — optional; default https://storyreview.synthesiswork.org/api/hosted/analyze
  STORY_REVIEW_INTERNAL_KEY   — optional; shared secret to bypass Turnstile on the hosted tier
  STORY_REVIEW_BYOK_PROVIDER  — optional; if set, BYOK is used instead of the hosted tier
  STORY_REVIEW_BYOK_KEY       — required if STORY_REVIEW_BYOK_PROVIDER is set
"""

from __future__ import annotations

import json
import os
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
    import discord
    from discord import app_commands
except ImportError:
    sys.stderr.write(
        "discord.py is required. Install with: pip install -U discord.py\n"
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


intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)
tree = app_commands.CommandTree(client)


@client.event
async def on_ready():
    await tree.sync()
    print(f"Synthesis Story Review logged in as {client.user} (ready).")


@tree.command(name="synthesis-story-review", description="Review a passage and see what to revise, keep or check.")
@app_commands.describe(text="The passage to send to the configured reviewer.")
async def story_review_command(interaction: discord.Interaction, text: str):
    await review_text(interaction, text)


@tree.command(name="slopcheck", description="Review a passage with Synthesis Story Review, formerly SlopCheck.")
@app_commands.describe(text="The passage to send to the configured reviewer.")
async def slopcheck_command(interaction: discord.Interaction, text: str):
    await review_text(interaction, text, notice="SlopCheck is now `/synthesis-story-review`. "
                                               "<https://storyreview.synthesiswork.org/>\n\n")


async def review_text(interaction: discord.Interaction, text: str, notice: str = ""):
    await interaction.response.defer(thinking=True)

    if len(text) > MAX_INPUT_CHARS:
        await interaction.followup.send(
            f"{notice}That's {len(text):,} characters — over the {MAX_INPUT_CHARS:,} cap. "
            "Select a shorter passage and send that passage to the bot."
        )
        return

    try:
        analysis = run_slopcheck(text)
    except Exception as e:
        await interaction.followup.send(f"{notice}Synthesis Story Review error: {e}")
        return

    # Discord messages cap at 2000 chars; split if needed.
    for chunk in split_for_discord(notice + format_response(analysis)):
        await interaction.followup.send(chunk)


@tree.context_menu(name="Review this message")
async def slopcheck_context(interaction: discord.Interaction, message: discord.Message):
    await interaction.response.defer(thinking=True)

    text = (message.content or "").strip()
    if not text:
        await interaction.followup.send("That message has no text to analyze.")
        return
    if len(text) > MAX_INPUT_CHARS:
        await interaction.followup.send(
            f"That message is {len(text):,} characters — over the {MAX_INPUT_CHARS:,} cap. "
            "Select a shorter passage and send that passage to the bot."
        )
        return

    try:
        analysis = run_slopcheck(text)
    except Exception as e:
        await interaction.followup.send(f"Synthesis Story Review error: {e}")
        return

    for chunk in split_for_discord(format_response(analysis)):
        await interaction.followup.send(chunk)


def run_slopcheck(text: str) -> str:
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


def format_response(analysis: str) -> str:
    return (
        analysis
        + "\n\n"
        + "_Synthesis Story Review source: github.com/synthesisengineering/synthesis-story-review • "
        + "Web app: storyreview.synthesiswork.org • Support: github.com/sponsors/rajivpant_"
    )


def split_for_discord(text: str, limit: int = 1900):
    """Discord caps single messages at 2000 chars; chunk just below to be safe."""
    if len(text) <= limit:
        return [text]
    chunks = []
    while text:
        cut = text[:limit]
        # Try to break at a paragraph or sentence boundary near the limit.
        nl = cut.rfind("\n\n")
        if nl > limit // 2:
            chunks.append(text[:nl])
            text = text[nl:].lstrip()
            continue
        period = cut.rfind(". ")
        if period > limit // 2:
            chunks.append(text[: period + 1])
            text = text[period + 1 :].lstrip()
            continue
        chunks.append(cut)
        text = text[limit:]
    return chunks


if __name__ == "__main__":
    token = os.environ.get("DISCORD_BOT_TOKEN")
    if not token:
        sys.stderr.write("DISCORD_BOT_TOKEN required.\n")
        sys.exit(2)
    client.run(token)
