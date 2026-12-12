#!/usr/bin/env bash
# Usage: PROJECT=... TAG=... cloud/deploy.sh [check|worker|router|all]
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
mode=${1:-all}
: "${TAG:?Supply the tag from cloud/submit.sh app}"
case "$mode" in check|worker|router|all) ;; *) echo "Unknown mode" >&2; exit 1;; esac
base=(--project="$PROJECT" --region="$REGION" --quiet)
private=(--no-allow-unauthenticated --invoker-iam-check --max=1 --min=0 --max-instances=1 --min-instances=0
         --timeout=1500s --concurrency=16 --ingress=all --port=8080 --execution-environment=gen2)
gpu=(--cpu=4 --memory=16Gi --gpu=1 --gpu-type=nvidia-l4 --no-gpu-zonal-redundancy --service-account="$WORKER_ID"
     "--set-env-vars=DF_SLOTS=${SLOTS:-1},DF_COPY_MIB_S=${COPY_MIB_S:-24}")
image() {
    gcloud artifacts docker images describe "$REGISTRY/$1:$TAG" --project="$PROJECT" --format='value(image_summary.fully_qualified_digest)'
}
url() {
    gcloud run services describe "$PREFIX-$1" "${base[@]}" --format='value(status.url)'
}
if [[ $mode == check ]]; then
    gcloud run jobs deploy "$PREFIX-check" "${base[@]}" "${gpu[@]}" --image="$(image worker)" \
        --command=/app/haru-check --args=/opt/haru.gguf,gpu --tasks=1 --max-retries=0 --task-timeout=600s
    gcloud run jobs execute "$PREFIX-check" "${base[@]}" --wait
    exit
fi
if [[ $mode == worker || $mode == all ]]; then
    worker=$(image worker)
    for node in a b; do
        gcloud run deploy "$PREFIX-$node" "${base[@]}" "${private[@]}" "${gpu[@]}" --image="$worker" \
            --no-cpu-throttling --no-deploy-health-check --startup-probe="tcpSocket.port=8080,periodSeconds=5,timeoutSeconds=3,failureThreshold=45"
        gcloud run services add-iam-policy-binding "$PREFIX-$node" "${base[@]}" \
            --member="serviceAccount:$ROUTER_ID" --role=roles/run.invoker >/dev/null
    done
fi
a=$(url a)
b=$(url b)
if [[ $mode == router || $mode == all ]]; then
    gcloud run deploy "$PREFIX-router" "${base[@]}" "${private[@]}" --service-account="$ROUTER_ID" \
        --image="$(image router)" --cpu=2 --memory=1Gi \
        "--set-env-vars=^|^DF_WORKERS=a=$a,b=$b|DF_SLOTS=${SLOTS:-1}"
fi
if [[ $mode != worker ]]; then
    cloud/connect.sh
fi
