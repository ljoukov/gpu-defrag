#!/usr/bin/env bash
# Use the synthetic caller from the same region as the GPUs. This starts
# real GPU jobs. Run only when the demo is idle.
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
client="$PREFIX-probe@$PROJECT.iam.gserviceaccount.com"
base=(--project="$PROJECT" --region="$REGION" --quiet)
case "${1:-}" in
    bootstrap)
        gcloud iam service-accounts describe "$client" --project="$PROJECT" >/dev/null 2>&1 ||
            gcloud iam service-accounts create "$PREFIX-probe" --project="$PROJECT" --display-name="Synthetic call benchmark"
        for delay in 2 5 10 20 30; do
            if gcloud run services add-iam-policy-binding "$PREFIX-router" "${base[@]}" --role=roles/run.invoker \
                --member="serviceAccount:$client" >/dev/null; then exit 0;fi
            sleep "$delay"
        done
        exit 1
        ;;
    deploy)
        : "${TAG:?Set TAG from cloud/submit.sh probe}"
        url=$(gcloud run services describe "$PREFIX-router" "${base[@]}" --format='value(status.url)')
        image=$(gcloud artifacts docker images describe "$REGISTRY/probe:$TAG" --project="$PROJECT" --format='value(image_summary.fully_qualified_digest)')
        gcloud run jobs deploy "$PREFIX-probe" "${base[@]}" --image="$image" --service-account="$client" \
            --tasks=1 --cpu=1 --memory=1Gi --task-timeout=1800s --max-retries=0 \
            --set-env-vars="DF_REGIONAL_ROUTER=$url"
        ;;
    60|600)
        gcloud run jobs execute "$PREFIX-probe" "${base[@]}" --update-env-vars="DF_SECONDS=$1" --wait
        ;;
    pack)
        gcloud run jobs execute "$PREFIX-probe" "${base[@]}" --update-env-vars=DF_PACK=1 --wait
        ;;
    results)
        name=${2:?Supply a completed execution name}
        [[ "$name" == "$PREFIX-probe-"* && "$name" =~ ^[a-z0-9-]+$ ]] || exit 2
        out=".work/$name"
        mkdir -p "$out"
        gcloud logging read "resource.type=cloud_run_job AND jsonPayload.execution=\"$name\" AND jsonPayload.event=probe" \
            --project="$PROJECT" --limit=80 --format=json | jq '[.[].jsonPayload]' >"$out/log.json"
        node scripts/collect-probe.mjs "$out"
        ;;
    *) echo 'Expected bootstrap, deploy, 60, 600, pack, or results EXECUTION' >&2;exit 2;;
esac
