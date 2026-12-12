# Measurements from the live service

On 12 December 2026, two private Cloud Run workers in `europe-west1` ran the pinned Q8_0 Haru-4B on separate NVIDIA L4 GPUs. Each caller kept one WebSocket to a CPU router. All frame numbers here start at zero.

**[Watch the recorded call](../evidence/example.mp4) · [Listen to the lossless two-channel recording](../evidence/example.flac) · [Run your own call](../README.md#try-it)**

## What was compared

A synthetic English caller sends exactly 3,200 mono samples every 133⅓ ms. With the voice, initial seed, weights, input and codec fixed, we compare an uninterrupted run and a separate run with migrations. A successful pair has identical input, raw GPU audio, delivered PCM, token IDs and incremental text. No muting around a switch, silencing a partial frame or replaying previously published speech is permitted. The two runs can have different delivery times even when their waveforms match exactly.

- **Content** is checked on every frame. Independent SHA-256 values cover complete streams. An epoch change must name a different physical CUDA UUID. It must also have a nonempty verified tail and an acknowledged release of the old session.
- **Playback** is a separate test. After an initial buffer, the audio thread consumes samples at 24 kHz. When it needs a sample and none is available, it counts one missing sample and inserts silence. It still plays the late samples. Normal model silence counts as delivered audio. A continuous waveform in a file alone cannot establish uninterrupted playback.
- **Time** uses monotonic clocks at each endpoint. Round trip starts when a complete frame is sent. It excludes initial capture, playout buffering, model startup and the model's decision to start speaking. Capture time includes the router's freeze RPC. Total migration time includes preparation, transfer, restore, verification and the commit decision while the source continues answering.

## Live browser measurements

**[Final 3D demo in Chrome](../evidence/browser-3d.json)** — Archel, Opus, synthetic caller, 240 ms of initial headroom. The call moved A → B → A → B at frames 134, 268 and 386. Both the raw worker samples and the decoded audio matched the uninterrupted control, as did the input and token stream. The worklet consumed 1,440,000 samples with zero underruns. Its first reply sample played 480 ms after capture started. This includes input framing and the initial buffer. It does not measure time to the first spoken word. The GPU steps took 38.7 ms at p95. Round trip was 124.7 ms at p95. Copy and catch-up ran in the background for 8.23, 8.59 and 9.00 seconds in total per handoff. All three old leases were released. This measured the render graph with speaker gain at zero.

### Earlier 160 ms run

Chrome ran the synthetic caller with the local reference voice and Opus over the network. The device graph used zero speaker gain during automated checks, with the same live capture and render clocks as the normal console. No microphone was opened. [Browser counters and all 450 packet timings](../evidence/browser.json) are included without voice, text, embeddings or model tokens.

| Browser measurement | Result |
| --- | --- |
| Source and target CUDA UUID prefixes | `42dfd4cf` → `0eb686dd` → `42dfd4cf` → `0eb686dd` |
| First frame from each new GPU | 101, 225, 353 |
| Verified prior frames per move | 60, 63, 68 |
| Size of live state | 115.4, 123.3, 131.4 MB |
| Capture at the source | 11.9, 13.6, 13.3 ms |
| Total time to switch | 8.32, 8.58, 9.37 s |
| Extra wait for the destination on the cut frame | 0.09, <0.01, 0.39 ms |
| Worker step / client round trip, p95 | 40.0 / 128.8 ms |
| Browser playback with 160 ms of initial headroom | 1,440,000 reply samples consumed, 128 samples of inserted silence (5.33 ms) |

The only underrun was during the second transfer, well before frame 225. The slowest reply at that point was frame 191 with 218.8 ms round trip, including 43.1 ms from the regional router to the worker and back. The original metric export measured ordering and playback. The full byte comparison for this voice was a separate pair of calls.

## Uninterrupted and migrated runs

The repository recording uses the default speaker. The local reference recording is kept on the machine that prepared it. The reference was encoded locally. Only the synthetic caller and encoded conditioning data went to the private service for that test.

| Run | Moves | PCM samples compared | p95 round trip, control / migrated | Gap at 160 ms, control / migrated | Method |
| --- | ---: | ---: | ---: | ---: | --- |
| [Public recording](../evidence/migrated.json) | 3 | 1,440,000 | 137.2 / 142.5 ms | 0 / 0 ms | Arrival estimate |
| Private reference, PCM | 3 | 1,440,000 | 146.9 / 112.6 ms | 85.3 / 0 ms | Real-time Node audio thread |
| Private reference, Opus and one refused destination | 2 | 1,440,000 | 75.3 / 92.9 ms | 0 / 176.0 ms | Real-time Node audio thread |
| [Regional one minute](../evidence/regional-60/migrated.json) | 3 | 1,440,000 | 47.1 / 52.3 ms | 0 / 0 ms | Arrival estimate |
| [Regional ten minutes, 1 MiB blocks](../evidence/regional-600/migrated.json) | 13 | 14,400,000 | 47.4 / 50.2 ms | 0 / 55.0 ms | Arrival estimate |
| [Regional ten minutes, 128 KiB blocks](../evidence/regional-600-fine/migrated.json) | 13 | 14,400,000 | 47.3 / 48.7 ms | 0 / 0 ms | Arrival estimate |

All six pairs in the table matched every output sample and token. The public recording predates the page-locked capture buffer. Its first new frames were 121, 202 and 298. The [lossless audio](../evidence/example.flac) has the caller on the left and Haru on the right. The MP4 is a presentation mix. The local and public videos show the model's sample timeline. Use the packet traces and audio-thread measurements to assess transport jitter.

In the private PCM run the cuts were at frames 91, 193 and 334. At the second switch the model signal was −24.7 dBFS RMS before and −23.3 after. At the third it was −25.4 and −19.7. Haru was producing substantial speech across these switches. The first switch was relatively quiet. The private Opus trial also tested an operator cordoning the reserved destination during transfer. The router vetoed promotion after 59 matches, kept epoch 0, then completed two subsequent moves. The 176 ms deficit occurred early during the vetoed transfer. The worst round trip was 407 ms. The GPU inference time never exceeded 42 ms.

A previous browser attempt on the uncompressed connection stopped when an approximately two-second network stall exhausted its backlog limit. The current client displays a delay warning, continues sending bounded input, and stops after eight seconds outstanding. Increasing the initial playback buffer reduces sensitivity to jitter and adds latency. There is no guarantee of a gap-free call on an arbitrary network.

## Long runs and design changes

The in-region CPU probe removes the laptop link. It computes estimated gaps from packet arrivals and a fixed playout clock, without an audio device. Cloud job logs contain timing blocks and hashes. The collector checks counts, epochs, UUIDs, cuts, release acknowledgments, checksums and the derived gap. It cannot independently reconstruct audio from those metrics. Execution names identify the original runs.

| Execution | Observation |
| --- | --- |
| `gpu-defrag-probe-vdvzz` | Three switches over 60 seconds. Page-locked staging captured 65.9–77.1 MB in 7.7–9.1 ms. The earlier recording had taken 63.9–76.7 ms for similar sizes. |
| `gpu-defrag-probe-bh9mv` | Exploratory ten-minute run. All frames matched, but the test failed its expected move count. A cold startup of about 33 s caused overlapping requests to coalesce. Ten of twelve requested moves completed. A 327 ms round trip produced 121.6 ms estimated underflow. |
| `gpu-defrag-probe-fn5nb` | Spaced requests and sender pacing at 24 MiB/s. All 13 transfers committed, verifying 1,431 replayed frames. Checkpoints grew from 82.2 MB to 342.1 MB, 2.78 GB in total. One 55 ms underflow was projected at frame 2374 during the copy that committed at 2474. |
| `gpu-defrag-probe-rfz5p` | With 128 KiB blocks at the same pacing limit, all 13 moves succeeded. The first destination took 33.48 s to come online while the source served the call. The final 337 MB checkpoint committed at frame 4415. The 160 ms playout estimate showed no deficits. The 100 ms estimate showed 7.94 ms. Each configuration is a single measurement. |

## Recheck the evidence

Run these offline from the project root with Node 22+ and FFmpeg. Only the local reference check requires the local private recording.

```sh
node scripts/verify-example.mjs
node scripts/verify-browser.mjs
node scripts/verify-browser.mjs evidence/browser-3d.json
node scripts/collect-probe.mjs --saved evidence/regional-600-fine
node scripts/collect-probe.mjs --saved evidence/regional-60
node scripts/collect-probe.mjs --saved evidence/regional-600
node scripts/verify-example.mjs .work/voice/replay
```

The [test commands](../README.md#build-and-test) also exercise a corrupt or reused checkpoint, stale input, replay mismatch, delay, lost release acknowledgment, target drain, multiple calls, startup cancellation, backpressure, and the real browser worklet against a controlled sample clock. The [Lean theorem](../proof/README.md) establishes a conditional publication property. These measurements test specific adapter and hardware configurations. There was no human listener study, sudden GPU power loss, or claim of equivalent behavior on another GPU generation.
