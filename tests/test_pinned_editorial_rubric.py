"""A released editorial review must use the same public rules on each surface."""
import hashlib
import json
from pathlib import Path
import subprocess
import unittest

from cli import story_review


ROOT = Path(__file__).resolve().parents[1]


class EditorialArtifact(unittest.TestCase):
    def test_terminal_and_machine_service_use_the_same_release_artifact(self):
        source = ROOT / "editorial-rubric.json"
        rubric = json.loads(source.read_bytes())
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        self.assertEqual(story_review.RUBRIC_SHA256, digest)
        self.assertEqual(story_review.SHARED_RUBRIC, rubric)
        script = """
          import {articleRequest} from './article-review.mjs';
          import {reviewMetadata} from './review-contract.mjs';
          const draft = {draft:'The city counted trips.',genre:'Report'};
          const labels = ['Human drafted','Model drafted','Authorship: AI-written',''];
          const requests = labels.map(label => articleRequest({...draft, assignment:
            ['For city residents.',label].filter(Boolean).join('\\n')}));
          const meta = await reviewMetadata({provider:'local',model:'fixture'});
          console.log(JSON.stringify({requests,meta}));
        """
        result = subprocess.run(["node","--input-type=module","--eval",script], cwd=ROOT,
                                check=True, capture_output=True, text=True)
        actual = json.loads(result.stdout)
        self.assertEqual(actual["meta"]["editorialRubric"], {"version":rubric["version"], "sha256":digest})
        for request in actual["requests"][1:]:
            self.assertEqual(request, actual["requests"][0])
        for rule in rubric["evidenceRules"]:
            self.assertIn(rule["instruction"], actual["requests"][0]["systemPrompt"])
            self.assertIn(rule["instruction"], story_review.EDITORIAL_RUBRIC)

    def test_archived_reviews_do_not_acquire_a_new_rubric(self):
        script = """
          import {reviewMetadata} from './review-contract.mjs';
          const old = await reviewMetadata({provider:'local',model:'fixture'},
            {version:'old-reading', hash:'a'.repeat(64), engineVersion:'1.0'});
          console.log(JSON.stringify(old));
        """
        old = json.loads(subprocess.check_output(["node","--input-type=module","--eval",script],
                                                 cwd=ROOT, text=True))
        self.assertEqual(old["rubricVersion"], "old-reading")
        self.assertNotIn("editorialRubric", old)
