import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch


CLI = Path(__file__).resolve().parents[1] / "cli" / "story_review.py"
SPEC = importlib.util.spec_from_file_location("slopcheck_intake", CLI)
cli = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cli)

TITLE = "Thursday after six"
PARAGRAPHS = [
    "On Thursday, the library stayed open until nine. The gate recorded 24 entries over three hours.",
    "A reader who left for supper and came back could register twice. The ledger counted entries, not people.",
    "At closing time, the librarian turned the brass key and walked home with her neighbor.",
]
STORY = "\n\n".join([TITLE, *PARAGRAPHS])
ARTICLE = (
    "<article><header><h1>Thursday after <em>six</em></h1></header>"
    f"<p>{PARAGRAPHS[0]}</p><aside><p>Subscribe to our newsletter.</p></aside>"
    f"<p>{PARAGRAPHS[1]}</p><div class='related-stories'><p>Read next: fishing.</p></div>"
    f"<p>{PARAGRAPHS[2]}</p></article>"
)


def page(article=ARTICLE, head=""):
    return f"<!doctype html><html><head>{head}</head><body><nav>Top stories</nav>{article}<footer>Contact us</footer></body></html>"


class Publisher(BaseHTTPRequestHandler):
    def do_GET(self):
        status, content_type, body, extras = self.server.pages[self.path]
        payload = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        for key, value in extras.items():
            self.send_header(key, value)
        if "Content-Length" not in extras:
            self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass


class CommandLineArticleIntake(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Publisher)
        cls.url = "http://127.0.0.1:%d" % cls.server.server_port
        cls.server.pages = {
            "/story": (200, "text/html; charset=utf-8", page(), {}),
            "/plain": (200, "text/plain", STORY, {}),
            "/text-labeled-html": (200, "text/plain", page(), {}),
            "/redirect": (302, "text/plain", "", {"Location": "/story"}),
            "/declared-story": (200, "text/html", page(ARTICLE.replace("<article>", "<main>").replace("</article>", "</main>"), '<meta property="og:type" content="article">'), {}),
            "/masthead": (200, "text/html", page("<header><h1>City pages</h1></header>" + ARTICLE), {}),
            "/locked": (403, "text/html", page(), {}),
            "/paid": (200, "text/html", page(head='<script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script>'), {}),
            "/wall": (200, "text/html", page(ARTICLE.replace("</article>", "<p>Sign in to continue reading.</p></article>")), {}),
            "/outside-wall": (200, "text/html", page(ARTICLE + '<dialog><a>Sign in</a> to continue reading.</dialog>'), {}),
            "/not-an-article": (200, "text/html", page(ARTICLE.replace("<article>", "<main>").replace("</article>", "</main>")), {}),
            "/list": (200, "text/html", page(ARTICLE + ARTICLE), {}),
            "/next": (200, "text/html", page(head='<link rel="next" href="/part-two">'), {}),
            "/open-article": (200, "text/html", page(ARTICLE.replace("</article>", "")), {}),
            "/teaser": (200, "text/html", page(head='<script type="application/ld+json">{"@type":"NewsArticle","wordCount":900}</script>'), {}),
            "/range": (206, "text/plain", STORY, {"Content-Range": "bytes 0-42/603"}),
            "/short-read": (200, "text/plain", STORY, {"Content-Length": str(len(STORY.encode()) + 25)}),
            "/binary": (200, "application/pdf", "%PDF-1.4", {}),
            "/application": (200, "text/html", page("<div id='root'></div>"), {}),
        }
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def test_installed_entry_previews_an_article_without_model_credentials(self):
        env = {k: v for k, v in os.environ.items() if k not in {"ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY"}}
        run = subprocess.run([sys.executable, str(CLI), "--preview", self.url + "/story"],
                             text=True, capture_output=True, env=env, check=False)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(run.stdout.rstrip("\n"), STORY)

    def test_normal_analysis_receives_exact_visible_article(self):
        with patch.object(cli, "analyze", return_value="review") as reviewer, contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(cli.main(["--api-key", "local-test", self.url + "/story"]), 0)
        self.assertEqual(reviewer.call_args.args[3], STORY)

    def test_plain_files_stdin_and_mislabeled_html(self):
        self.assertEqual(cli.read_input(self.url + "/plain"), STORY)
        self.assertEqual(cli.read_input(self.url + "/text-labeled-html"), STORY)
        self.assertEqual(cli.read_input(self.url + "/redirect"), STORY)
        self.assertEqual(cli.read_input(self.url + "/declared-story"), STORY)
        self.assertEqual(cli.read_input(self.url + "/masthead"), STORY)
        with tempfile.TemporaryDirectory() as folder:
            draft = Path(folder) / "story.txt"
            draft.write_text(STORY, encoding="utf-8")
            self.assertEqual(cli.read_input(str(draft)), STORY)
        with patch("sys.stdin", io.StringIO(STORY)):
            self.assertEqual(cli.read_input("-"), STORY)

    def test_long_usable_article_is_read_to_its_ending(self):
        paragraphs = [f"Paragraph {i}. {PARAGRAPHS[1]}" for i in range(600)]
        story = "<article><h1>Public ledger</h1>" + "".join("<p>%s</p>" % line for line in paragraphs) + "</article>"
        self.server.pages["/long"] = (200, "text/html", page(story), {})
        self.assertEqual(cli.read_input(self.url + "/long"), "\n\n".join(["Public ledger", *paragraphs]))

    def test_restricted_ambiguous_or_incomplete_content_never_reaches_reviewer(self):
        for route in ("locked", "paid", "wall", "outside-wall", "list", "not-an-article", "next", "open-article", "teaser", "range", "short-read", "binary", "application"):
            with self.subTest(route=route), patch.object(cli, "analyze") as reviewer, contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as error:
                self.assertEqual(cli.main(["--api-key", "local-test", self.url + "/" + route]), 2)
                reviewer.assert_not_called()
                self.assertIn("text file", error.getvalue())
                self.assertNotIn("Traceback", error.getvalue())

    def test_download_limit_refuses_instead_of_reviewing_a_prefix(self):
        with patch.object(cli, "ARTICLE_DOWNLOAD_LIMIT", 80), patch.object(cli, "analyze") as reviewer, contextlib.redirect_stderr(io.StringIO()) as error:
            self.assertEqual(cli.main(["--api-key", "local-test", self.url + "/story"]), 2)
            reviewer.assert_not_called()
            self.assertIn("limit", error.getvalue().lower())


if __name__ == "__main__":
    unittest.main()
