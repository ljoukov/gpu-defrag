#!/usr/bin/env bash
# Recheck all included measurements with no cloud requests.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/verify-example.mjs
for browser in evidence/browser*.json; do
    echo "$browser"
    node scripts/verify-browser.mjs "$browser"
done
for regional in evidence/regional-*/; do
    echo "$regional"
    node scripts/collect-probe.mjs --saved "$regional"
done
if [[ -f evidence/packed.json ]]; then
    node scripts/verify-pack.mjs evidence/packed.json
fi
if [[ ${1:-} == --private ]]; then
    echo "Checking the local speaker replay"
    node scripts/verify-example.mjs .work/voice/replay
fi
