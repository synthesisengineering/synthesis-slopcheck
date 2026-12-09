"""Copy this release's editorial rubric into the single-file Python distribution."""
import argparse
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
START = "# BEGIN bundled editorial rubric\n"
END = "# END bundled editorial rubric\n"


def bundled_cli():
    data = (ROOT / "editorial-rubric.json").read_bytes()
    rubric = json.loads(data)
    canonical = json.dumps(rubric, ensure_ascii=False, indent=2) + "\n"
    if data != canonical.encode("utf-8") or rubric["schema"] != "synthesis-editorial-rubric/1":
        raise ValueError("Expected UTF-8 editorial rubric v1 with two-space indentation and a final newline.")
    if '"""' in canonical:
        raise ValueError("The new rubric cannot be embedded as a raw Python string.")
    cli = ROOT / "cli/story_review.py"
    original = cli.read_text(encoding="utf-8")
    if original.count(START) != 1 or original.count(END) != 1:
        raise ValueError("Expected one marked editorial rubric in the portable CLI.")
    before, old = original.split(START)
    _, after = old.split(END)
    replacement = 'RUBRIC_TEXT = r"""' + canonical + '"""\n'
    return cli, before + START + replacement + END + after


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    path, expected = bundled_cli()
    if args.check:
        if path.read_bytes() != expected.encode("utf-8"):
            parser.exit(1, "The portable CLI needs the current editorial rubric. Run this script to update it.\n")
    else:
        path.write_bytes(expected.encode("utf-8"))
