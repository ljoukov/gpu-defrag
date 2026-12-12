#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
gcloud artifacts repositories describe "$PREFIX" --project="$PROJECT" --location="$REGION" >/dev/null 2>&1 ||
    gcloud artifacts repositories create "$PREFIX" --repository-format=docker --project="$PROJECT" --location="$REGION" --description="Live voice migration"
gcloud storage buckets describe "$BUCKET" --project="$PROJECT" >/dev/null 2>&1 ||
    gcloud storage buckets create "$BUCKET" --project="$PROJECT" --location="$REGION" --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0
for role in worker router; do
    gcloud iam service-accounts describe "$PREFIX-$role@$PROJECT.iam.gserviceaccount.com" --project="$PROJECT" >/dev/null 2>&1 ||
        gcloud iam service-accounts create "$PREFIX-$role" --project="$PROJECT" --display-name="GPU migration $role"
done
gcloud iam service-accounts describe "$BUILD_IDENTITY" --project="$PROJECT" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$PREFIX-build" --project="$PROJECT" --display-name="GPU migration image build"
# New service accounts take time to propagate to resource IAM endpoints.
bind() {
    local backoff
    for backoff in 2 4 8 16 32; do
        if gcloud "$@"; then return; fi
        sleep "$backoff"
    done
    gcloud "$@"
}
bind artifacts repositories add-iam-policy-binding "$PREFIX" --project="$PROJECT" --location="$REGION" \
    --member="serviceAccount:$BUILD_IDENTITY" --role=roles/artifactregistry.writer >/dev/null
bind storage buckets add-iam-policy-binding "$BUCKET" --project="$PROJECT" \
    --member="serviceAccount:$BUILD_IDENTITY" --role=roles/storage.objectUser >/dev/null
bind projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILD_IDENTITY" \
    --role=roles/logging.logWriter --condition=None >/dev/null
