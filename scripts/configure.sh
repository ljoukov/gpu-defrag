#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(uname) == Darwin ]]; then
    export CMAKE_PREFIX_PATH="$(brew --prefix boost):$(brew --prefix openssl@3):${CMAKE_PREFIX_PATH:-}"
fi
cmake -S . -B "${BUILD:-build}" -G Ninja "$@"
