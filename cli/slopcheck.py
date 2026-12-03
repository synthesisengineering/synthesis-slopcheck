#!/usr/bin/env python3
"""slopcheck CLI: command-line slop detection.

Applies the synthesis-engineering open-source slop detection methodology to
a piece of text and prints a structured analysis. BYOK (bring your own key).

Usage:
    # Analyze a file
    python3 cli/slopcheck.py article.md

    # Analyze from stdin
    cat article.md | python3 cli/slopcheck.py

    # Inspect the article text from a URL before sending it to a reviewer
    python3 cli/slopcheck.py --preview https://example.com/article

    # Analyze a published article or plain-text URL
    python3 cli/slopcheck.py https://example.com/article

    # Choose provider and model
    python3 cli/slopcheck.py --provider anthropic --model claude-fable-5-2 article.md
    python3 cli/slopcheck.py --provider openai --model gpt-6.2-sol article.md
    python3 cli/slopcheck.py --provider google --model gemini-4-hydrogen article.md

    # Override the API key (default: read from env vars ANTHROPIC_API_KEY,
    # OPENAI_API_KEY, or GOOGLE_API_KEY based on provider)
    python3 cli/slopcheck.py --api-key sk-ant-... article.md

    # Choose detector mode
    python3 cli/slopcheck.py --mode full-response article.md   # default: artifact
    python3 cli/slopcheck.py --mode artifact article.md

    # Save output to file
    python3 cli/slopcheck.py article.md --output analysis.md

Requires Python 3.9 or later and only the Python standard library.
No build step or global command is created; run from the repository root.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from typing import Optional

MANIFEST_URL = (
    "https://raw.githubusercontent.com/synthesisengineering/synthesis-skills/"
    "main/tools/slop-detection/manifest.md"
)


# ---------- Model catalog (mirrors engines.yaml; see synthesis-slopcheck/providers.js) ----------

PROVIDERS = {
    "openai": {
        "name": "OpenAI",
        "models": [
            {"id": "gpt-6.2-astra", "label": "GPT-6.2 Astra", "context_limit": 922000},
            {"id": "gpt-6.2-sol", "label": "GPT-6.2 Sol", "context_limit": 922000},
            {"id": "gpt-6.1-terra", "label": "GPT-6.1 Terra", "context_limit": 922000},
            {"id": "gpt-6-luna", "label": "GPT-6 Luna", "context_limit": 922000},
        ],
        "default_model": "gpt-6.2-sol",
        "env_var": "OPENAI_API_KEY",
    },
    "anthropic": {
        "name": "Anthropic",
        "models": [
            {"id": "claude-fable-5-2", "label": "Claude Fable 5.2", "context_limit": 1000000},
            {"id": "claude-opus-5-5", "label": "Claude Opus 5.5", "context_limit": 1000000},
            {"id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "context_limit": 1000000},
            {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "context_limit": 1000000},
        ],
        "default_model": "claude-sonnet-5-5",
        "env_var": "ANTHROPIC_API_KEY",
    },
    "google": {
        "name": "Google",
        "models": [
            {"id": "gemini-4-carbon", "label": "Gemini 4 Carbon", "context_limit": 1048576},
            {"id": "gemini-4-neon", "label": "Gemini 4 Neon", "context_limit": 1048576},
            {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "context_limit": 1048576},
            {"id": "gemini-3.5-flash-lite", "label": "Gemini 3.5 Flash Lite", "context_limit": 1048576},
        ],
        "default_model": "gemini-4-hydrogen",
        "env_var": "GOOGLE_API_KEY",
    },
}


# ---------- Network and skill loading ----------


def fetch_text(url: str) -> str:
    """Fetch a URL and return the body as text."""
    req = urllib.request.Request(url, headers={"User-Agent": "slopcheck-cli/0.2.0"})
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read().decode("utf-8")


def load_all_skill_files() -> dict[str, str]:
    """Fetch the manifest from GitHub, then fetch every skill URL it lists."""
    eprint("Fetching skill manifest from GitHub...")
    manifest_text = fetch_text(MANIFEST_URL)
    urls = extract_skill_urls(manifest_text)
    eprint(f"Fetching {len(urls)} skill files...")
    skills = {}
    for url in urls:
        text = fetch_text(url)
        relative = relative_path_from_url(url)
        skills[relative] = text
    return skills


def extract_skill_urls(manifest_text: str) -> list[str]:
    import re

    pattern = re.compile(
        r"https://raw\.githubusercontent\.com/synthesisengineering/synthesis-skills/[^\s)]+\.md"
    )
    seen = set()
    ordered = []
    for url in pattern.findall(manifest_text):
        if url not in seen:
            seen.add(url)
            ordered.append(url)
    return ordered


def relative_path_from_url(url: str) -> str:
    import re

    match = re.search(r"/main/(.+)$", url)
    return match.group(1) if match else url


# ---------- Token estimation ----------


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


# ---------- Provider adapters ----------


def call_anthropic(
    api_key: str, model: str, system_prompt: str, user_prompt: str, max_tokens: int = 8000
) -> str:
    data = {
        "model": model,
        "max_tokens": max_tokens,
        "thinking": {"type": "adaptive"},
        "system": system_prompt,
        "messages": [{"role": "user", "content": user_prompt}],
    }
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(data).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2026-10-21",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=600) as response:
            payload = json.loads(response.read().decode("utf-8"))
        text = "".join(b["text"] for b in payload.get("content", []) if b.get("type") == "text" and b.get("text"))
        if text:
            return text
        raise RuntimeError("Anthropic returned an empty response.")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body)
            message = parsed.get("error", {}).get("message", body)
        except json.JSONDecodeError:
            message = body
        raise RuntimeError(f"Anthropic API error ({e.code}): {message}") from e


def call_openai(
    api_key: str, model: str, system_prompt: str, user_prompt: str, max_tokens: int = 8000
) -> str:
    data = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "max_completion_tokens": max_tokens,
    }
    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=json.dumps(data).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=600) as response:
            payload = json.loads(response.read().decode("utf-8"))
        choices = payload.get("choices") or []
        if choices and "message" in choices[0]:
            return choices[0]["message"].get("content", "")
        raise RuntimeError("OpenAI returned an empty response.")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body)
            message = parsed.get("error", {}).get("message", body)
        except json.JSONDecodeError:
            message = body
        raise RuntimeError(f"OpenAI API error ({e.code}): {message}") from e


def call_google(
    api_key: str, model: str, system_prompt: str, user_prompt: str, max_tokens: int = 8000
) -> str:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent"
    )
    data = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {"maxOutputTokens": max_tokens},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(data).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    try:
        with urllib.request.urlopen(req, timeout=600) as response:
            payload = json.loads(response.read().decode("utf-8"))
        candidates = payload.get("candidates") or []
        if candidates and "content" in candidates[0]:
            parts = candidates[0]["content"].get("parts") or []
            text = "".join(p["text"] for p in parts if p.get("text") and not p.get("thought"))
            if text:
                return text
        raise RuntimeError("Google returned an empty response.")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body)
            message = parsed.get("error", {}).get("message", body)
        except json.JSONDecodeError:
            message = body
        raise RuntimeError(f"Google API error ({e.code}): {message}") from e


PROVIDER_CALL = {
    "anthropic": call_anthropic,
    "openai": call_openai,
    "google": call_google,
}


# ---------- Orchestrator (single-pass and multi-pass strategies) ----------


def assemble_skill_content(skill_files: dict[str, str], paths: list[str], *, expand_parts: bool = True) -> str:
    # A reference index can list its detailed criteria in sibling Markdown files.
    # Only use part links in those lists. A citation in prose is a cross-reference.
    import re

    parts = r"^- (?:Part \d+, )?\[[^\]\n]+\]\(([\w-]+\.md)\):"
    selected = {}

    def include(path: str) -> str:
        text = skill_files.get(path)
        if not text or not text.strip():
            raise ValueError(f"The methodology is missing {path}. Reload the published rubric before review.")
        selected[path] = text
        return text

    for path in paths:
        text = include(path)
        if expand_parts and "/references/" in path:
            for name in re.findall(parts, text, re.MULTILINE):
                include(path.rsplit("/", 1)[0] + "/" + name)
    return "\n".join(f"\n\n# ===== SKILL FILE: {path} =====\n\n{text}" for path, text in selected.items())


def build_single_pass_system_prompt(skill_content: str) -> str:
    return (
        "You are an editorial analyst applying the synthesis engineering open-source slop "
        "detection methodology. The full methodology is below. Read it carefully before "
        "analyzing the user's content.\n\n"
        "Detect SLOP, not AI provenance alone. High-quality AI-collaborated content can be "
        "excellent; styled empty human content is slop. Your analysis targets quality, not "
        "provenance. The two axes (AI-provenance and slop-independence) are reported "
        "separately; do not collapse them.\n\n"
        "Honor the methodology's calibration discipline: ESL safe-harbor (do not flag uniform "
        "paragraph length + restricted vocabulary + heavy transitions as AI unless a "
        "register-specific AI marker is also present); zone-conditional detection (apply "
        "patterns per the requested detector mode); per-family base-rate weighting (em-dash "
        "density signal is HIGH for Claude, LOW for GPT-5.1+ and Llama).\n\n"
        "Apply the methodology faithfully. Do not invent patterns. Where evidence is thin, "
        "say so. Use zero em-dashes in your output (criterion A3-SS-001 of the methodology).\n\n"
        "=== METHODOLOGY (skill files) ===\n"
        f"{skill_content}\n"
        "=== END METHODOLOGY ==="
    )


def build_user_prompt(user_content: str, mode: str) -> str:
    if mode == "artifact":
        mode_line = (
            "Detector mode: artifact mode. The user is providing only the produced artifact, "
            "not a chat transcript. Apply BODY-PERSISTENT, HYBRID, and MID-BODY-INSERT "
            "patterns. Skip WRAPPER-OPENER and WRAPPER-CLOSER patterns."
        )
    else:
        mode_line = (
            "Detector mode: full-response mode. The user is providing a full LLM response "
            "including the conversational wrapper. Apply all patterns including wrapper-zone "
            "patterns."
        )
    return (
        "Apply the synthesis engineering slop detection methodology to the content below.\n\n"
        f"{mode_line}\n\n"
        "Produce a structured analysis in this format:\n\n"
        "## AI-provenance signals (Axis 1)\n"
        "List high-signal patterns triggered with short quoted snippets (under 20 words each). "
        "Family attribution if discernible. Apply ESL safe-harbor. Conclude with provenance "
        "confidence rating: Strong AI / Likely AI / Mixed / Likely human / Strong human.\n\n"
        "## Slop-independence (Axis 2)\n"
        "Apply the 5-minute A2 substance-and-depth editorial workflow on three sample "
        "paragraphs. Conclude with slop verdict: Substantive / Mostly substantive / Mixed / "
        "Slop-leaning / Heavy slop.\n\n"
        "## Pattern catalog highlights\n"
        "Most informative A3 criteria and B2 combined-signal fingerprints.\n\n"
        "## Fact-check items\n"
        "Only if content has citations, quotes, or named studies.\n\n"
        "## Top revision recommendations\n"
        "3 to 5 specific, line-anchored changes.\n\n"
        "## Overall verdict\n"
        "One paragraph synthesizing the two axes.\n\n"
        "Here is the user's content:\n\n"
        f"{user_content}"
    )


def get_context_limit(provider: str, model: str) -> int:
    p = PROVIDERS.get(provider)
    if not p:
        return 100000
    for m in p["models"]:
        if m["id"] == model:
            return m["context_limit"]
    return 100000


def run_single_pass(
    provider: str,
    model: str,
    api_key: str,
    skill_files: dict[str, str],
    user_content: str,
    mode: str,
    max_tokens: int = 8000,
) -> str:
    """Single-pass: include all skill content in one API call."""
    all_skills = assemble_skill_content(skill_files, list(skill_files), expand_parts=False)
    system_prompt = build_single_pass_system_prompt(all_skills)
    user_prompt = build_user_prompt(user_content, mode)
    return PROVIDER_CALL[provider](api_key, model, system_prompt, user_prompt, max_tokens)


# ---------- Multi-pass strategy ----------

MULTI_PASS_DEFINITIONS = [
    {
        "id": "A1",
        "name": "AI-provenance signals (model-family fingerprinting)",
        "skill_files": [
            "skills/synthesis-content-quality/SKILL.md",
            "skills/synthesis-content-quality/references/model-family-fingerprints.md",
            "skills/synthesis-content-quality/references/historical-patterns.md",
        ],
        "instruction": (
            "Identify AI-provenance signals in the user's content. Apply the v4.0 A1 model-family "
            "fingerprinting patterns from the skill files. Output: patterns triggered with quoted "
            "evidence (under 20 words per quote), family attribution, ESL safe-harbor check, "
            "provenance confidence rating. Use zero em-dashes."
        ),
    },
    {
        "id": "A2",
        "name": "Substance and depth (slop-independence)",
        "skill_files": [
            "skills/synthesis-content-quality/SKILL.md",
            "skills/synthesis-content-quality/references/substance-and-depth.md",
            "skills/synthesis-writing-pitfalls/SKILL.md",
            "skills/synthesis-writing-craft/SKILL.md",
            "skills/synthesis-writing-pitfalls/references/detailed-pitfalls.md",
        ],
        "instruction": (
            "Apply the 5-minute A2 substance-and-depth editorial workflow. Sample three "
            "paragraphs (strongest, average, weakest). Score deletion test, specificity, "
            "load-bearing claims, novelty, generic insight, pseudo-profundity, "
            "survey-without-claim. Slop verdict. Use zero em-dashes."
        ),
    },
    {
        "id": "A3-B2",
        "name": "Pattern catalog and combined-signal fingerprints",
        "skill_files": [
            "skills/synthesis-content-quality/SKILL.md",
            "skills/synthesis-content-quality/references/detailed-criteria.md",
            "skills/synthesis-content-quality/references/combined-signal-fingerprints.md",
            "skills/synthesis-content-quality/references/calibration-tables.md",
        ],
        "instruction": (
            "Scan the user's content against the 76 A3 criteria and 86 B2 combined-signal "
            "fingerprints. List triggered criteria with quoted evidence. List triggered "
            "B2 combos. Apply B3 calibration with per-family weighting. Use zero em-dashes."
        ),
    },
]

SYNTHESIS_PASS = {
    "id": "synthesis",
    "name": "Synthesis (final user-facing analysis)",
    "skill_files": [
        "skills/synthesis-content-quality/SKILL.md",
        "skills/synthesis-fact-checking/SKILL.md",
        "skills/synthesis-writing-pitfalls/SKILL.md",
        "skills/synthesis-writing-craft/SKILL.md",
        "skills/synthesis-clean-text/SKILL.md",
    ],
}


def needs_fact_check_pass(content: str) -> bool:
    import re

    indicators = [
        r"\([A-Z][a-z]+(?:\s+(?:et\s+al\.|and\s+[A-Z][a-z]+))?,\s*\d{4}\)",
        r"https?://",
        r"doi:?\s*10\.",
        r"arxiv[:.\s]\s*\d{4}\.\d+",
        r'"[^"]{20,}"',
        r"according to",
        r"studies show",
        r"research(?:\s+by|\s+from|\s+indicates)",
    ]
    text = content.lower()
    for pat in indicators:
        if re.search(pat, text, flags=re.IGNORECASE):
            return True
    return False


FACT_CHECK_PASS = {
    "id": "C1",
    "name": "Fact-checking (per-family hallucination signatures and C1 protocols)",
    "skill_files": [
        "skills/synthesis-fact-checking/SKILL.md",
        "skills/synthesis-fact-checking/references/detailed-protocols.md",
        "skills/synthesis-fact-checking/references/per-family-hallucination-signatures.md",
        "skills/synthesis-fact-checking/references/citation-laundering-detection.md",
    ],
    "instruction": (
        "Apply v2.0 fact-checking methodology. Per-family hallucination signature check "
        "(Claude DOI, GPT URL, Gemini vague attribution, DeepSeek language-mixing, Llama "
        "long-context, Grok tweet). C1 protocols (nested attribution, paraphrase drift, "
        "composite quotes, position-shifting, source-translation drift, URL rot vs "
        "hallucination, AI-generated synthetic sources, citation laundering chains). "
        "List verifiability findings with quoted evidence. Use zero em-dashes."
    ),
}


def run_multi_pass(
    provider: str,
    model: str,
    api_key: str,
    skill_files: dict[str, str],
    user_content: str,
    mode: str,
) -> str:
    """Multi-pass: run each analytical pass with its skill subset, then synthesize."""
    passes = list(MULTI_PASS_DEFINITIONS)
    if needs_fact_check_pass(user_content):
        passes.append(FACT_CHECK_PASS)

    materials = {p["id"]: assemble_skill_content(skill_files, p["skill_files"])
                 for p in passes + [SYNTHESIS_PASS]}
    findings: dict[str, str] = {}
    total = len(passes) + 1

    for i, p in enumerate(passes, start=1):
        eprint(f"Pass {i} of {total}: {p['name']}")
        skill_content = materials[p["id"]]
        system_prompt = (
            "You are an editorial analyst applying one analytical pass of the synthesis "
            "engineering slop detection methodology. The relevant skill files for this pass "
            "are below. Apply them to the user's content. Use zero em-dashes.\n\n"
            "=== SKILL FILES FOR THIS PASS ===\n"
            f"{skill_content}\n"
            "=== END SKILL FILES ==="
        )
        user_prompt = (
            f"{p['instruction']}\n\n"
            "Here is the user's content:\n\n"
            f"{user_content}"
        )
        findings[p["id"]] = PROVIDER_CALL[provider](
            api_key, model, system_prompt, user_prompt, max_tokens=4000
        )

    eprint(f"Pass {total} of {total}: {SYNTHESIS_PASS['name']}")
    skill_content = materials[SYNTHESIS_PASS["id"]]
    findings_block = "\n\n".join(
        f"## Findings from pass {pid}\n\n{text}" for pid, text in findings.items()
    )
    mode_line = "artifact mode" if mode == "artifact" else "full-response mode"
    system_prompt = (
        "You are the synthesis pass of a multi-pass slop detection analysis. Previous "
        "analytical passes produced findings; your job is to synthesize them into the "
        "final user-facing analysis. The methodology SKILL.md files are below for framing. "
        "Use zero em-dashes. Apply two-axis discipline: AI-provenance and slop-independence "
        "are reported separately.\n\n"
        "=== METHODOLOGY (SKILL.md framing) ===\n"
        f"{skill_content}\n"
        "=== END METHODOLOGY ==="
    )
    user_prompt = (
        f"Detector mode for the original analysis: {mode_line}.\n\n"
        "Synthesize the previous-pass findings into the final structured analysis with "
        "sections: AI-provenance signals (Axis 1), Slop-independence (Axis 2), Pattern "
        "catalog highlights, Fact-check items, Top revision recommendations, Overall "
        "verdict. Use zero em-dashes.\n\n"
        "## Previous-pass findings\n\n"
        f"{findings_block}\n\n"
        "## Original user content\n\n"
        f"{user_content}"
    )
    return PROVIDER_CALL[provider](
        api_key, model, system_prompt, user_prompt, max_tokens=8000
    )


# ---------- Strategy selection ----------


def analyze(
    provider: str,
    model: str,
    api_key: str,
    user_content: str,
    mode: str,
) -> str:
    """Pick single-pass or multi-pass based on the model's context limit."""
    skill_files = load_all_skill_files()
    all_skill_chars = sum(len(t) for t in skill_files.values())
    all_skill_tokens = all_skill_chars // 4
    user_tokens = estimate_tokens(user_content)
    overhead = 5000
    response_reserve = 8000
    safety_margin = max(get_context_limit(provider, model) * 0.1, 8000)
    context_limit = get_context_limit(provider, model)

    if all_skill_tokens + user_tokens + overhead + response_reserve + safety_margin <= context_limit:
        eprint(
            f"Strategy: single-pass ({all_skill_tokens:,} skill + {user_tokens:,} content tokens "
            f"fits in {context_limit:,}-token context)"
        )
        return run_single_pass(provider, model, api_key, skill_files, user_content, mode)
    else:
        eprint(
            f"Strategy: multi-pass (full methodology of {all_skill_tokens:,} tokens exceeds "
            f"{context_limit:,}-token context; splitting into analytical passes plus synthesis)"
        )
        return run_multi_pass(provider, model, api_key, skill_files, user_content, mode)


