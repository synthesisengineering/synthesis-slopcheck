"""Run the packaged chat calculator the way a skill host would."""
import json
from pathlib import Path
import subprocess
import sys
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "platforms" / "chat_score.py"


class ChatScore(unittest.TestCase):
    def run_score(self, *points):
        return subprocess.run([sys.executable, str(SCRIPT), *points], capture_output=True, text=True)

    def test_recalculates_the_five_levels_from_a_chat_reading(self):
        run = self.run_score("85", "80", "92", "95", "50")
        self.assertEqual(run.returncode, 0, run.stderr)
        result = json.loads(run.stdout)
        self.assertEqual(result["average"], 80.4)
        self.assertEqual(result["lowest"], ["Engagement"])
        self.assertEqual(result["ratings"]["Reader value"], 85)
        self.assertEqual(result["ratings"]["Engagement"], 50)

    def test_keeps_ties_zero_and_unassessed_dimensions(self):
        for values, average, lowest in [
            (("0", "100", "0", "100", "100"), 60, ["Reader value", "Specificity"]),
            (("-", "85", "80", "80", "97"), None, ["Specificity", "Clarity"]),
            (("-", "-", "-", "-", "-"), None, []),
        ]:
            with self.subTest(values=values):
                run = self.run_score(*values)
                self.assertEqual(run.returncode, 0, run.stderr)
                self.assertEqual(json.loads(run.stdout)["average"], average)
                self.assertEqual(json.loads(run.stdout)["lowest"], lowest)

    def test_rejects_inputs_that_could_publish_a_false_average(self):
        for values in [("85", "80"), ("101", "80", "92", "95", "50"),
                       ("85.5", "80", "92", "95", "50"), ("-1", "80", "92", "95", "50")]:
            with self.subTest(values=values):
                run = self.run_score(*values)
                self.assertNotEqual(run.returncode, 0)
                self.assertEqual(run.stdout, "")
