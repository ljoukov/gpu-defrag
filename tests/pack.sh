#!/usr/bin/env bash
set -euo pipefail
bin=$1
node=$2
cd "$(dirname "$0")/.."
export CONSOLE_PORT=$((PORT+1)) ROUTER_PORT=$PORT
origin="http://127.0.0.1:$CONSOLE_PORT"
temp=$(mktemp -d)
"$bin/defrag-router" & router=$!
"$node" web/console.mjs --local & client=$!
trap 'kill "$client" "$router" 2>/dev/null || true; wait || true; rm -r "$temp"' EXIT
curl -fsS --retry 4 --retry-delay 1 --retry-connrefused "$origin/v1/fleet" >/dev/null
"$node" scripts/pack.mjs --echo --url "$origin" --out "$temp"
"$node" scripts/verify-pack.mjs "$temp/summary.json"
