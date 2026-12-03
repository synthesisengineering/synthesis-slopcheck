"""Check that GitHub readers following public product links reach rendered pages."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://tools.synthesiswriting.org/slopcheck/"


class RepositoryLinks(unittest.TestCase):
    def test_reader_links_open_the_live_product(self):
        for guide, pages in {
            "README.md": ("tutorial.html", "quality-profile.html", "faq.html", "article-example.html"),
            "evaluation/README.md": ("compare.html",),
        }.items():
            targets = re.findall(r"\[[^\]]+\]\(([^)]+)\)", (ROOT / guide).read_text())
            for page in pages:
                with self.subTest(guide=guide, page=page):
                    links = [href.split("#")[0] for href in targets if href.split("#")[0].endswith("/" + page) or href.split("#")[0] == page]
                    self.assertTrue(links, "missing reader link")
                    self.assertEqual(set(links), {SITE + page})
