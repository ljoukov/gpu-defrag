#!/usr/bin/env bash
set -euo pipefail
bin=$1
shift
base=${DF_PORT_BASE:-$((20000 + RANDOM % 30000))}
a=http://127.0.0.1:$base
b=http://127.0.0.1:$((base+1))
PORT=$base DF_MODEL=echo "$bin/defrag-worker" & apid=$!
PORT=$((base+1)) DF_MODEL=echo "$bin/defrag-worker" & bpid=$!
trap 'kill "$apid" "$bpid" 2>/dev/null || true; wait || true' EXIT
for worker in "$a" "$b"; do
    curl -fsS --retry 5 --retry-delay 1 --retry-connrefused "$worker/internal/ready" >/dev/null
done
export DF_WORKERS="a=$a,b=$b" PORT=$((base+2))
"$@" "$a" "$b"
