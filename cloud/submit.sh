#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source cloud/env.sh
context=.
case "${1:-}" in
  probe)
    subs="_REGISTRY=$REGISTRY,_TAG=${TAG:?Set a unique image TAG}"
    context=$(mktemp -d)
    trap 'rm -rf "$context"' EXIT
    mkdir -p "$context"/{web,cloud,scripts}
    cp web/{console.mjs,caller.wav} "$context/web/"
    cp scripts/{bench,pack,verify-pack}.mjs "$context/scripts/"
    cp cloud/{Dockerfile.probe,regional.mjs} "$context/cloud/"
    ;;
  ggml) subs="_REGISTRY=$REGISTRY,_TAG=$GGML_TAG" ;;
  model) subs="_BUCKET=$BUCKET" ;;
  runtime) subs="_REGISTRY=$REGISTRY,_GGML_TAG=$GGML_TAG,_BUCKET=$BUCKET,_RUNTIME=$RUNTIME_TAG" ;;
  app|router) subs="_RUNTIME=$RUNTIME_TAG,_REGISTRY=$REGISTRY,_GGML_TAG=$GGML_TAG,_TAG=${TAG:?Set a unique image TAG}" ;;
  *) echo 'Expected ggml, model, runtime, app, router or probe' >&2; exit 2 ;;
esac
gcloud builds submit "$context" --region="$REGION" --project="$PROJECT" \
    --service-account="projects/$PROJECT/serviceAccounts/$BUILD_IDENTITY" \
    --gcs-source-staging-dir="$BUCKET/source" --config="cloud/$1.yaml" --substitutions="$subs" "${@:2}"
