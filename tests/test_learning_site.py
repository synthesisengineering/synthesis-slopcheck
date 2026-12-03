"""Check the informational site's links against what both installations ship."""
import shlex
import tempfile
import unittest
from fnmatch import fnmatchcase
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

from scripts.prepare_pages import prepare


ROOT = Path(__file__).resolve().parents[1]
PAGES = ("about.html", "tutorial.html", "article-example.html", "quality-profile.html", "faq.html", "index.html", "developers.html", "compare.html")


class PageLinks(HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.links = []
        self.ids = set()
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        for attr in ("href", "src"):
            if attr in attrs:
                self.links.append(attrs[attr])


class LearningSiteTest(unittest.TestCase):
    def test_pages_serves_html_links_in_place_behind_the_public_prefix(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            prepare(out, "00000000-0000-0000-0000-000000000000", "2", "test")
            public = out / "public"
            # A 3xx Location such as /tutorial would send the reporter outside /slopcheck/.
            rules = {tuple(line.split()) for line in (public / "_redirects").read_text().splitlines()}
            self.assertIn(("/index.html", "/", "200"), rules)
            for page in public.glob("*.html"):
                if page.name != "index.html":
                    self.assertIn(("/" + page.name, "/" + page.stem, "200"), rules)

    def test_pages_ship_the_complete_tutorial_at_a_site_prefix_or_container_root(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            prepare(out, "00000000-0000-0000-0000-000000000000", "2", "test")
            public = out / "public"
            pages = {page: PageLinks((public / page).read_text()) for page in PAGES}
            build_context = (ROOT / ".dockerignore").read_text().splitlines()
            def reaches_container(name):
                matches = [rule for rule in build_context if fnmatchcase(name, rule.lstrip("!"))]
                return name in container_files and (not matches or matches[-1].startswith("!"))

            container_files = set()
            for line in (ROOT / "Dockerfile").read_text().splitlines():
                words = shlex.split(line)
                if words[:1] == ["COPY"] and words[-1] == "./":
                    container_files.update(words[1:-1])
            for name, page in pages.items():
                for href in page.links:
                    url = urlsplit(href)
                    if url.scheme or url.netloc or href.startswith("javascript:"):
                        continue
                    target = url.path or name
                    with self.subTest(page=name, link=href):
                        self.assertFalse(url.path.startswith("/"), "keep the public site prefix")
                        self.assertTrue((public / target).is_file())
                        self.assertTrue(reaches_container(target), target + " must reach the image")
                        if url.fragment and "=" not in url.fragment and target in pages:
                            self.assertIn(url.fragment, pages[target].ids)
            self.assertTrue((public / "footbridge-reading.mjs").is_file())
            self.assertTrue(reaches_container("footbridge-reading.mjs"))
            self.assertTrue((public / "library-reading.mjs").is_file())
            self.assertTrue(reaches_container("library-reading.mjs"))
