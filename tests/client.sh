#!/usr/bin/env bash
# Exercise the operator API, IAM-free local bridge, optional Opus and the
# actual worklet with an independently timed sender and receiver.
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
curl -fsS --retry 5 --retry-delay 1 --retry-connrefused "$origin/config" >"$temp/config"
curl -fsS "$origin/v1/fleet" >"$temp/fleet"
[[ $(curl -so /dev/null -w '%{http_code}' -H 'Origin: https://untrusted.invalid' -X POST "$origin/v1/workers/a/drain") == 403 ]]
[[ $(curl -so /dev/null -w '%{http_code}' -H 'Sec-Fetch-Site: cross-site' "$origin/v1/fleet") == 403 ]]
[[ $(curl -so /dev/null -w '%{http_code}' -H 'Host: untrusted.invalid' "$origin/config") == 403 ]]
[[ $(curl -so /dev/null -w '%{http_code}' "$origin/archel.dfv") == 404 ]]
[[ $(curl -so /dev/null -w '%{http_code}' "$origin/readout.wav") == 404 ]]
"$node" scripts/drain.mjs a --url "$origin"
"$node" scripts/drain.mjs a --uncordon --url "$origin"
args=(--echo --url "$origin" --seconds 4)
if grep -q '"opus":true' "$temp/config" && grep -q '"opus":true' "$temp/fleet"; then
    args+=(--opus)
fi
"$node" scripts/bench.mjs "${args[@]}" --fast --out "$temp/ref" >"$temp/baseline.log"
"$node" scripts/bench.mjs "${args[@]}" --render --veto 0.4 --move 1.6 --http-drain --drain 2.8 \
    --out "$temp/test" --control "$temp/ref" --max-gap 0 >"$temp/test.log" || { cat "$temp/test.log";exit 1; }
cmp "$temp/ref/response.pcm" "$temp/test/response.pcm"
"$node" --input-type=module - "$temp/test/report.json" <<'JS'
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const report=JSON.parse(readFileSync(process.argv[2]));
assert.equal(report.actions[0].aborted.epoch,0);
assert.equal(report.turns.length,2);
assert.equal(report.rendered.missing_samples,0);
assert.equal(report.rendered.consumed_samples,30*3200);
assert.equal(report.comparison.mismatched_raw,0);
console.log(report.greeting.codec,report.frames,'frames, 1 rollback, 2 committed moves, no playout gaps');
JS
