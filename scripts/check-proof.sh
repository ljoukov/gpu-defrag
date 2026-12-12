#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../proof"
lean=${LEAN:-lean}
if [[ -z ${LEAN:-} && -x ../.work/lean-core/bin/lean ]]; then lean=../.work/lean-core/bin/lean; fi
# Check the exact example linked from the deck in the same environment as
# the protocol. The final #check makes a missing Markdown block a failure.
{
    cat Migration.lean
    printf '\n'
    awk '/^```lean$/ {show=1; next} /^```$/ {show=0} show' ../docs/live-migration.md
    printf '\n#check Defrag.Stale.stale_counterexample\n'
} | "$lean" -DwarningAsError=true --stdin
