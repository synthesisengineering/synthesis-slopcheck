"""Prepare and render short reports for the self-hosted messaging clients."""
import json
from pathlib import Path
import re


HERE = Path(__file__).resolve().parent


def review_system_prompt():
    instructions = json.loads((HERE / "passage-format.json").read_text(encoding="utf-8"))
    rubric = json.loads((HERE.parent / "editorial-rubric.json").read_text(encoding="utf-8"))
    return "\n".join(instructions) + "\n\n" + json.dumps(rubric, ensure_ascii=False, separators=(",", ":"))


def format_passage_review(raw, draft):
    message = "The reviewer returned an unreadable passage report. Please try the review again."
    if not isinstance(raw, str):
        raise ValueError(message)
    text = re.sub(r"^```(?:json)?\s*\n([\s\S]*?)\n```$", r"\1", raw.strip(), flags=re.I)
    try:
        review = json.loads(text)
    except ValueError:
        raise ValueError(message) from None
    if not isinstance(review, dict) or "change" not in review or "keep" not in review or not isinstance(review.get("checks"), list):
        raise ValueError(message)

    def passage(item, field):
        if not isinstance(item, dict):
            return ""
        quote, advice = item.get("quote"), item.get(field)
        if not isinstance(quote, str) or not quote.strip() or quote not in draft or not isinstance(advice, str) or not advice.strip():
            return ""
        return f"“{quote}”\n{advice.strip()}"

    checks = [passage(item, "question") for item in review["checks"]]
    linked_checks = [check for check in checks if check]
    if len(linked_checks) != len(checks):
        linked_checks.append("A returned question could not be linked to the submitted words.")
    return "\n".join([
        "What to change", passage(review["change"], "advice") or "No passage-backed change was returned.", "",
        "What to keep", passage(review["keep"], "advice") or "No passage-backed detail to keep was returned.", "",
        "What still needs checking", "No separate reporting record was supplied.",
        "\n\n".join(linked_checks) or "The reviewer singled out no specific claim for checking.",
    ])
