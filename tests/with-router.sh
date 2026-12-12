#!/usr/bin/env bash
set -euo pipefail
bin=$1
"$bin/defrag-router" & router=$!
trap 'kill "$router" 2>/dev/null || true; wait || true' EXIT
origin=http://127.0.0.1:$PORT
curl -fsS --retry 5 --retry-delay 1 --retry-connrefused "$origin/internal/ready" >/dev/null
"$bin/${CHECK:-router-check}" "$origin"
curl -fsS "$origin/v1/fleet" | grep -q '"draining":true'
curl -fsS -X POST "$origin/v1/workers/a/uncordon" | grep -q '"calls":\[\]'
for worker in "$2" "$3"; do curl -fsS "$worker/internal/ready" | grep -q '"sessions":0'; done