# ---------- I/O ----------


def eprint(*args, **kwargs):
    print(*args, file=sys.stderr, **kwargs)


ARTICLE_DOWNLOAD_LIMIT = 2 * 1024 * 1024
ARTICLE_RECOVERY = "Save the complete article you can read as a text file, then run slopcheck on that file."
ACCESS_NOTICE = re.compile(
    r"\b(?:sign in|log in|subscribe|register|unlock (?:access|this article))\s+"
    r"(?:for (?:full )?access|to (?:continue|keep|finish) reading|to read (?:the |this )?(?:full |rest of the )?(?:article|story))"
    r"|\bto (?:continue reading|read the full (?:article|story)),?\s+(?:please )?(?:sign in|log in|subscribe|register)",
    re.IGNORECASE,
)


class ArticleInputError(ValueError):
    """The URL did not provide a complete, readable draft."""


class PublisherArticle(HTMLParser):
    """Read visible blocks from one explicitly marked story in a publisher's page."""

    void = set("area base br col embed hr img input link meta param source track wbr".split())
    skip = set("aside audio button dialog embed footer form iframe nav noscript script style template video".split())
    block = set("article blockquote br dd div dl dt figure figcaption h1 h2 h3 h4 h5 h6 header hr li ol p pre section table tr ul".split())
    furniture = re.compile(r"(?:^|[\s_-])(?:ad|ads|advertisement|breadcrumb|menu|newsletter|promo|recommended|related|share|sharing|social)(?:$|[\s_-])", re.I)

    def __init__(self, use_main=False):
        super().__init__(convert_charrefs=True)
        self.use_main = use_main
        self.stack = []
        self.lines = []
        self.fragments = []
        self.page_words = []
        self.includes_title = False
        self.declared_article = False
        self.title = ""
        self.metadata = None
        self.word_count = 0
        self.paragraphs = 0
        self.roots = 0
        self.closed_root = False
        self.restricted = False
        self.continued = False

    def flush(self):
        line = " ".join("".join(self.fragments).split())
        if line:
            self.lines.append(line)
        self.fragments.clear()

    def handle_starttag(self, tag, attributes):
        attrs = {k: v or "" for k, v in attributes}
        parent_hidden, in_article = self.stack[-1][1:3] if self.stack else (False, False)
        if tag == "script" and attrs.get("type", "").lower().strip() == "application/ld+json":
            self.metadata = []
        if tag == "meta":
            prop = (attrs.get("property") or attrs.get("name") or "").lower()
            if prop == "og:title" and not self.title:
                self.title = " ".join(attrs.get("content", "").split())
            if prop == "og:type" and attrs.get("content", "").lower().strip() == "article":
                self.declared_article = True
            if prop == "article:content_tier" and re.search(r"locked|paid|paywall|subscription", attrs.get("content", ""), re.I):
                self.restricted = True
        if (tag == "link" or (tag == "a" and in_article and not parent_hidden)) and "next" in attrs.get("rel", "").lower().split():
            self.continued = True
        labels = attrs.get("class", "") + " " + attrs.get("id", "")
        if not parent_hidden and re.search(r"(?:^|[\s_-])(?:paywall|regwall|subscription-wall)(?:$|[\s_-])", labels, re.I):
            self.restricted = True
        hidden = (parent_hidden or tag in self.skip or "hidden" in attrs or
                  attrs.get("aria-hidden", "").lower() == "true" or self.furniture.search(labels) is not None or
                  re.search(r"(?:display\s*:\s*none|visibility\s*:\s*hidden)", attrs.get("style", ""), re.I) is not None)
        marked = tag == ("main" if self.use_main else "article") or "articleBody" in attrs.get("itemprop", "").split()
        root = marked and not hidden and not in_article
        if root or (tag == "article" and in_article and not hidden):
            self.roots += 1
        scoped = in_article or root
        if scoped and not hidden and tag in self.block:
            self.flush()
            if tag == "p":
                self.paragraphs += 1
            if tag == "h1":
                self.includes_title = True
        if tag not in self.void:
            if len(self.stack) >= 256:
                raise ArticleInputError("The page is too deeply nested to read reliably.")
            self.stack.append((tag, hidden, scoped, root))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.void:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag == "script" and self.metadata is not None:
            try:
                self.read_metadata(json.loads("".join(self.metadata)))
            except (ValueError, RecursionError):
                pass
            self.metadata = None
        for i in range(len(self.stack) - 1, -1, -1):
            name, hidden, scoped, root = self.stack[i]
            if name == tag:
                if scoped and not hidden and tag in self.block:
                    self.flush()
                if root:
                    self.closed_root = True
                del self.stack[i:]
                return

    def read_metadata(self, node):
        if isinstance(node, list):
            for item in node:
                self.read_metadata(item)
        elif isinstance(node, dict):
            kinds = node.get("@type", [])
            if isinstance(kinds, str):
                kinds = [kinds]
            if isinstance(kinds, list) and any(isinstance(k, str) and re.search("Article|Reportage|NewsPosting|BlogPosting", k, re.I) for k in kinds):
                self.declared_article = True
                count = str(node.get("wordCount", ""))
                if re.fullmatch(r"[0-9]{1,8}", count):
                    self.word_count = max(self.word_count, int(count))
            if str(node.get("isAccessibleForFree")).lower() == "false":
                self.restricted = True
            for field in ("@graph", "mainEntity", "hasPart"):
                if field in node:
                    self.read_metadata(node[field])

    def handle_data(self, data):
        if self.metadata is not None:
            self.metadata.append(data)
        if not any(frame[0] in {"head", "script", "style", "template", "noscript"} for frame in self.stack):
            self.page_words.append(data)
        if self.stack and not self.stack[-1][1] and self.stack[-1][2]:
            self.fragments.append(data)

    def article_text(self):
        self.flush()
        if self.restricted or ACCESS_NOTICE.search(" ".join(self.page_words)):
            raise ArticleInputError("The publisher marks this story as access-restricted.")
        if self.continued:
            raise ArticleInputError("The story continues on another page.")
        if self.roots != 1 or not self.closed_root:
            raise ArticleInputError("The page does not identify one complete article.")
        if self.paragraphs < 2 or len(" ".join(self.lines)) < 90:
            raise ArticleInputError("The page supplied only a short passage.")
        if re.search(r"(?:…|\.{3}|(?:read more|continue reading)[.!→]?)\s*$", self.lines[-1], re.I):
            raise ArticleInputError("The page appears to stop at an excerpt.")
        if self.word_count and len(" ".join(self.lines).split()) + 20 < self.word_count * 0.8:
            raise ArticleInputError("The visible text is substantially shorter than the publisher's article word count.")
        if self.title and not self.includes_title and self.title not in self.lines:
            self.lines.insert(0, self.title)
        return "\n\n".join(self.lines)


