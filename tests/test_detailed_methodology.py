"""The installed CLI and the browser must put the same published criteria into each pass."""
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from cli import slopcheck

ROOT = Path(__file__).resolve().parents[1]
QUALITY = "skills/synthesis-content-quality/"
INDEX = QUALITY + "references/model-family-fingerprints.md"
PART = QUALITY + "references/model-family-fingerprints-1-claude.md"
CONTENT = {
    QUALITY + "SKILL.md": "Question for the editor.",
    INDEX: "- Part 1, [detail](model-family-fingerprints-1-claude.md): editorial examples.",
    PART: "Distinctive test wording from the published part.",
    QUALITY + "references/historical-patterns.md": "A historical note.",
}


class DetailedMethodology(unittest.TestCase):
    def test_cli_pass_receives_real_manifest_keys_and_the_split_reference(self):
        urls = ["https://raw.githubusercontent.com/synthesisengineering/synthesis-skills/main/" + key for key in CONTENT]
        manifest = "\n".join(urls)
        with patch.object(slopcheck, "fetch_text", side_effect=[manifest] + list(CONTENT.values())):
            loaded = slopcheck.load_all_skill_files()
        selected = slopcheck.MULTI_PASS_DEFINITIONS[0]["skill_files"]
        prompt = slopcheck.assemble_skill_content(loaded, selected)
        self.assertIn("Question for the editor.", prompt)
        self.assertEqual(prompt.count(CONTENT[PART]), 1)
        missing = dict(loaded)
        del missing[PART]
        with self.assertRaisesRegex(ValueError, "model-family-fingerprints-1-claude"):
            slopcheck.assemble_skill_content(missing, selected)

    def test_all_passes_name_the_same_material_in_the_browser_and_cli(self):
        code = """
        const fs = require('node:fs'), vm = require('node:vm');
        const context = {window: {}};
        vm.runInNewContext(fs.readFileSync('passes.js', 'utf8'), context);
        const passes = [...context.window.SLOPCHECK_PASSES, context.window.SLOPCHECK_SYNTHESIS_PASS];
        console.log(JSON.stringify(Object.fromEntries(passes.map(p => [p.id, p.skillFiles]))));
        """
        browser = json.loads(subprocess.check_output(["node", "-e", code], cwd=ROOT, text=True))
        passes = slopcheck.MULTI_PASS_DEFINITIONS + [slopcheck.FACT_CHECK_PASS, slopcheck.SYNTHESIS_PASS]
        self.assertEqual(browser, {p["id"]: p["skill_files"] for p in passes})

    def test_browser_pass_uses_the_same_sources_before_contacting_a_reviewer(self):
        program = """
        const fs = require('node:fs');
        const vm = require('node:vm');
        const assert = require('node:assert/strict');
        const files = JSON.parse(fs.readFileSync(0, 'utf8'));
        const window = { SLOPCHECK_PROVIDERS: {} };
        const context = vm.createContext({window, console});
        for (const name of ['passes.js','orchestrator.js'])
          vm.runInContext(fs.readFileSync(name, 'utf8'), context);
        const worker = new window.SLOPCHECK_ORCHESTRATOR_CLASS({
          provider: {}, model: 'fixture', apiKey: '', manifestSkillContent: files
        });
        const pass = window.SLOPCHECK_PASSES[0];
        const contents = worker.assembleSkillContent(pass.skillFiles);
        assert.match(contents, /Question for the editor/);
        assert.equal(contents.split('Distinctive test wording').length, 2);
        delete files['skills/synthesis-content-quality/references/model-family-fingerprints-1-claude.md'];
        assert.throws(() => worker.assembleSkillContent(pass.skillFiles), /model-family-fingerprints-1-claude/);
        """
        result = subprocess.run(["node", "-e", program], cwd=ROOT, text=True, input=json.dumps(CONTENT), capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
