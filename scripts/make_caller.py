"""Optional fixture generator, never imported by the serving stack.

Run with kokoro-onnx==0.6.1 and soundfile in a scratch folder containing
kokoro-v1.0.onnx and voices-v1.0.bin from thewh1teagle/kokoro-onnx,
release model-files-v1.0. The checked-in WAV is the canonical benchmark input.
"""
import hashlib
from pathlib import Path
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

files = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
for filename, expected in files.items():
    assert hashlib.sha256(Path(filename).read_bytes()).hexdigest() == expected
speaker = Kokoro(*files)
track = np.zeros(60 * 24000, dtype="float32")
for second, words in [
    (0.4, "Hey Haru! I've got a question for you. If you could take a train anywhere in the world, where would you go, and why?"),
    (17, "Oh, cool! And what would you do when you got there?"),
    (31, "You know, I travel mostly for the food. What's your favourite dish?"),
    (45, "That sounds good. Could you talk me through how to make it?"),
]:
    audio, rate = speaker.create(words, voice="bm_george", speed=1.03, lang="en-gb")
    assert rate == 24000
    start = round(rate * second)
    track[start:start+len(audio)] = audio * (0.83 / np.max(np.abs(audio)))
    print(second, round(second + len(audio)/rate, 2), words)
sf.write(Path(__file__).resolve().parents[1] / "web" / "caller.wav", track, rate, subtype="PCM_16")
