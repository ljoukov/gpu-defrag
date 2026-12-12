# Sources and build inputs

The scheduler, call publisher, checkpoint layout, GPU job protocol, transfer and pacing logic, Haru adapter, and instrumented demo are implemented in this repository. The following upstream projects supply the model, kernels and supporting libraries.

| Input | Role and provenance |
| --- | --- |
| [Haru-4B](https://huggingface.co/higurashi-ai/Haru-4B) | Full-duplex conversational speech model. Read the original card for capabilities and limitations. |
| [Haru-4B-GGUF](https://huggingface.co/sakasegawa/Haru-4B-GGUF/tree/fc026182f7bbfaa0400b2d44358a5e9e327b957f) | Pinned Q8_0 weights. The distribution includes [Apache 2.0](../cloud/licenses/Haru-4B-APACHE-2.0.txt) for Haru and [MIT](../cloud/licenses/Haru-4B-MIT.txt) for the VibeVoice acoustic tokenizer. The demo loads a verified copy into the private worker image. |
| [speech.cpp](https://github.com/nyosegawa/speech.cpp/tree/1b4b06cab367d55bbc5e97863ccee09bfac41ef1) | C++ Haru implementation, MIT. The [patch](../patches/haru-state.patch) exposes private mutable state to the serializer and lets a worker share the immutable tokenizer. |
| [ggml](https://github.com/nyosegawa/ggml/tree/2e0321200c448d94b3528ff69e432125967a8430) | Tensor store, graphs, CUDA and Metal backends, MIT. [The fetch script](../scripts/fetch-dependency.sh) pins the archives by commit and SHA-256. Worker images include the upstream licenses. |
| [CUDA](https://developer.nvidia.com/cuda-toolkit) | The CUDA build uses NVIDIA's 12.8.1 development image. The private runtime carries the CUDA runtime and cuBLAS libraries. Review NVIDIA's terms before redistributing a runtime image. |
| [Boost](https://www.boost.org/), [OpenSSL](https://www.openssl.org/), [Opus](https://opus-codec.org/) | HTTP, WebSockets, JSON, TLS, SHA-256 and optional low-delay audio. The Node bridge's [lock file](../web/package-lock.json) pins ws and opusscript. |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) | `web/caller.wav` is a synthetic English caller, voice `bm_george`. The [generator](../scripts/make_caller.py) records the script and SHA-256 of the two [ONNX assets](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | Optional English microphone and readout subtitles. [Setup](../scripts/prepare-captions.sh) verifies the streaming Zipformer 20M archive and installs [pinned native packages](../web/captions/package-lock.json). The model stays under `.work/captions/`. |
| [Instrument Sans](../web/instrumentsans-LICENSE.txt) and [IBM Plex Mono](../web/ibmplexmono-LICENSE.txt) | Locally served WOFF2 subsets. The linked files contain the copyright notices and SIL Open Font Licenses. |
| [Three.js](https://threejs.org/) and [Solar System Scope](https://www.solarsystemscope.com/textures/) | WebGL renderer and 2K Earth day and night maps. The maps are blended, relit and projected in a shader under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). GPU geometry is generated locally. |
| [Lean 4.24.0](https://github.com/leanprover/lean4/releases/tag/v4.24.0) | Checks the specification with Lean's core library. No mathlib dependency. |
| [WeSpeaker ResNet34-LM](https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM) | Optional, local speaker-conditioning diagnostic. It is independent of the runtime. A cosine score is a diagnostic for this fixture, never proof of speaker identity. |

The local voice reference, its speaker profile and the private replay are outside the repository and cloud build contexts. Use a recording you have permission to process. The runtime does no training or weight updates.
