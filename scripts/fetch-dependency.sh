#!/usr/bin/env bash
# Check both the revision and the downloaded bytes. No reliance on a mutable branch.
set -euo pipefail
case "$1" in
  speech.cpp)
    version=1b4b06cab367d55bbc5e97863ccee09bfac41ef1
    hash=81d4bea492e5a9489df9c029b8587d910d11d619ffb9212b51bf1d91df65feaf ;;
  ggml)
    version=2e0321200c448d94b3528ff69e432125967a8430
    hash=a3f6c98374cc0a2ccb006998fb07e1ad905d955f860c7355d897c43fc0e1ee14 ;;
  *) echo "Expected speech.cpp or ggml" >&2; exit 1 ;;
esac
mkdir -p "$2"
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
curl -fsSL --retry 4 -o "$archive" "https://codeload.github.com/nyosegawa/$1/tar.gz/$version"
if command -v sha256sum >/dev/null; then sha256sum=sha256sum; else sha256sum="shasum -a 256"; fi
echo "$hash  $archive" | $sha256sum -c -
tar -xf "$archive" --strip-components=1 -C "$2"
