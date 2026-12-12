#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -d web/node_modules/three || ! -d web/node_modules/opusscript || ! -d web/node_modules/ws ]]; then
    npm ci --prefix web --ignore-scripts --no-fund --no-audit || echo 'Using PCM without the optional voice codec.' >&2
fi
if [[ ${1:-} == --local ]]; then
    scripts/configure.sh
    cmake --build build -j 3
    PORT=8101 DF_MODEL=echo build/defrag-worker & a=$!
    PORT=8102 DF_MODEL=echo build/defrag-worker & b=$!
    PORT=8100 build/defrag-router & router=$!
    trap 'kill "$a" "$b" "$router" 2>/dev/null || true; wait || true' EXIT
    node web/console.mjs --local
elif [[ ${1:-} == --replay ]]; then
    exec node web/console.mjs --replay
elif [[ -f .work/console.json ]]; then
    exec node web/console.mjs
else
    echo 'Deploy with cloud/deploy.sh or run scripts/demo.sh --replay for the recorded example.' >&2
    exit 1
fi
