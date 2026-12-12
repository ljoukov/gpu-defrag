#!/usr/bin/env bash
# Read configuration and invocation policy only. This never requests GPU startup.
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
base=(--project="$PROJECT" --region="$REGION" --format=json)
slots=
for node in a b router; do
    name="$PREFIX-$node"
    service=$(gcloud run services describe "$name" "${base[@]}")
    policy=$(gcloud run services get-iam-policy "$name" "${base[@]}")
    want=1
    identity="$WORKER_ID"
    if [[ $node == router ]]; then want=0; identity="$ROUTER_ID"; fi
    # Omitted scale minima and invoker-iam-disabled are their normal defaults.
    jq -e --arg sa "$identity" --argjson count "$want" '
      .metadata.annotations as $service | .spec.template.metadata.annotations as $revision |
      .spec.template.spec as $pod |
      ($service["run.googleapis.com/invoker-iam-disabled"] // "false") == "false" and
      ($service["run.googleapis.com/minScale"] // "0") == "0" and
      ($revision["autoscaling.knative.dev/minScale"] // "0") == "0" and
      $service["run.googleapis.com/maxScale"] == "1" and
      $revision["autoscaling.knative.dev/maxScale"] == "1" and
      $pod.serviceAccountName == $sa and
      (($pod.containers[0].resources.limits["nvidia.com/gpu"] // 0)|tonumber) == $count and
      (.status.traffic|length) == 1 and .status.traffic[0].percent == 100 and
      .status.latestReadyRevisionName == .status.traffic[0].revisionName and
      .status.latestReadyRevisionName == .status.latestCreatedRevisionName' <<<"$service" >/dev/null ||
        { echo "Unexpected settings on $name" >&2; exit 1; }
    jq -e '[.bindings[]?.members[]? | select(.=="allUsers" or .=="allAuthenticatedUsers")] | length==0' \
        <<<"$policy" >/dev/null || { echo "Public binding on $name" >&2; exit 1; }
    if [[ $node != router ]]; then
        jq -e --arg member "serviceAccount:$ROUTER_ID" \
            'any(.bindings[]?; .role=="roles/run.invoker" and (.members|index($member)) != null)' \
            <<<"$policy" >/dev/null || { echo "Router lacks an invocation binding on $name" >&2; exit 1; }
    fi
    n=$(jq -er '.spec.template.spec.containers[0].env[]|select(.name=="DF_SLOTS")|.value' <<<"$service")
    [[ $n =~ ^[1-9][0-9]*$ && ( -z $slots || $slots == "$n" ) ]] || { echo "Mismatched slot count" >&2; exit 1; }
    slots=$n
    echo "$(jq -r '.status.latestReadyRevisionName' <<<"$service")  GPUs=$want  min=0 max=1  slots=$slots  IAM required"
done
echo 'Checked service configuration and service-level bindings. No GPU endpoint invoked.'