def article_from_html(text: str) -> str:
    reader = PublisherArticle()
    reader.feed(text)
    reader.close()
    if reader.roots == 0 and reader.declared_article and not reader.restricted:
        reader = PublisherArticle(use_main=True)
        reader.feed(text)
        reader.close()
    return reader.article_text()


def validate_article_url(url: str):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None or parts.password is not None:
        raise ArticleInputError("Provide an HTTP or HTTPS article link without embedded credentials.")


class ArticleRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_article_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_article(url: str) -> str:
    validate_article_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": "SlopCheck article reader", "Accept": "text/html, text/plain, text/markdown, application/xhtml+xml"})
    try:
        with urllib.request.build_opener(ArticleRedirect()).open(request, timeout=30) as response:
            if response.status != 200 or response.headers.get("Content-Range"):
                raise ArticleInputError("The publisher did not return a complete response.")
            kind = response.headers.get_content_type()
            if not response.headers.get("Content-Type") or kind not in {"text/plain", "text/markdown", "text/x-markdown", "text/html", "application/xhtml+xml"}:
                raise ArticleInputError("The link did not return an article or plain text.")
            declared = response.headers.get("Content-Length")
            if declared is not None and not re.fullmatch(r"[0-9]{1,20}", declared):
                raise ArticleInputError("The publisher returned an invalid download length.")
            length = int(declared) if declared is not None else None
            if length is not None and length > ARTICLE_DOWNLOAD_LIMIT:
                raise ArticleInputError("This page exceeds the download limit.")
            body = response.read(ARTICLE_DOWNLOAD_LIMIT + 1)
            if len(body) > ARTICLE_DOWNLOAD_LIMIT:
                raise ArticleInputError("This page exceeds the download limit.")
            if length is not None and len(body) != length:
                raise ArticleInputError("The download ended before the article was complete.")
            if response.headers.get("Content-Encoding", "identity").lower() != "identity":
                raise ArticleInputError("The publisher returned an unsupported text encoding.")
            encoding = response.headers.get_content_charset()
            if not encoding and kind in {"text/html", "application/xhtml+xml"}:
                meta = re.search(rb"<meta\b[^>]*?\bcharset\s*=\s*['\"]?([\w.-]+)", body[:1024], re.I)
                if meta:
                    encoding = meta.group(1).decode("ascii")
            text = body.decode(encoding or "utf-8-sig")
    except urllib.error.HTTPError as exc:
        exc.close()
        raise ArticleInputError(f"The publisher returned HTTP {exc.code}.") from exc
    except (OSError, http.client.HTTPException, LookupError, UnicodeError) as exc:
        raise ArticleInputError("The complete page could not be downloaded and read.") from exc
    if "\x00" in text:
        raise ArticleInputError("The link did not return readable text.")
    markup = re.match(r"\s*(?:<\?xml\b|<!--|<!doctype\b|<(?:html|head|body|article|main|section|div|p|h[1-6]|a|script|style|nav|form|svg|span|table|ul|ol)\b)", text, re.I)
    if kind in {"text/html", "application/xhtml+xml"} or markup:
        try:
            return article_from_html(text)
        except AssertionError as exc:
            raise ArticleInputError("The publisher returned an unreadable HTML document.") from exc
    if ACCESS_NOTICE.search(text):
        raise ArticleInputError("The publisher asks for access to continue reading.")
    return text


