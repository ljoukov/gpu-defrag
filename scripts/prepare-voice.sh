#!/usr/bin/env bash
# Prepare one private Haru voice on this machine. Never upload the recording.
set -euo pipefail
umask 077
recording=${1:?Usage: scripts/prepare-voice.sh PATH-TO-AUDIO}
[[ -f $recording ]] || { echo "Missing audio input" >&2; exit 1; }
recording=$(cd "$(dirname "$recording")" && pwd)/$(basename "$recording")
cd "$(dirname "$0")/.."
dir=.work/voice
mkdir -p "$dir"
chmod 700 "$dir"
tmp=$(mktemp -d "$dir/stage.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

if [[ ! -f .work/haru-src/CMakeLists.txt || ! -f .work/haru-src/ggml/CMakeLists.txt ]]; then
    scripts/prepare-haru.sh
fi
opts=(-DDEFRAG_HARU=ON -DGGML_OPENMP=OFF)
if [[ $(uname -s) == Darwin ]]; then
    opts+=(-DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON)
    device=gpu
else
    device=cpu
fi
BUILD=build-haru scripts/configure.sh "${opts[@]}"
cmake --build build-haru --target haru-voice -j 3

# Haru opens only the GGUF header and codec.enc.* tensors when preparing a
# reference. Verify both contiguous ranges, then assemble a local sparse file.
# It cannot run Haru inference. Use HARU_MODEL for an existing complete GGUF.
python3 - "${HARU_MODEL:-$dir/encoder.gguf}" "$tmp" <<'PY'
from hashlib import sha256
from pathlib import Path
import os, subprocess as sp, sys
dst, tmp = map(Path, sys.argv[1:])
total = 6623102720
url = 'https://huggingface.co/sakasegawa/Haru-4B-GGUF/resolve/fc026182f7bbfaa0400b2d44358a5e9e327b957f/Haru-4B-Q8_0.gguf'
ranges = [
    (0, 10004063, '0e7fdf0f788453a1354f61d094bd065ff1f92410f190b8cb12abb875e6494631'),
    (5246776928, 5934939935, 'e0db6c8e398e54bc3c6f75b445590a4e12e0c9747f3c0ad7c647b72aaaac9758'),
]
if not dst.exists():
    if os.environ.get('HARU_MODEL'):
        sys.exit('Missing HARU_MODEL file')
    path = tmp / 'sparse.gguf'
    with open(path, 'wb') as f:
        f.truncate(total)
        for start, end, digest in ranges:
            r = f'{start}-{end}'
            f.seek(start)
            if os.environ.get('HARU_GCS'):
                cmd = ['gcloud','storage','cat',os.environ['HARU_GCS'],'--range='+r]
                if os.environ.get('PROJECT'): cmd.append('--project='+os.environ['PROJECT'])
            else:
                cmd = ['curl','-fsSL','--max-filesize',str(end-start+1),'--range',r,url]
            print('Reading encoder bytes',r,flush=True)
            sp.run(cmd, stdout=f, check=True)
            if f.tell()!=end+1: sys.exit('Unexpected byte range')
else:
    path = dst
if path.stat().st_size != total: sys.exit('Unexpected GGUF file size')
with open(path,'rb') as f:
    for start, end, digest in ranges:
        f.seek(start)
        h=sha256()
        remaining=end-start+1
        while remaining:
            b=f.read(min(4194304,remaining))
            if not b: sys.exit('Truncated encoder')
            h.update(b)
            remaining-=len(b)
        if h.hexdigest()!=digest: sys.exit('Wrong pinned encoder hash for '+str(start))
if path != dst: os.replace(path,dst)
PY
model=${HARU_MODEL:-$dir/encoder.gguf}
ffmpeg -v error -nostdin -i "$recording" -map 0:a:0 -map_metadata -1 -ac 1 -ar 24000 -c:a pcm_s16le "$tmp/archel.wav"
python3 - "$tmp/archel.wav" <<'PY'
import sys, wave
with wave.open(sys.argv[1]) as f:
    if not 3*24000 <= f.getnframes() <= 180*24000:
        sys.exit('Supply between 3 and 180 seconds for the speaker reference.')
PY
build-haru/haru-voice "$model" "$tmp/archel.wav" "$tmp/archel.voice.gguf" "$tmp/archel.dfv" "${VOICE_DEVICE:-$device}"
if [[ -f $dir/archel.dfv && -d $dir/replay ]] && ! cmp -s "$tmp/archel.dfv" "$dir/archel.dfv"; then
    mv "$dir/replay" "$dir/replay-$(date '+%Y%m%d%H%M%S')"
fi
mv "$tmp/archel.wav" "$tmp/archel.voice.gguf" "$tmp/archel.dfv" "$dir/"
echo 'Prepared the local Archel voice. Restart scripts/demo.sh to enable it.'
