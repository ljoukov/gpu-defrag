#!/usr/bin/env bash
# Read existing private service endpoints. No deployments and no credential files.
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
get_url() {
    local url
    url=$(gcloud run services describe "$PREFIX-$1" --project="$PROJECT" --region="$REGION" --format='value(status.url)')
    [[ $url == https://*.run.app ]] || { echo "Missing URL for $1" >&2; return 1; }
    printf '%s' "$url"
}
account=$(gcloud config get-value account)
[[ -n $account && $account != '(unset)' ]] || { echo 'Select a gcloud account' >&2; exit 1; }
a=$(get_url a)
b=$(get_url b)
router=$(get_url router)
mkdir -p .work
out=$(mktemp .work/console.XXXXXXXX)
trap 'rm -f "$out"' EXIT
jq -n --arg account "$account" --arg router "$router" --arg region "$REGION" --arg a "$a" --arg b "$b" \
    '{account:$account,router:$router,region:$region,workers:{a:$a,b:$b}}' >"$out"
mv "$out" .work/console.json
echo 'Ready to use scripts/demo.sh'
