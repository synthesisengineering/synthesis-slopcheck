#!/bin/bash
set -euo pipefail
SITE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$SITE_ROOT"
bash build.sh cloudflare
WRANGLER="$(command -v wrangler || true)"
if [[ -z "$WRANGLER" ]]; then WRANGLER="$SITE_ROOT/workers/email-in/node_modules/.bin/wrangler"; fi
if [[ ! -x "$WRANGLER" ]]; then echo "Install the repository's Wrangler development dependency." >&2; exit 1; fi
stage="$(mktemp -d)"
python3 scripts/prepare_pages.py "$stage"
cd "$stage"
"$WRANGLER" pages deploy public --project-name=slopcheck --branch=main
