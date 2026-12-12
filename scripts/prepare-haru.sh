#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${1:-.work/haru-src}
scripts/fetch-dependency.sh speech.cpp "$dir"
if [[ "${GGML_INSTALLED:-0}" != 1 ]]; then
    scripts/fetch-dependency.sh ggml "$dir/ggml"
fi
patch -N -d "$dir" -p1 < patches/haru-state.patch
