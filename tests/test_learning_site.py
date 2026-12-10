"""Check the informational site's links against what both installations ship."""
import hashlib
import shlex
import json
import re
import tempfile
import unittest
from fnmatch import fnmatchcase
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

from scripts.prepare_pages import prepare


ROOT = Path(__file__).resolve().parents[1]
PAGES = ("about.html", "tutorial.html", "article-example.html", "quality-profile.html", "faq.html", "index.html", "developers.html", "compare.html", "estimate.html", "provenance.html")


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
    def test_public_pages_request_stylesheets_by_their_content_version(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            prepare(out, "00000000-0000-0000-0000-000000000000", "2", "test")
            public = out / "public"
            for page in public.glob("*.html"):
                links = [urlsplit(link) for link in PageLinks(page.read_text()).links]
                styles = [link for link in links if link.path.endswith(".css")]
                self.assertIn("learn.css", [link.path for link in styles], page.name)
                for style in styles:
                    with self.subTest(page=page.name, style=style.path):
                        digest = hashlib.sha256((public / style.path).read_bytes()).hexdigest()
                        self.assertEqual(style.query, "v=" + digest[:16])

    def test_public_evidence_page_has_a_local_declaration_and_no_verifier_or_probability(self):
        settings = ("00000000-0000-0000-0000-000000000000", "2", "test")
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp)
            prepare(out, *settings)
            public = out / "public"
            self.assertEqual(json.loads((public / "provenance-policy.json").read_text()), {
                "schema": "slopcheck.provenance-policy/1", "available": {}})
            self.assertIsNone(json.loads((public / "involvement-profile.json").read_text()))
            self.assertIn('href="provenance.html"', (public / "index.html").read_text())
            for asset in ["provenance.html", "provenance-view.mjs", "provenance.mjs"]:
                self.assertTrue((public / asset).is_file())
            self.assertFalse((out / "functions/api/provenance").exists())
            self.assertFalse(list(out.rglob("provenance-service.mjs")))
            self.assertFalse(list(out.rglob("provenance-file.py")))

    def test_explicit_pages_reference_exports_only_validated_statistics(self):
        settings = ("00000000-0000-0000-0000-000000000000", "2", "test")
        counts = [{"human": 100 - n, "model": n} for n in (10, 30, 50, 70, 90)]
        expected = {
            "method": "draft-origin/1", "id": "example-1", "description": "Fictional reports",
            "source": "Purpose-written samples", "language": "English", "genre": "Report",
            "linear": {"center": [0] * 8, "weights": [1] * 8, "cuts": [1, 2, 3, 4]},
            "calibration": counts, "test": counts,
        }
        unpublished = "A private fixture row that must stay out of the package."
        operator_file = {**expected, "examples": [unpublished], "linear": {**expected["linear"], "notes": unpublished},
                         "calibration": [{**row, "text": unpublished} for row in counts]}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            profile = root / "for-operator-only.json"
            profile.write_text(json.dumps(operator_file))
            out = root / "package"
            prepare(out, *settings, involvement_profile=profile)
            self.assertEqual(json.loads((out / "public/involvement-profile.json").read_text()), expected)
            self.assertEqual(json.loads((out / "public/provenance-policy.json").read_text())["available"], {})
            self.assertFalse((out / "functions/api/provenance").exists())
            self.assertFalse(any(unpublished.encode() in p.read_bytes() for p in out.rglob("*") if p.is_file()))

    def test_invalid_and_raw_pages_references_cannot_create_a_package(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            profile = root / "operator.json"
            out = root / "package"
            for candidate in ({"method": "draft-origin/1", "calibration": []},
                              [{"origin": "human", "text": "A purpose-written sample."}]):
                with self.subTest(candidate=type(candidate).__name__):
                    profile.write_text(json.dumps(candidate))
                    with self.assertRaisesRegex(ValueError, "validated aggregate"):
                        prepare(out, "00000000-0000-0000-0000-000000000000", "2", "test", involvement_profile=profile)
                    self.assertFalse(out.exists())

    def test_pages_packages_the_article_reader_and_its_relative_imports(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp).resolve()
            prepare(out, "00000000-0000-0000-0000-000000000000", "2", "test")
            pending = [out / "functions/api/import.js"]
            checked = set()
            while pending:
                module = pending.pop().resolve()
                if module in checked:
                    continue
                checked.add(module)
                self.assertTrue(module.is_file(), str(module.relative_to(out)) + " is missing from Pages")
                for name in re.findall(r"""\bfrom\s+["'](\.{1,2}/[^"']+)["']""", module.read_text()):
                    pending.append(module.parent / name)

    def test_operator_identity_is_visible_on_every_packaged_page(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            config = root / "installation.json"
            config.write_text(json.dumps({"displayName": "Copy Desk", "organization": "Example & Co."}))
            out = root / "build"
            prepare(out, "00000000-0000-0000-0000-000000000000", "3", "test", installation_config=config)
            for name in PAGES:
                html = (out / "public" / name).read_text()
                header = html.split('<header class="sitebar">', 1)[1].split('</header>', 1)[0]
                with self.subTest(name=name):
                    self.assertIn("Copy Desk", header)
                    self.assertIn("Operated by Example &amp; Co.", header)
                    self.assertIn("Synthesis Story Review", header)
                    self.assertIn('href="LICENSE"', header)
            self.assertFalse((out / "public/installation.json").exists())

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
            for module in ("reporting-intake.mjs", "reporting-sources.mjs", "draft-links.mjs"):
                self.assertTrue((public / module).is_file(), module)
                self.assertTrue(reaches_container(module), module)
            self.assertTrue((out / "reporting-sources.mjs").is_file())
            self.assertTrue(reaches_container("footbridge-reading.mjs"))
            self.assertTrue((public / "library-reading.mjs").is_file())
            self.assertTrue(reaches_container("library-reading.mjs"))
