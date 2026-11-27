#!/bin/zsh
# Deploys this app to Vercel production with the work account's token.
#
# This folder is its own git repo, with the work email as the commit author (set in .git/config). The Vercel
# CLI attaches the latest commit's author to every deploy, and Vercel blocks deploys whose author isn't on the
# team, so this checks the author first instead of letting Vercel email a failure.
#
#   read -s VERCEL_TOKEN        (paste the token; nothing shows)
#   export VERCEL_TOKEN
#   npm run deploy
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
cd "$here"

if [[ -z "${VERCEL_TOKEN:-}" ]]; then
  echo "VERCEL_TOKEN is not set. Run: read -s VERCEL_TOKEN && export VERCEL_TOKEN" >&2
  exit 1
fi
if [[ "$(git rev-parse --show-toplevel 2>/dev/null)" != "$here" ]]; then
  echo "This folder should be its own git repo (it isn't), so Vercel would see another repo's commit author." >&2
  exit 1
fi
author="$(git log -1 --format=%ae 2>/dev/null || true)"
want="$(git config --get user.email || true)"
if [[ -z "$author" || "$author" != "$want" ]]; then
  echo "The latest commit's author ($author) isn't this repo's identity ($want). Commit with the work identity first." >&2
  exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Note: there are uncommitted changes. They are deployed too; commit them to keep a record." >&2
fi

# Rebuild the plugin files from the board kit while it's reachable.
node scripts/build-plugin.mjs

npx vercel@latest deploy --prod --token "$VERCEL_TOKEN"
