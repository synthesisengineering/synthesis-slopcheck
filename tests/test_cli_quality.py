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
            {"id": axis, "rating": "Strong", "points": 82, "paragraph": 1, "quote": "with two fingers",
             "reason": "This detail shows how loose the plank was.", "decision": "Keep",
             "nextStep": "Keep the carpenter’s observation."} for axis in reversed(AXES)
        ],
        "facts": [{"paragraph": 2, "quote": "at noon", "check": "Check the opening time with the operator."}],
    }


class QualityReview(unittest.TestCase):
    def submit(self, response, mode="artifact", draft=DRAFT):
        requests = []
        def send(request, **kwargs):
            self.assertEqual(request.full_url, "https://api.openai.com/v1/chat/completions")
            requests.append(json.loads(request.data))
            content = json.dumps(response)
            envelope = {"choices":[{"message":{"content":content}}], "usage":{"prompt_tokens":720, "completion_tokens":411}}
            return io.BytesIO(json.dumps(envelope).encode())
        out, err = io.StringIO(), io.StringIO()
        with patch("sys.stdin", io.StringIO(draft)), patch("urllib.request.urlopen", side_effect=send), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = slopcheck.main(["--provider","openai","--api-key","test","--mode",mode,"-"])
        return status, out.getvalue(), err.getvalue(), requests

    def test_first_screen_shows_the_word_rating_and_its_own_evidence(self):
        status, report, diagnostics, requests = self.submit(reading())
        self.assertEqual(status, 0, diagnostics)
        self.assertEqual(len(requests), 1)
        self.assertTrue(report.startswith("## Writing quality"))
        first = report.split("### Contribution", 1)[0]
        for value in ("Reader value", "Strong (82/100)", "with two fingers", "how loose the plank was", "Keep the carpenter"):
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
        self.assertIn("whether the reporting establishes a cause", requests[0]["messages"][0]["content"])

    def test_a_keep_decision_without_an_extra_edit_preserves_the_passage_and_its_reason(self):
        payload=reading()
        payload["profile"][-1]["nextStep"]="None."
        status, report, err, _=self.submit(payload)
        self.assertEqual(status,0,err)
        first=report.partition("### Reader value")[2].partition("### Contribution")[0]
        self.assertIn("with two fingers",first)
        self.assertIn("**Keep.** This detail shows how loose the plank was.",first)
        self.assertNotIn("None.",first)
        self.assertEqual(first.count("how loose the plank was"),1)

    def test_a_scoop_needs_its_own_fact_check_even_when_the_quality_review_already_discussed_it(self):
        priority="Ours is the first published account of the loose board."
        for genre in [None, "Report"]:
            payload=reading()
            if genre:
                payload["genre"]=genre
            payload["profile"][1].update({"quote":priority,"reason":"The writer claims a scoop.","decision":"Check",
                                          "nextStep":"Check the exclusivity claim."})
            status, report, err, _=self.submit(payload,draft=DRAFT.replace("\n\n"," "+priority+"\n\n"))
            self.assertEqual(status,0,err)
            claims=report.partition("## Claims to check")[2]
            self.assertIn(priority,claims)
            self.assertIn("publication dates and times",claims)
            self.assertIn("Check the opening time",claims)
            self.assertEqual(claims.count(priority),1)
        payload=reading()
        payload["genre"]="Report"
        payload["facts"].append({"paragraph":1,"quote":"first published account",
                                 "check":"Compare the dated editions in the local news archive."})
        status, report, err, _=self.submit(payload,draft=DRAFT.replace("\n\n"," "+priority+"\n\n"))
        self.assertEqual(status,0,err)
        claims=report.partition("## Claims to check")[2]
        self.assertIn("dated editions",claims)
        self.assertEqual(claims.count("first published account"),1)
        for sentence, genre in [("The bridge was the first to publish its memoirs.","Fiction or satire"),
                                ("We hope to be the first to report the finding.","Report"),
                                ("She first published her poem in May.","Report")]:
            payload=reading()
            payload["genre"]=genre
            status, report, err, _=self.submit(payload,draft=DRAFT.replace("\n\n"," "+sentence+"\n\n"))
            self.assertEqual(status,0,err)
            self.assertNotIn(sentence,report.partition("## Claims to check")[2])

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
        script = ("import {axes,ratingScale} from './article-review.mjs';"
                  "import {pointRanges} from './article-edits.mjs';console.log(JSON.stringify({axes,ratingScale,pointRanges}));")
        website = json.loads(subprocess.check_output(["node","--input-type=module","-e",script], cwd=ROOT))
        self.assertEqual(slopcheck.AXES, {a["id"]:(a["label"],a["question"]) for a in website["axes"]})
        self.assertEqual(list(slopcheck.RATING_SCALE.items()), [(r["label"],r["meaning"]) for r in website["ratingScale"]])
        self.assertEqual({k:list(v) for k,v in slopcheck.POINT_RANGES.items()}, website["pointRanges"])

    def test_application_computes_the_equal_mean_and_names_the_lowest_dimension(self):
        payload = reading()
        scores = dict(zip(AXES, [("Standout", 90), ("Strong", 85), ("Strong", 80), ("Developing", 40), ("Standout", 90)]))
        for row in payload["profile"]:
            row["rating"], row["points"] = scores[row["id"]]
        payload.update({"overall":99, "authorship":"AI-written"})
        status, report, err, requests = self.submit(payload)
        self.assertEqual(status, 0, err)
        overview = report.partition("### Reader value")[0]
        self.assertIn("Story quality · 77/100", overview)
        self.assertIn("Lowest score · Clarity (40/100)", overview)
        self.assertNotIn("99/100",report)
        self.assertNotIn("AI-written",report)
        self.assertIn("No independent reporting record was checked",report)
        prompt = requests[0]["messages"][0]["content"]
        self.assertIn("points", prompt)
        self.assertIn("75–89", prompt)
        self.assertLess(len(prompt.encode("utf-8")),6000)

    def test_fractional_average_and_tied_low_scores_follow_zero_and_full_scale_endpoints(self):
        payload = reading()
        scores = dict(zip(AXES, [("Limited", 0), ("Standout", 100), ("Strong", 80), ("Limited", 0), ("Strong", 81)]))
        for row in payload["profile"]:
            row["rating"], row["points"] = scores[row["id"]]
        status, report, err, _ = self.submit(payload)
        self.assertEqual(status,0,err)
        overview = report.partition("### Reader value")[0]
        self.assertIn("Story quality · 52.2/100", overview)
        self.assertIn("Lowest scores · Reader value and Clarity (0/100)",overview)

    def test_word_only_and_unassessed_readings_never_gain_exact_points_or_an_average(self):
        payload = reading()
        for row in payload["profile"]:
            del row["points"]
        status, report, err, _ = self.submit(payload)
        self.assertEqual(status,0,err)
        self.assertIn("Story average unavailable", report)
        self.assertNotIn("/100",report)
        self.assertNotIn("Lowest",report)
        self.assertIn("with two fingers",report)
        for rating, bad in [("Strong",None),("Strong","82"),("Strong",74),("Strong",89.5),
                            ("Limited",False),("Insufficient evidence",85),("Not applicable",0)]:
            with self.subTest(rating=rating,points=bad):
                payload = reading()
                payload["profile"][-1].update({"rating":rating,"points":bad})
                status, report, err, _ = self.submit(payload)
                self.assertEqual(status,0,err)
                self.assertIn("Story average unavailable",report)
                first = report.split("### Reader value",1)[1].split("### Contribution",1)[0]
                self.assertNotIn("/100",first)
                self.assertIn("with two fingers",first)
                self.assertIn("4 of 5 dimensions scored",report)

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
