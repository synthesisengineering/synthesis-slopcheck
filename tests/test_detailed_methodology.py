"""The browser’s optional Detailed analysis must load the published criteria it selects."""
import json
from pathlib import Path
import subprocess
import unittest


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
