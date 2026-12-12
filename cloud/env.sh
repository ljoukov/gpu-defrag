# Sourced by the command-line tools. Never change the active gcloud configuration.
: "${PROJECT:?Set PROJECT to your Google Cloud project ID}"
REGION=${REGION:-europe-west1}
PREFIX=${PREFIX:-gpu-defrag}
REGISTRY="$REGION-docker.pkg.dev/$PROJECT/$PREFIX"
BUCKET="gs://$PROJECT-$PREFIX-$REGION"
WORKER_ID="$PREFIX-worker@$PROJECT.iam.gserviceaccount.com"
ROUTER_ID="$PREFIX-router@$PROJECT.iam.gserviceaccount.com"
GGML_TAG=ggml-2e03212-sm89
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
BUILD_IDENTITY="$PREFIX-build@$PROJECT.iam.gserviceaccount.com"
RUNTIME_TAG=haru-c372a52-sm89
