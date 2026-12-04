"""Exercise the terminal report and the actual provider request together."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from cli import slopcheck


ROOT = Path(__file__).resolve().parents[1]
AXES = ["reader-value", "contribution", "specificity", "clarity", "engagement"]
DRAFT = "A carpenter lifted the plank with two fingers.\n\nPassage opens at noon. A sign points to Dock Street."


def reading():
    return {
        "profile": [
            {"id": axis, "rating": "Strong", "paragraph": 1, "quote": "with two fingers",
             "reason": "This detail shows how loose the plank was.", "decision": "Keep",
             "nextStep": "Keep the carpenter’s observation."} for axis in reversed(AXES)
        ],
        "facts": [{"paragraph": 2, "quote": "at noon", "check": "Check the opening time with the operator."}],
    }


class QualityReview(unittest.TestCase):
    def submit(self, response, mode="artifact"):
        requests = []
        def send(request, **kwargs):
            self.assertEqual(request.full_url, "https://api.openai.com/v1/chat/completions")
            requests.append(json.loads(request.data))
            content = json.dumps(response)
            envelope = {"choices":[{"message":{"content":content}}], "usage":{"prompt_tokens":720, "completion_tokens":411}}
            return io.BytesIO(json.dumps(envelope).encode())
        out, err = io.StringIO(), io.StringIO()
        with patch("sys.stdin", io.StringIO(DRAFT)), patch("urllib.request.urlopen", side_effect=send), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = slopcheck.main(["--provider","openai","--api-key","test","--mode",mode,"-"])
        return status, out.getvalue(), err.getvalue(), requests

    def test_first_screen_shows_the_word_rating_and_its_own_evidence(self):
        status, report, diagnostics, requests = self.submit(reading())
        self.assertEqual(status, 0, diagnostics)
        self.assertEqual(len(requests), 1)
        self.assertTrue(report.startswith("## Writing quality"))
        first = report.split("### Contribution", 1)[0]
        for value in ("Reader value", "Strong (4/5)", "with two fingers", "how loose the plank was", "Keep the carpenter"):
            self.assertIn(value, first)
        self.assertLess(report.index("### Engagement"), report.index("## Claims to check"))
        self.assertIn("Check the opening time with the operator.", report)
        self.assertIn("720 input", diagnostics)
        self.assertIn("411 output", diagnostics)
        self.assertNotIn("720 input", report)
        messages = requests[0]["messages"]
        self.assertLess(len(messages[0]["content"].encode()), 6000)
        self.assertEqual(json.loads(messages[1]["content"])["paragraphs"], DRAFT.split("\n\n"))

    def test_a_transcript_uses_the_compact_rubric_and_keeps_the_visible_reply(self):
        status, report, diagnostics, requests = self.submit(reading(), mode="full-response")
        self.assertEqual(status, 0, diagnostics)
        self.assertEqual(len(requests), 1)
        self.assertTrue(report.startswith("## Writing quality"))
        self.assertEqual(json.loads(requests[0]["messages"][1]["content"])["mode"], "full-response")

    def test_a_conditional_edit_stays_with_its_passage(self):
        result = reading()
        choice = "For a travel alert, put the reopening time first."
        result["profile"][-1]["alternative"] = choice
        status, report, diagnostics, requests = self.submit(result)
        self.assertEqual(status, 0, diagnostics)
        first_rating = report.split("### Contribution", 1)[0]
        self.assertIn(choice, first_rating)
        self.assertEqual(report.count(choice), 1)
        self.assertIn("attribution", requests[0]["messages"][0]["content"].lower())

    def test_a_rating_must_point_to_the_right_paragraph(self):
        result = reading()
        result["profile"][0]["paragraph"] = 2
        status, report, diagnostics, _ = self.submit(result)
        self.assertNotEqual(status, 0)
        self.assertEqual(report, "")
        self.assertIn("passage", diagnostics.lower())

    def test_a_broken_fact_does_not_hide_five_grounded_ratings_or_other_claims(self):
        result = reading()
        result["facts"].append({"paragraph":1, "quote":"not in the article", "check":"Bad evidence."})
        result["profile"][1]["rating"] = "Insufficient evidence"
        result["profile"][1]["decision"] = "Check"
        status, report, diagnostics, _ = self.submit(result)
        self.assertEqual(status, 0, diagnostics)
        self.assertEqual(report.count("### "), 5)
        self.assertIn("Insufficient evidence", report)
        self.assertNotIn("Insufficient evidence (", report)
        self.assertNotIn("Bad evidence.", report)
        self.assertIn("Check the opening time", report)
        self.assertIn("incomplete", report.lower())

    def test_scale_and_questions_match_the_public_editor(self):
        script = "import {axes,ratingScale} from './article-review.mjs';console.log(JSON.stringify({axes,ratingScale}));"
        website = json.loads(subprocess.check_output(["node","--input-type=module","-e",script], cwd=ROOT))
        self.assertEqual(slopcheck.AXES, {a["id"]:(a["label"],a["question"]) for a in website["axes"]})
        self.assertEqual(list(slopcheck.RATING_SCALE.items()), [(r["label"],r["meaning"]) for r in website["ratingScale"]])

    def test_each_axis_and_its_editorial_decision_are_required(self):
        for field, value in [("id", "reader-value"), ("rating", "Excellent"), ("decision", "")]:
            with self.subTest(field=field):
                result = reading()
                result["profile"][0][field] = value
                status, report, diagnostics, _ = self.submit(result)
                self.assertNotEqual(status, 0)
                self.assertEqual(report, "")
                self.assertIn("Error:", diagnostics)

    def test_usage_includes_cached_input_and_thinking_when_reported(self):
        responses = {
            "anthropic": {
                "content": [{"type": "text", "text": "Review"}],
                "usage": {"input_tokens": 3, "cache_creation_input_tokens": 4,
                          "cache_read_input_tokens": 5, "output_tokens": 9},
            },
            "google": {
                "candidates": [{"content": {"parts": [{"text": "Review"}]}}],
                "usageMetadata": {"promptTokenCount": 12, "candidatesTokenCount": 7,
                                  "thoughtsTokenCount": 2},
            },
        }
        for provider, response in responses.items():
            stderr = io.StringIO()
            reply = io.BytesIO(json.dumps(response).encode())
            with self.subTest(provider=provider), contextlib.redirect_stderr(stderr), \
                 patch("urllib.request.urlopen", return_value=reply):
                send = slopcheck.PROVIDER_CALL[provider]
                self.assertEqual(send("test", "model", "rubric", "draft"), "Review")
                self.assertIn("12 input, 9 output tokens", stderr.getvalue())

    def test_missing_usage_is_not_reported_as_zero(self):
        reply = {"choices": [{"message": {"content": "Review"}}]}
        stderr = io.StringIO()
        with patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(reply).encode())), \
             contextlib.redirect_stderr(stderr):
            self.assertEqual(slopcheck.call_openai("test", "model", "rubric", "draft"), "Review")
        self.assertEqual(stderr.getvalue(), "")
