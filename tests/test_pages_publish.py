"""Exercise the publishing entry point with a recording compiler and no network."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class PagesPublishTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        scripts = self.root / "scripts"
        scripts.mkdir()
        self.publish = scripts / "publish-site.sh"
        shutil.copyfile(ROOT / "scripts/publish-site.sh", self.publish)
        self.build = scripts / "build-pages.sh"
        shutil.copyfile(ROOT / "scripts/build-pages.sh", self.build)
        (self.root / "build.sh").write_text("exit 0\n")
        (scripts / "prepare_pages.py").write_text(
            "import sys\nfrom pathlib import Path\n"
            "(Path(sys.argv[1]) / 'functions').mkdir(parents=True)\n"
        )
        local_bin = self.root / "workers/email-in/node_modules/.bin"
        self.compiler = local_bin / "wrangler"
        local_bin.mkdir(parents=True)
        self.compiler.write_text('#!/bin/sh\nprintf "%s\\n" "$@" >> "$CALLS"\n')
        self.compiler.chmod(0o755)
        # A global installation must never substitute for the tested compiler.
        global_bin = self.root / "bin"
        global_bin.mkdir()
        other = global_bin / "wrangler"
        other.write_text("#!/bin/sh\nexit 31\n")
        other.chmod(0o755)
        self.calls = self.root / "calls"
        self.env = dict(os.environ, TMPDIR=str(self.root), CALLS=str(self.calls),
                        PATH=str(global_bin) + os.pathsep + os.environ["PATH"])

    def invoke(self, script, *args):
        return subprocess.run(["bash", str(script), *args], cwd=self.root, env=self.env,
                              capture_output=True, text=True)

    def test_packager_uses_the_same_resources_across_setting_names(self):
        database_id = "00000000-0000-4000-8000-000000000002"
        values = {"REVIEW_DATABASE_ID": database_id, "DAILY_LIMIT": "37", "SITE_KEY": "fixture-key",
                  "REVIEW_PROVIDER": "openai", "USAGE_SCOPE": "desk"}
        # A fixture npm executable records no network activity during this packaging test.
        npm = self.root / "npm"
        npm.write_text("#!/bin/sh\nexit 0\n")
        npm.chmod(0o755)
        outputs = []
        base_env = {"PATH": str(self.root) + os.pathsep + os.environ["PATH"]}
        for label, prefixes in (("old", ["SLOPCHECK_"]), ("mixed", ["SLOPCHECK_", "STORY_REVIEW_"]),
                                ("new", ["STORY_REVIEW_"])):
            target = self.root / label
            env = {**base_env, **{prefix + key: value for prefix in prefixes for key, value in values.items()}}
            result = subprocess.run([sys.executable, str(ROOT / "scripts/prepare_pages.py"), str(target)],
                                    env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            config = (target / "wrangler.toml").read_text()
            self.assertIn('database_id = "' + database_id + '"', config)
            self.assertIn('STORY_REVIEW_USAGE_SCOPE = "desk"', config)
            self.assertIn('STORY_REVIEW_DAILY_LIMIT = "37"', config)
            self.assertIn('binding = "STORY_REVIEW_REVIEW_DB"', config)
            self.assertIn('binding = "STORY_REVIEW_KV"', config)
            self.assertTrue((target / "hosting/installation-settings.mjs").is_file())
            outputs.append(config)
        self.assertEqual(len(set(outputs)), 1)
        target = self.root / "conflict"
        env = {**env, "SLOPCHECK_DAILY_LIMIT": "38"}
        conflict = subprocess.run([sys.executable, str(ROOT / "scripts/prepare_pages.py"), str(target)],
                                  env=env, capture_output=True, text=True)
        self.assertNotEqual(conflict.returncode, 0)
        self.assertIn("Conflicting installation settings", conflict.stderr)
        self.assertFalse(target.exists())

    def test_local_build_never_calls_publish(self):
        result = self.invoke(self.build, "review bundle")
        self.assertEqual(result.returncode, 0, result.stderr)
        args = self.calls.read_text().splitlines()
        self.assertEqual(args[:-1], ["pages", "functions", "build", "functions", "--outdir"])
        self.assertEqual(Path(args[-1]).resolve(), (self.root / "review bundle/bundle").resolve())

    def test_publish_uses_the_installed_compiler(self):
        result = self.invoke(self.publish)
        self.assertEqual(result.returncode, 0, result.stderr)
        args = self.calls.read_text().splitlines()
        self.assertEqual(args[:5], ["pages", "functions", "build", "functions", "--outdir"])
        self.assertEqual(args[6:],
                         ["pages", "deploy", "public", "--project-name=slopcheck", "--branch=main"])

    def test_unrecognized_argument_stops_before_publication(self):
        result = self.invoke(self.publish, "--check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_missing_compiler_explains_installation(self):
        self.compiler.unlink()
        result = self.invoke(self.build, "preview")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("npm ci --prefix workers/email-in", result.stderr)
        self.assertFalse(self.calls.exists())