def read_input(source: Optional[str]) -> str:
    """Read content from a file path, URL, or stdin (if source is None or '-')."""
    if source is None or source == "-":
        return sys.stdin.read()
    if source.lower().startswith(("http://", "https://")):
        try:
            return fetch_article(source)
        except ValueError as exc:
            raise ArticleInputError(f"{exc} {ARTICLE_RECOVERY}") from exc
    return Path(source).read_text(encoding="utf-8")


def resolve_api_key(provider: str, override: Optional[str]) -> str:
    if override:
        return override
    env_var = PROVIDERS[provider]["env_var"]
    key = os.environ.get(env_var, "").strip()
    if not key:
        raise SystemExit(
            f"No API key. Set {env_var} environment variable, or pass --api-key."
        )
    return key


# ---------- CLI ----------


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="slopcheck CLI: command-line slop detection for journalists, editors, writers, and readers.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Examples:\n"
            "  python3 cli/slopcheck.py article.md\n"
            "  cat article.md | python3 cli/slopcheck.py\n"
            "  python3 cli/slopcheck.py --preview https://example.com/article -o draft.txt\n"
            "  python3 cli/slopcheck.py https://example.com/article\n"
            "  python3 cli/slopcheck.py --provider anthropic --model claude-fable-5-2 article.md\n"
            "  python3 cli/slopcheck.py --mode full-response chat-transcript.md\n\n"
            "For article links, the CLI reads visible text from a single marked article on the publisher's page.\n"
            "Preview the extracted draft before review. If the site supplies an excerpt or needs a sign-in,\n"
            "save the article you can read as a text file and pass its path to slopcheck.\n\n"
            "Set API keys via env vars: ANTHROPIC_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY.\n"
            "Or pass --api-key on the command line.\n"
        ),
    )
    parser.add_argument(
        "input",
        nargs="?",
        help="File path, URL, or '-' for stdin (default: stdin)",
    )
    parser.add_argument(
        "--provider",
        choices=list(PROVIDERS.keys()),
        default="anthropic",
        help="LLM provider (default: anthropic)",
    )
    parser.add_argument(
        "--model",
        help="Model ID (default: provider's default model)",
    )
    parser.add_argument(
        "--api-key",
        help="API key (default: read from env var)",
    )
    parser.add_argument(
        "--mode",
        choices=["artifact", "full-response"],
        default="artifact",
        help="Detector mode (default: artifact)",
    )
    parser.add_argument(
        "--output", "-o",
        help="Output file path (default: stdout)",
    )
    parser.add_argument(
        "--preview",
        action="store_true",
        help="Show the exact input text without a model call or API key. Use -o to save a copy.",
    )
    parser.add_argument(
        "--list-models",
        action="store_true",
        help="Print the model catalog and exit",
    )
    return parser.parse_args(argv)


