# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["numpy==2.5.5", "onnxruntime==1.32.0", "kaldi-native-fbank==1.23.3"]
# ///
"""Optional local speaker-conditioning diagnostic. No microphone data is sent anywhere.

Run uv run scripts/check-reference.py .work/VOICE-TEST/response.pcm
Use only on the synthetic caller and this demo's reference. Compares embedding
cosines, never treats the score as a probability or an identity decision.
"""
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
import kaldi_native_fbank as knf
import numpy as np
import onnxruntime as ort

root = Path(__file__).resolve().parents[1]
path = root / '.work/voice/wespeaker.onnx'
url = ("https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/"
       "f0c48c298fd835726c27956a5d617bad7115627e/voxceleb_resnet34_LM.onnx")
if not path.exists():
    subprocess.run(['curl','-fsSL','--retry','3',url,'-o',str(path)],check=True)
if sha256(path.read_bytes()).hexdigest() != '7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068':
    raise ValueError("Expected the pinned WeSpeaker ONNX model")
opts=ort.SessionOptions()
opts.intra_op_num_threads=3
model=ort.InferenceSession(str(path),opts,providers=['CPUExecutionProvider'])
fbank=knf.FbankOptions()
fbank.mel_opts.num_bins=80
fbank.frame_opts.dither=0

def speech(filename, side=0):
    args=['-f','s16le','-ar','24000','-ac','1'] if str(filename).endswith('.pcm') else []
    data=subprocess.check_output(['ffmpeg','-v','error',*args,'-i',str(filename),'-af',
        'pan=mono|c0=c'+str(side),'-ar','16000','-f','s16le','-'])
    y=np.frombuffer(data,dtype='<i2').astype(np.float32)
    # Use the same simple energy gate on all tracks. Keep 100 ms blocks
    # with RMS above -45 dBFS so long stretches of silence do not bias scores.
    b=y[:len(y)//1600*1600].reshape((-1,1600))
    return b[np.mean(b*b,axis=1) > 32768**2 * 10**(-4.5)].ravel()

def embed(x):
    if len(x)<2*16000: raise ValueError("Too little speech")
    bank=knf.OnlineFbank(fbank)
    bank.accept_waveform(16000,x.tolist())
    bank.input_finished()
    features=np.array([bank.get_frame(i) for i in range(bank.num_frames_ready)])
    features-=features.mean(axis=0,keepdims=True)
    e=model.run(None,{'feats':features[None]})[0][0]
    return e / np.linalg.norm(e)

ref=speech(root/'.work/voice/archel.wav')
r=embed(ref)
print('Reference first half vs second half',round(float(embed(ref[:len(ref)//2])@embed(ref[len(ref)//2:])),3))
for name,track in [('Default Haru',speech(root/'evidence/example.flac',1)),
                   ('Caller',speech(root/'web/caller.wav'))]+[(arg,speech(arg)) for arg in sys.argv[1:]]:
    print(name,round(len(track)/16000,1),'s of active audio, reference cosine',round(float(r@embed(track)),3))
