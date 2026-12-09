import io
import json
import re
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from cli import story_review

ROOT = Path(__file__).resolve().parents[1]


class ProviderCatalog(unittest.TestCase):
    def test_installed_cli_has_the_web_models_and_defaults(self):
        value = subprocess.check_output([
            "node", "--input-type=module", "-e",
            "import {modelCatalog} from './model-api.mjs'; console.log(JSON.stringify(modelCatalog))",
        ], cwd=ROOT)
        catalog = json.loads(value)
        for provider, entry in catalog.items():
            cli = story_review.PROVIDERS[provider]
            self.assertEqual(cli["default_model"], entry["defaultModel"])
            self.assertEqual([(m["id"], m["context_limit"]) for m in cli["models"]],
                             [(m["id"], m["contextLimit"]) for m in entry["models"]])

    def test_every_documented_cli_model_example_runs_from_the_installed_catalog(self):
        examples = re.findall(r"--provider (\w+) --model ([\w.-]+)", (ROOT / "cli/README.md").read_text())
        self.assertEqual({provider for provider, _ in examples}, set(story_review.PROVIDERS))
        for provider, model in examples:
            self.assertIn(model, [m["id"] for m in story_review.PROVIDERS[provider]["models"]])

    def test_reasoning_blocks_are_excluded_from_cli_output(self):
        samples = {
            "anthropic": {"content": [{"type":"thinking","thinking":"private"}, {"type":"text","text":"Visible."}]},
            "google": {"candidates": [{"content":{"parts":[{"thought":True,"text":"private"},{"text":"Visible."}]}}]},
            "openai": {"choices": [{"message":{"content":"Visible."}}]},
        }
        for provider, sample in samples.items():
            with self.subTest(provider=provider), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(sample).encode())) as send:
                model = story_review.PROVIDERS[provider]["default_model"]
                self.assertEqual(story_review.PROVIDER_CALL[provider]("test",model,"Read","An article"), "Visible.")
                request = send.call_args.args[0]
                self.assertNotIn("test",request.full_url)
                data = json.loads(request.data)
                self.assertNotIn("temperature",data.get("generationConfig",data))
