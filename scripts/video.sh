#!/usr/bin/env bash
# Optional frame-synchronized instrumentation video. Reads only verified data.
set -euo pipefail
cd "$(dirname "$0")/.."
export EVIDENCE="${EVIDENCE:-evidence}"
node scripts/verify-example.mjs "$EVIDENCE"
dir=.work/video
mkdir -p "$dir"
uv run --no-project --with 'fonttools==4.61.1' --with 'brotli==1.2.0' python - <<'PY'
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
for name, source, weight in [('book','type',510),('bold','type',685),('mono','mono',500)]:
    f = TTFont('web/'+source+'.woff2')
    if 'fvar' in f:
        f = instantiateVariableFont(f, {'wght':weight})
    f.flavor = None
    f.save('.work/video/'+name+'.ttf')
PY
boost=()
if [[ $(uname) == Darwin ]]; then
    prefix=$(brew --prefix boost)
    boost=(-I"$prefix/include" -L"$prefix/lib" -Wl,-rpath,"$prefix/lib")
fi
c++ -O3 -std=c++20 tools/render.cpp -o "$dir/render" "${boost[@]}" -lboost_json $(pkg-config --cflags --libs cairo-ft freetype2)
ffmpeg -v error -y -i "$EVIDENCE/example.flac" -f s16le "$dir/call.pcm"
if [[ -n ${1:-} ]]; then
    "$dir/render" "$1"
    exit
fi
"$dir/render" | ffmpeg -v error -y -f rawvideo -pix_fmt bgra -s:v 1600x900 -r 30 -i - \
    -i "$EVIDENCE/example.flac" -map 0:v:0 -map 1:a:0 -c:v libx264 -threads 4 -preset fast -crf 16 \
    -pix_fmt yuv420p -movflags +faststart -af 'pan=stereo|c0=0.68*c0+0.32*c1|c1=0.32*c0+0.68*c1,apad=pad_dur=4' \
    -c:a aac -b:a 144k -ar 48000 -metadata title="GPU Defrag · Live voice migration" "$dir/example.mp4"
mv "$dir/example.mp4" "$EVIDENCE/example.mp4"
