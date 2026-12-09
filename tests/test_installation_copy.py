"""Static installation-surface checks; no network, providers or installation."""
from pathlib import Path
import json
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
PUBLISHED = (
    "brew install synthesisengineering/tap/synthesis-story-review",
    "npm install -g @synthesiswork/story-review",
    "bun add -g @synthesiswork/story-review",
    "curl -fsSL https://github.com/synthesisengineering/synthesis-story-review/releases/latest/download/install.sh | sh",
)
# Shown until 2026-10-30, when the retired 4.x synthesis core was removed from the tool.
RETIRED = ("dormant", "--profile", "Agent Prompt", "slopcheck setup", "slopcheck synthesis", "stage-core",
           "data-install-guide", "installation.js")


class InstallationCopyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (ROOT / "index.html").read_text()
        cls.section = cls.html.split("<!-- synthesis-installation:start -->")[1].split("<!-- synthesis-installation:end -->")[0]

    def test_name_and_old_identity_at_every_public_entry(self):
        for page in ROOT.glob("*.html"):
            with self.subTest(page=page.name):
                html = page.read_text()
                self.assertIn("Synthesis Story Review", re.search(r"<title>(.*?)</title>", html).group(1))
                nav = re.search(r'<nav[^>]*>(.*?)</nav>', html, re.S).group(1)
                self.assertIn("<!-- installation-name -->Synthesis Story Review", nav)
                self.assertIn("formerly SlopCheck", nav)
        self.assertIn('id="formerly-slopcheck"', (ROOT / "faq.html").read_text())
        self.assertIn("published", self.html.split('class="editor-deck">')[1].split("</p>")[0])

    def test_public_links_and_extension_permissions_agree(self):
        origin = "https://storyreview.synthesiswork.org"
        manifest = json.loads((ROOT / "extensions/chrome/manifest.json").read_text())
        self.assertEqual(manifest["host_permissions"], [origin + "/*"])
        self.assertEqual(manifest["name"], "Synthesis Story Review")
        self.assertIn(origin + "/", (ROOT / "extensions/chrome/capture.mjs").read_text())
        package = json.loads((ROOT / "packages/npm/package.json").read_text())
        self.assertEqual(package["name"], "@synthesiswork/story-review")
        self.assertEqual(package["homepage"].rstrip("/"), origin)
        self.assertIn(origin + "/", (ROOT / "scripts/build_distribution.py").read_text())
        self.assertIn('TITLE = "Synthesis Story Review"', (ROOT / "scripts/cut_release.py").read_text())

    def test_page_shows_every_published_command(self):
        for command in PUBLISHED:
            self.assertIn(command, self.section)
        self.assertIn("synthesis-story-review --list-models", self.section)
        self.assertIn("https://synthesiswork.org/download/", self.section)

    def test_readmes_show_the_same_commands(self):
        for name in ("README.md", "cli/README.md"):
            text = (ROOT / name).read_text()
            for command in PUBLISHED:
                self.assertIn(command, text, name)

    def test_nothing_from_the_retired_installer_remains(self):
        for name in ("index.html", "README.md", "cli/README.md", "packages/npm/README.md", "packages/brew/README.md",
                     "packages/npm/PUBLISHING.md", "build.sh", "scripts/publish-site.sh"):
            text = (ROOT / name).read_text()
            for term in RETIRED:
                self.assertNotIn(term, text, f"{name} shows {term!r}")

    def test_commands_keep_cdn_obfuscation_exclusions(self):
        commands = re.findall(r"<pre\b[^>]*>.*?</pre>", self.section, re.S)
        protected = re.findall(r"<!--email_off-->(<pre\b[^>]*>.*?</pre>)<!--/email_off-->", self.section, re.S)
        self.assertEqual(len(commands), len(PUBLISHED))
        self.assertEqual(protected, commands)

    def test_browser_directions_name_the_actions_the_extension_installs(self):
        background = (ROOT / "extensions/chrome/background.js").read_text()
        guide = (ROOT / "extensions/chrome/README.md").read_text()
        actions = dict(re.findall(r'id:"(slopcheck-(?:page|selection))",title:"([^"]+)"', background))
        self.assertEqual(set(actions), {"slopcheck-page", "slopcheck-selection"})
        for title in actions.values():
            self.assertIn(f"**{title}**", guide)
        self.assertIn(actions["slopcheck-selection"], self.html)

    def test_chat_instructions_link_opens_a_self_contained_editorial_request(self):
        guide = (ROOT / "platforms/claude-project.md").read_text()
        self.assertIn("platforms/claude-project.md#instructions-to-copy", self.html)
        self.assertIn("## Instructions to copy", guide)
        prompt = guide.split("## Instructions to copy", 1)[1].split("```text", 1)[1].split("```", 1)[0]
        for label in ("Reader value", "Contribution", "Specificity", "Clarity", "Engagement"):
            self.assertIn(label + ":", prompt)
        self.assertIn("quote the draft's exact words", prompt)
        self.assertIn("Give factual claims a separate section", prompt)
        for band in ("Limited 0–39", "Developing 40–59", "Mixed 60–74", "Strong 75–89", "Standout 90–100"):
            self.assertIn(band, prompt)
        self.assertIn("divide by five", prompt)
        self.assertIn("leave the story average unavailable", prompt)
        self.assertIn("including ties", prompt)

    def test_chatgpt_route_works_in_an_ordinary_account(self):
        guide = (ROOT / "platforms/gpt-store.md").read_text()
        route = self.html.split("<strong>ChatGPT.</strong>", 1)[1].split("</li>", 1)[0]
        self.assertIn("platforms/gpt-store.md#try-a-complete-story", route)
        self.assertIn("## Try a complete story", guide)
        self.assertIn("(claude-project.md#instructions-to-copy)", guide)
        for public_directions in (route, guide):
            self.assertNotIn("chatgpt.com/g/g-", public_directions)
            self.assertNotIn("chatgpt.com/plugins/plugin_", public_directions)

    def test_npm_package_version_is_the_cli_user_agent_version(self):
        version = json.loads((ROOT / "packages/npm/package.json").read_text())["version"]
        self.assertIn(f'"synthesis-story-review/{version}"', (ROOT / "cli/story_review.py").read_text())


if __name__ == "__main__":
    unittest.main()
