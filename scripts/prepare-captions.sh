#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --prefix web/captions --ignore-scripts --no-fund --no-audit
name=sherpa-onnx-streaming-zipformer-en-20M-2023-02-17
mkdir -p .work/captions
cd .work/captions
if ! test -s zip.tar.bz2; then
  curl -fsSL --retry 2 -o zip.part "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$name.tar.bz2"
  mv zip.part zip.tar.bz2
fi
echo '9c559283e8498d3fe95913c79ca1cb454bb26281ac2b102b41306c7d752765d9  zip.tar.bz2' | shasum -a 256 -c -
tar -xjf zip.tar.bz2 "$name/tokens.txt" "$name/encoder-epoch-99-avg-1.int8.onnx" "$name/decoder-epoch-99-avg-1.int8.onnx" "$name/joiner-epoch-99-avg-1.int8.onnx"
node ../../web/captions/recognize.mjs </dev/null >/dev/null
echo 'Local streaming captions are ready.'
