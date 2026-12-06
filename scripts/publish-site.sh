#!/bin/bash
set -euo pipefail
mode="${1:-}"
if [[ $# -gt 1 || ( $# -eq 1 && "$mode" != --check ) ]]; then
  echo "Usage: bash scripts/publish-site.sh [--check]" >&2
  exit 2
fi
SITE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$SITE_ROOT"
WRANGLER="$SITE_ROOT/workers/email-in/node_modules/.bin/wrangler"
if [[ ! -x "$WRANGLER" ]]; then
  echo "Install the site compiler from the repository root with npm ci --prefix workers/email-in." >&2
  exit 1
fi
bash build.sh cloudflare
stage="$(mktemp -d)"
python3 scripts/prepare_pages.py "$stage"
cd "$stage"
if [[ "$mode" == --check ]]; then
  "$WRANGLER" pages functions build functions --outdir "$stage/bundle"
  echo "Compiled the public review service in $stage/bundle."
else
  "$WRANGLER" pages deploy public --project-name=slopcheck --branch=main
fi
