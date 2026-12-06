"""Prepare the standalone Apps Script file from the same sources used by the other clients."""
import argparse
import json
from pathlib import Path
import sys

INTEGRATIONS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INTEGRATIONS))
from passage_review import review_system_prompt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the tracked Apps Script companion")
    args = parser.parse_args()
    target = Path(__file__).with_name("EditorialReview.gs")
    shared = (INTEGRATIONS / "passage-review.cjs").read_text(encoding="utf-8")
    prompt = json.dumps(review_system_prompt(), ensure_ascii=False)
    content = "// Generated from the shared passage format, renderer and editorial rubric.\n" + shared
    content += "\nfunction installationReviewPrompt_() {\n  return " + prompt + ";\n}\n"
    if args.check:
        if target.is_file() and target.read_text(encoding="utf-8") == content:
            return 0
        print("Regenerate the Apps Script editorial review companion.", file=sys.stderr)
        return 1
    target.write_text(content, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
