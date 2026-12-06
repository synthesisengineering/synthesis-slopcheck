"""Exercise the publishing entry point with a recording compiler and no network."""
import os
from pathlib import Path
import shutil
import subprocess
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
        (self.root / "build.sh").write_text("exit 0\n")
        (scripts / "prepare_pages.py").write_text(
            "import sys\nfrom pathlib import Path\n"
            "(Path(sys.argv[1]) / 'functions').mkdir()\n"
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

    def invoke(self, *args):
        return subprocess.run(["bash", str(self.publish), *args], env=self.env,
                              capture_output=True, text=True)

    def test_check_only_compiles_functions(self):
        result = self.invoke("--check")
        self.assertEqual(result.returncode, 0, result.stderr)
        args = self.calls.read_text().splitlines()
        self.assertEqual(args[:-1], ["pages", "functions", "build", "functions", "--outdir"])
        self.assertEqual(len(args), 6)

    def test_publish_uses_the_installed_compiler(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls.read_text().splitlines(),
                         ["pages", "deploy", "public", "--project-name=slopcheck", "--branch=main"])

    def test_unrecognized_argument_stops_before_publication(self):
        result = self.invoke("--chek")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Usage:", result.stderr)
        self.assertFalse(self.calls.exists())

    def test_missing_compiler_explains_installation(self):
        self.compiler.unlink()
        result = self.invoke("--check")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("npm ci --prefix workers/email-in", result.stderr)
        self.assertFalse(self.calls.exists())
