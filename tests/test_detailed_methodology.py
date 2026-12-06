"""The packaged editor and sponsored reviewer open the same release-pinned editorial rules."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.prepare_pages import prepare


ROOT = Path(__file__).resolve().parents[1]


class DetailedMethodology(unittest.TestCase):
    def test_browser_and_worker_read_the_bundled_rules_before_contacting_a_reviewer(self):
        original = (ROOT / "editorial-rubric.json").read_bytes()
        rubric = json.loads(original)
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory)
            prepare(out, "00000000-0000-0000-0000-000000000001", "10", "fixture")
            for asset_root in (out, out / "public"):
                self.assertEqual((asset_root / "editorial-rubric.json").read_bytes(), original)
                script = ("import {articleRequest} from './article-review.mjs';"
                          "console.log(articleRequest({draft:'The desk closes at six.',genre:'Report'}).systemPrompt);")
                result = subprocess.run(["node", "--input-type=module", "--eval", script],
                                        cwd=asset_root, capture_output=True, text=True, check=True)
                for rule in rubric["evidenceRules"]:
                    self.assertIn(rule["instruction"], result.stdout)
            self.assertIn("editorial-report.mjs", (out / "public/app.js").read_text())
            (out / "public/editorial-rubric.json").unlink()
            missing = subprocess.run(["node", "--input-type=module", "--eval", script],
                                     cwd=out / "public", capture_output=True, text=True)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn("editorial-rubric.json", missing.stderr)
