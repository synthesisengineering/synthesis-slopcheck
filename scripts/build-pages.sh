#!/bin/bash
set -euo pipefail

if [[ $# -ne 1 || -z "${1:-}" ]]; then
  echo "Usage: bash scripts/build-pages.sh EMPTY_OUTPUT_DIRECTORY" >&2
  exit 2
fi
stage="$1"
if [[ "$stage" != /* ]]; then stage="$PWD/$stage"; fi
SITE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$SITE_ROOT"
WRANGLER="$SITE_ROOT/workers/email-in/node_modules/.bin/wrangler"
if [[ ! -x "$WRANGLER" ]]; then
  echo "Install the site compiler from the repository root with npm ci --prefix workers/email-in." >&2
  exit 1
fi
bash build.sh cloudflare
python3 scripts/prepare_pages.py "$stage"
cd "$stage"
"$WRANGLER" pages functions build functions --outdir "$stage/bundle"
echo "Compiled the public review service in $stage/bundle."
