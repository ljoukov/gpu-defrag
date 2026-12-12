# GPU Defrag

Move a running Haru-4B voice call between two NVIDIA L4s. The caller keeps one WebSocket, the same voice and the same conversation. Draining a worker stops new admissions, starts a replacement on demand and hands off each call when the replacement has proved it can continue.

**[Watch a measured one-minute call](evidence/example.mp4)** · [How migration works](docs/live-migration.md) · [Architecture](docs/architecture.md) · [Results](docs/results.md) · [Deploy](docs/deploy.md) · [Protocol](docs/protocol.md) · [Lean proof](proof/README.md) · [Dependencies](docs/dependencies.md)

[![Haru answers on GPU A while GPU B copies the conversation. The caller and Haru both have subtitles.](docs/screenshots/demo.png)](docs/screenshots/README.md)

[See the call move to B](docs/screenshots/demo-on-b.png) · [See it move back to A](docs/screenshots/demo-back-on-a.png) · [Pitch slides](#pitch-slides) · [Follow the Lean proof](docs/screenshots/README.md#protocol-verification)

The C++20 runtime treats a GPU job as a sequence of stateful steps. It loads immutable weights once per worker and moves only the live session. Haru is the first inference adapter. A deterministic CPU delay line exercises the same code without a GPU. Workloads need an adapter and a safe boundary between steps.

In the [measured Chrome demo](evidence/browser-3d.json), the call moved A → B → A → B. All 450 frames and tokens matched an uninterrupted run. The browser consumed 1,440,000 reply samples with zero buffer underruns. Other network conditions can introduce gaps.

## Pitch slides

Select any slide to open the full-resolution image.

| 01 · An operating system for GPU jobs | 02 · What happens when a GPU is reclaimed? |
| :---: | :---: |
| [![Two GPUs around a globe illustrate the infrastructure that runs a job.](docs/screenshots/slide-01.png)](docs/screenshots/slide-01.png) | [![A batch job can retry. A live call needs a handoff.](docs/screenshots/slide-02.png)](docs/screenshots/slide-02.png) |
| **06 · Technical stack** | **07 · What moves between GPUs** |
| [![The voice app, C++ runtime and Haru adapter above two L4 workers.](docs/screenshots/slide-06.png)](docs/screenshots/slide-06.png) | [![The 117.6 MB checkpoint contains the KV cache, recurrent state, speech codec and generation state.](docs/screenshots/slide-07.png)](docs/screenshots/slide-07.png) |
| **11 · What Lean proves** | **12 · Same answer, wrong state** |
| [![After a handoff the published frames and active state match an uninterrupted run.](docs/screenshots/slide-11.png)](docs/screenshots/slide-11.png) | [![A worker one frame behind can pass the trial and give the wrong answer next.](docs/screenshots/slide-12.png)](docs/screenshots/slide-12.png) |
| **13 · The GPU services market** | **15 · NVIDIA Snapshot, Dynamo and GPU Defrag** |
| [![The worldwide GPU as a service market estimate and forecast.](docs/screenshots/slide-13.png)](docs/screenshots/slide-13.png) | [![How restoring workers and resuming token generation compare with moving a live voice session.](docs/screenshots/slide-15.png)](docs/screenshots/slide-15.png) |

<details>
<summary><strong>Protocol verification · Slides 16–23</strong></summary>

| 16 · What counts as the same call? | 17 · Determinism and lossless restore |
| :---: | :---: |
| [![The theorem preserves outputs, frame order and model state.](docs/screenshots/slide-16.png)](docs/screenshots/slide-16.png) | [![The adapter copies the random generator along with the model state.](docs/screenshots/slide-17.png)](docs/screenshots/slide-17.png) |
| **18 · The invariant at each cursor** | **19 · Proof by induction** |
| [![Each worker must have the reference state for its own next input.](docs/screenshots/slide-18.png)](docs/screenshots/slide-18.png) | [![Lean checks all six ways to reach a protocol state.](docs/screenshots/slide-19.png)](docs/screenshots/slide-19.png) |
| **20 · The two lines behind the handoff** | **21 · A million matching replies** |
| [![Equal cursors let Lean substitute the source position for the destination position.](docs/screenshots/slide-20.png)](docs/screenshots/slide-20.png) | [![A stale worker can match every replay and still diverge after the trial.](docs/screenshots/slide-21.png)](docs/screenshots/slide-21.png) |
| **22 · The C++ handoff decision** | **23 · Safety and timing** |
| [![The router checks the replay, trial bytes, deadline and permission to switch.](docs/screenshots/slide-22.png)](docs/screenshots/slide-22.png) | [![A ten-minute call had identical outputs but one predicted 55 ms playback gap.](docs/screenshots/slide-23.png)](docs/screenshots/slide-23.png) |

</details>

## Present the demo

The interactive [pitch deck](http://127.0.0.1:7451/slides/) and [technical walkthrough](http://127.0.0.1:7451/) run locally with Node 22 or newer. They use the included measurements and need no cloud account.

```sh
npm ci --prefix web --ignore-scripts --no-audit --no-fund
node scripts/pitch.mjs
```

Use the arrow keys to navigate, **F** for full screen and **O** for the overview. On [slide 4](http://127.0.0.1:7451/slides/#4), press **P** to play or pause the recorded handoff. Drag the timeline to see frame 133 on A and 134 on B. [Slide 10](http://127.0.0.1:7451/slides/#10) opens the separate console. Start that server in another terminal using one of the modes below.

The [technical stack](http://127.0.0.1:7451/slides/#6) separates the C++ runtime and model adapter from the inference engine. The [state size slide](http://127.0.0.1:7451/slides/#7) compares the [contents of all three checkpoints](docs/live-migration.md#checkpoint-sizes-in-the-browser-test). [Lean verification](http://127.0.0.1:7451/slides/#11) shows what the protocol preserves. On the [counterexample](http://127.0.0.1:7451/slides/#12), replay the missing frame to see why matching answers alone are insufficient.

The [eight-slide proof walkthrough](http://127.0.0.1:7451/slides/#16) follows the 15-slide pitch. On slide 18, replay frame 133 to bring B level with A. Slide 20 shows the two lines of Lean that make the switch safe. On slide 21, change how many replies match before a stale worker takes over. Slide 22 lets you choose what happens when the two GPUs answer.

## Try it

Run from this directory. The console binds to [127.0.0.1:7450](http://127.0.0.1:7450/). Use Node 22 or newer.

| Mode | Command | What runs |
| --- | --- | --- |
| Recorded | `scripts/demo.sh --replay` | Saved audio from two L4s and the actual frame log. No cloud access. |
| Local | `scripts/demo.sh --local` | Builds and starts two local C++ workers and a router. The CPU echo is deliberately stateful. |
| Live | `scripts/demo.sh` | Private Cloud Run router and two on-demand L4 workers. Requires [connection settings](docs/deploy.md#connect-to-an-existing-deployment) and Google login. |

1. Open the [sample call](http://127.0.0.1:7450/?sample). For a quick live demonstration, click **Warm both GPUs**. Skipping this shows a cold destination starting while the first GPU keeps talking. Starting a GPU incurs charges.
2. Choose **Sample caller** to send the same four questions used in testing, or **Microphone** to talk. Use headphones with the microphone. Choose **Archel** when the local speaker profile is present.
3. Click **Start call**. Once Haru is speaking, click **Migrate A → B**. Watch the subtitles, GPU identifiers and handoff marker on the waveform. Click **Migrate B → A** to move back. Only the direction available to this call is enabled.
4. **End call** releases the session. **Save metrics** exports timings, device IDs and playout counters without audio or text. To evacuate every call on a worker, choose **Drain GPU**. Use **Return drained GPU to pool** before moving back.

Sample caller subtitles follow the recorded script. Haru’s subtitles come from its generated text tokens and follow audio playback. For live English microphone and readout captions, run `scripts/prepare-captions.sh` once before starting the console. It installs a local recognizer and checks the model archive digest. The recognizer runs on the CPU in a separate process and can mishear words. Its local socket is independent of the single cloud voice connection.

The sample caller is prerecorded. The two live modes process it in real time. Only the replay uses previously saved replies. The live demo uses a 240 ms playback buffer. Use 400 ms on an uneven link or 80–160 ms for less delay. On the synthetic input the console can also compare the complete reply stream against a saved single-GPU control. Microphone calls and readouts never use this comparison.

The user-facing connection is independent of the scheduler. A second terminal can drain the worker while the call is in progress.

```sh
node scripts/drain.mjs --status
node scripts/drain.mjs a
node scripts/drain.mjs a --uncordon
```

A drain waits for the router to report no remaining leases on that worker. It leaves admission closed. With no spare capacity, the call keeps running on the source and the operator command can time out. Check the session log for a positive release acknowledgment. The cloud platform decides when the underlying instance shuts down.

## Use a local reference voice

```sh
scripts/prepare-voice.sh "$HOME/Downloads/archel.mp3"
scripts/demo.sh
```

The first command builds a C++ encoder and verifies two byte ranges of the [pinned Haru GGUF](https://huggingface.co/sakasegawa/Haru-4B-GGUF/tree/fc026182f7bbfaa0400b2d44358a5e9e327b957f). It needs curl, Python 3 and FFmpeg in addition to the native build tools. Only the codec encoder and metadata are downloaded, about 698 MB. The resulting sparse file has the offsets of the full model and cannot be used for inference. To reuse a full local model, pass an absolute path in `HARU_MODEL`. To read the deployment bucket instead, set `HARU_GCS=gs://…/models/haru-q8.gguf` and `PROJECT`.

The recording must be 3–180 seconds of a single speaker you have the right to use. No transcript is needed. The local preset is named Archel. Preparation writes a local WAV, a speech.cpp-compatible `.voice.gguf` and a compact `.dfv` profile under the ignored `.work/voice/` directory. Restart the console after preparing it.

- **Voice** controls how Haru sounds. The bridge sends the encoded reference over the private connection once at call setup. It contains information from the recording and should be treated as private. Both GPUs then use the same conversation state.
- **Readout** controls who is speaking to Haru. Selecting it explicitly transmits the full recording as caller audio followed by eight seconds for a reply. **Microphone** and **Sample caller** leave the original recording on this computer.
- The checked-in replay uses a synthetic caller and the default Haru voice. A local private replay can be produced separately. No user audio is needed for builds, tests or cloud deployment.

## Build and test

Required tools include CMake 3.22+, Ninja, C++20, Boost.JSON 1.81+, OpenSSL, Bash and curl. Install pkg-config and libopus for compressed audio. A PCM path remains available without Opus. Use FFmpeg for offline verification and npm for the local bridge's pinned codec packages.

```sh
# macOS with Homebrew
brew install cmake ninja boost openssl@3 pkg-config opus ffmpeg
npm ci --prefix web --ignore-scripts --no-audit --no-fund
scripts/configure.sh
cmake --build build -j 3
ctest --test-dir build --output-on-failure -j 3
scripts/verify-results.sh
scripts/check-proof.sh  # requires Lean 4.24.0
```

On Ubuntu 24.04 the corresponding packages are `build-essential cmake ninja-build libboost-json1.83-dev libssl-dev libopus-dev pkg-config ffmpeg curl`. Install Node 22+ separately. No CUDA toolkit is needed for local protocol tests. The [cloud instructions](docs/deploy.md) pin the CUDA inference engine, weights and build stages.

## Measure a handoff

These commands use the running live console, two idle workers and the synthetic caller. They write recordings and traces under `.work/`. In local mode remove `--warm` and add `--echo` to both commands. For the custom voice add `--archel` to both commands. For the compressed link add `--opus` to both. Run the pair sequentially.

```sh
node scripts/bench.mjs --warm --render --out .work/control
node scripts/bench.mjs --render --control .work/control --out .work/moved \
    --move 11,22 --http-drain --drain 34 --max-gap 0
```

The second command fails on a missing cut, an unconfirmed release, a mismatch in the decoded samples, raw worker samples or model tokens, a bad sequence or a playout gap above the specified threshold. Each move restores a checkpoint and replays only the tail since that checkpoint. Every target output must match before promotion. The operator can also exercise a veto by adding `--veto 1` and leaving enough time before the first move for that transfer to finish.

`--render` runs the console's AudioWorklet code on an independent Node thread in real time. The separate `playout` array estimates gaps from recorded packet arrivals for several buffer sizes. Browser **Save metrics** measures the browser worklet directly. These are different measurements.

To enable the in-browser sample check, run `node scripts/index-controls.mjs .work/control` after recording an uninterrupted one-minute run on the GPUs. The browser must use the same voice, codec, model and seed. By default the browser prefers Opus, so use `--opus` for its control or open [PCM mode](http://127.0.0.1:7450/?pcm). You can pass both the PCM and Opus control directories for one voice together. This command replaces that voice's index. The reference index stays private. Refresh the console to load it.

For the three-call test use a two-slot deployment or `DF_SLOTS=2 scripts/demo.sh --local`. In a second terminal run `node scripts/pack.mjs` for the GPU service or `node scripts/pack.mjs --echo` for the shorter local test. This sends one operator drain with the destination already running a call. Each of three independently paced streams must match its own solo control.

The system covers planned migration while the source and the CPU publisher remain healthy. It has one scheduling domain with process-local reservations, one active slot per GPU by default (two on the current demo deployment) and a ten-minute call limit. A hard loss of the publisher or the only good GPU copy can interrupt a call. Haru is a conversational research model and its replies can be inaccurate or unclear.
