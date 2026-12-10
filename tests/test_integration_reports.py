"""Run the Slack and Discord callbacks with local platform and reviewer fixtures."""
import asyncio
import importlib.util
import io
import json
from pathlib import Path
import os
import subprocess
import sys
import unittest
from unittest.mock import AsyncMock, Mock, patch


ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = json.loads((ROOT / "tests/integration-passage.json").read_text(encoding="utf-8"))


def installed_bot(platform, operator=None):
    name = "slopcheck_" + platform + "_bot"
    path = ROOT / "integrations" / platform / (name + ".py")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    env = {"SLACK_BOT_TOKEN": "test", "SLACK_SIGNING_SECRET": "fixture",
           **(operator if operator is not None else {"STORY_REVIEW_BYOK_PROVIDER": "",
                 "STORY_REVIEW_HOSTED_URL": "https://review.example/api/hosted/analyze"})}
    bolt, discord = Mock(), Mock()
    bolt.App.return_value.event.side_effect = lambda name: lambda callback: callback
    discord.Client.return_value.event.side_effect = lambda callback: callback
    tree = discord.app_commands.CommandTree.return_value
    for decorator in (tree.command, tree.context_menu, discord.app_commands.describe):
        decorator.side_effect = lambda **options: lambda callback: callback
    modules = {"slack_bolt": bolt, "slack_bolt.adapter.socket_mode": Mock(), "discord": discord}
    with patch.dict(sys.modules, modules), patch.dict(os.environ, env):
        spec.loader.exec_module(module)
    return module


class IntegrationReports(unittest.TestCase):
    def test_installed_bots_read_existing_properties_and_stop_on_different_reviewer_addresses(self):
        for platform in ("slack", "discord"):
            with self.subTest(platform=platform):
                old = {"SLOPCHECK_HOSTED_URL": "https://desk.example/review", "SLOPCHECK_INTERNAL_KEY": "test-only"}
                bot = installed_bot(platform, old)
                self.assertEqual(bot.HOSTED_URL, "https://desk.example/review")
                self.assertEqual(bot.INTERNAL_KEY, "test-only")
                with self.assertRaisesRegex(ValueError, "Conflicting installation settings STORY_REVIEW_HOSTED_URL"):
                    installed_bot(platform, {**old, "STORY_REVIEW_HOSTED_URL": "https://other.example/review"})

    def test_former_discord_command_names_its_successor_and_reviews_the_original_text_once(self):
        bot = installed_bot("discord")
        interaction = Mock()
        interaction.response.defer = AsyncMock()
        interaction.followup.send = AsyncMock()
        with patch.object(bot, "run_slopcheck", return_value="Keep the exact detail.") as reviewer:
            asyncio.run(bot.slopcheck_command(interaction, EXAMPLE["draft"]))
        reviewer.assert_called_once_with(EXAMPLE["draft"])
        reply = "\n".join(call.args[0] for call in interaction.followup.send.await_args_list)
        self.assertIn("`/synthesis-story-review`", reply)
        self.assertIn("https://storyreview.synthesiswork.org/", reply)
        self.assertIn("Keep the exact detail.", reply)

    def test_messages_use_editorial_rubric_and_link_reporting_to_the_exact_words(self):
        for platform in ("slack", "discord"):
            with self.subTest(platform=platform):
                bot = installed_bot(platform)
                responses = []
                def review(request, **options):
                    responses.append(json.loads(request.data))
                    return io.BytesIO(json.dumps({"text": json.dumps(EXAMPLE["response"])}).encode())
                with patch.object(bot.urllib.request, "urlopen", side_effect=review):
                    if platform == "slack":
                        say = Mock()
                        bot.handle_dm({"channel_type": "im", "text": EXAMPLE["draft"]}, say, None)
                        report = say.call_args.kwargs["text"]
                    else:
                        interaction = Mock()
                        interaction.response.defer = AsyncMock()
                        interaction.followup.send = AsyncMock()
                        asyncio.run(bot.story_review_command(interaction, EXAMPLE["draft"]))
                        report = interaction.followup.send.await_args.args[0]
                self.assertEqual(len(responses), 1)
                self.assertIn("synthesis-editorial-rubric/1", responses[0]["systemPrompt"])
                self.assertEqual(responses[0]["userContent"], EXAMPLE["draft"])
                self.assertNotIn("provenance verdict", responses[0]["userPrompt"].lower())
                self.assertLess(report.index("What to change"), report.index("What to keep"))
                self.assertLess(report.index("What to keep"), report.index("What still needs checking"))
                self.assertIn(EXAMPLE["response"]["keep"]["quote"], report)
                self.assertIn(EXAMPLE["response"]["checks"][0]["question"], report)
                self.assertIn("No separate reporting record", report)

    def test_direct_provider_reviews_match_hosted_evidence_rules(self):
        invalid = {"quote": "words the reporter never wrote", "advice": "Publish an invented detail."}
        raw = json.dumps({**EXAMPLE["response"], "keep": invalid})
        for platform in ("slack", "discord"):
            with self.subTest(platform=platform):
                bot = installed_bot(platform)
                with patch.object(bot, "BYOK_PROVIDER", "openai"), patch.object(bot, "BYOK_KEY", "fixture"), \
                        patch.dict(bot.PROVIDER_CALL, {"openai": Mock(return_value=raw)}):
                    report = bot.run_slopcheck(EXAMPLE["draft"])
                    provider = bot.PROVIDER_CALL["openai"]
                    self.assertIn("synthesis-editorial-rubric/1", provider.call_args.args[2])
                    self.assertTrue(provider.call_args.args[3].endswith(EXAMPLE["draft"]))
                self.assertIn(EXAMPLE["response"]["change"]["advice"], report)
                self.assertIn("No passage-backed detail to keep", report)
                self.assertNotIn("invented detail", report)

    def test_workers_docs_and_bots_use_the_same_rubric_instructions_and_report(self):
        sys.path.insert(0, str(ROOT / "integrations"))
        try:
            from passage_review import format_passage_review, review_system_prompt
        finally:
            sys.path.pop(0)
        script = """
          const fs = require('node:fs'), vm = require('node:vm');
          const worker = require('./integrations/passage-review.cjs');
          const docs = vm.createContext({});
          vm.runInContext(fs.readFileSync('integrations/google-docs/EditorialReview.gs','utf8'), docs);
          const {draft, response} = JSON.parse(fs.readFileSync('tests/integration-passage.json','utf8'));
          const raw = JSON.stringify(response);
          console.log(JSON.stringify([worker.systemPrompt, docs.installationReviewPrompt_(),
            worker.formatPassageReview(raw,draft), docs.formatPassageReview(raw,draft)]));
        """
        prompt1, prompt2, report1, report2 = json.loads(subprocess.check_output(["node", "-e", script], cwd=ROOT))
        self.assertEqual(prompt1, prompt2)
        self.assertEqual(prompt1, review_system_prompt())
        self.assertEqual(json.loads(prompt1.rsplit("\n\n", 1)[1]),
                         json.loads((ROOT / "editorial-rubric.json").read_text(encoding="utf-8")))
        self.assertEqual(report1, report2)
        self.assertEqual(report1, format_passage_review(json.dumps(EXAMPLE["response"]), EXAMPLE["draft"]))
        subprocess.run([sys.executable, "integrations/google-docs/build_review.py", "--check"], check=True, cwd=ROOT)
