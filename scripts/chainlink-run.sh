#!/bin/bash
# Runs the Chainlink CRE workflow once and broadcasts the signed reports on devnet.
# Needs: the cre CLI logged in, cre/.env (keys), and the devnet RPC URL in ~/.oreindex-keys/solana-rpc.url.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.cre/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$ROOT/cre"
cp project.yaml /tmp/oreindex-project.yaml.bak
trap 'cp /tmp/oreindex-project.yaml.bak "$ROOT/cre/project.yaml"' EXIT
sed -i.tmp "s#https://api.devnet.solana.com#$(cat "$HOME/.oreindex-keys/solana-rpc.url")#" project.yaml && rm -f project.yaml.tmp
echo "--- $(date -u +%FT%TZ)"
cre workflow simulate oreindex-prices --target staging-settings --broadcast --non-interactive --trigger-index 0
