#!/bin/zsh
# Deploys this app to Vercel production from a clean copy with no git history.
#
# Why: this folder sits inside a larger git repo, and the Vercel CLI attaches that repo's last commit author
# to every deploy. When that author isn't a member of the Vercel team, Vercel blocks the deploy
# (TEAM_ACCESS_REQUIRED). A copy outside git carries no commit author, only the deploy token's account.
#
#   read -s VERCEL_TOKEN        (paste the token; nothing shows)
#   export VERCEL_TOKEN
#   ./scripts/deploy.sh
set -euo pipefail

if [[ -z "${VERCEL_TOKEN:-}" ]]; then
  echo "VERCEL_TOKEN is not set. Run: read -s VERCEL_TOKEN && export VERCEL_TOKEN" >&2
  exit 1
fi

here="$(cd "$(dirname "$0")/.." && pwd)"
if [[ ! -f "$here/.vercel/project.json" ]]; then
  echo "This folder isn't linked to a Vercel project (.vercel/project.json is missing)." >&2
  exit 1
fi

# Rebuild the plugin files from the board kit while it's reachable (the copy can't see ../app).
node "$here/scripts/build-plugin.mjs"

tmp="$(mktemp -d /tmp/aiws-deploy.XXXXXX)"
cleanup() { [[ -n "$tmp" && "$tmp" == /tmp/aiws-deploy.* ]] && rm -rf -- "$tmp"; }
trap cleanup EXIT

rsync -a \
  --exclude node_modules --exclude .next --exclude .data --exclude .workflow-data \
  --exclude '.env' --exclude '.env.*' --exclude 'src/app/.well-known/workflow' \
  --exclude .swc --exclude .DS_Store --exclude tsconfig.tsbuildinfo \
  "$here/" "$tmp/"

cd "$tmp"
npx vercel@latest deploy --prod --token "$VERCEL_TOKEN"