def print_model_catalog():
    for provider_id, p in PROVIDERS.items():
        print(f"\n{p['name']} (--provider {provider_id}, env: {p['env_var']}):")
        for m in p["models"]:
            default_marker = " (default)" if m["id"] == p["default_model"] else ""
            ctx = m["context_limit"]
            ctx_str = f"{ctx // 1000}K" if ctx < 1000000 else f"{ctx // 1000000}M"
            print(f"  {m['id']}: {m['label']} [{ctx_str} context]{default_marker}")


def main(argv: list[str] | None = None) -> int:
    argv = argv if argv is not None else sys.argv[1:]
    args = parse_args(argv)

    if args.list_models:
        print_model_catalog()
        return 0

    model = args.model or PROVIDERS[args.provider]["default_model"]
    if not any(m["id"] == model for m in PROVIDERS[args.provider]["models"]):
        eprint(f"Unknown model '{model}' for provider '{args.provider}'.")
        eprint("Run 'python3 cli/slopcheck.py --list-models' to see available models.")
        return 2

    try:
        user_content = read_input(args.input).strip()
    except (OSError, UnicodeError, ArticleInputError) as exc:
        eprint(f"Could not read the draft. {exc}")
        return 2
    if not user_content:
        eprint("No content provided.")
        return 2
    if args.preview:
        result = user_content
    else:
        api_key = resolve_api_key(args.provider, args.api_key)
        eprint(
            f"Analyzing: provider={args.provider} model={model} mode={args.mode} "
            f"content={len(user_content):,} chars (~{estimate_tokens(user_content):,} tokens)"
        )
        try:
            result = analyze(args.provider, model, api_key, user_content, args.mode)
        except Exception as e:
            eprint(f"Error: {e}")
            return 1

    if args.output:
        Path(args.output).write_text(result, encoding="utf-8")
        eprint(f"{'Draft' if args.preview else 'Analysis'} written to {args.output}")
    else:
        print(result)

    return 0


if __name__ == "__main__":
    sys.exit(main())
