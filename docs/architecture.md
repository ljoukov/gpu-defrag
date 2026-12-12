# A movable inference session

The unit of scheduling is a **job** with a stable ID, a step function, and enough state to resume at the next step. A developer supplies `Model::start(seed, initialization)`, `Job::step(input)`, `Job::save()` and `Model::restore(bytes, next)`. The control plane never reads a tensor. This lets the same C++ code run a full-duplex voice session on CUDA or a stateful delay line on a laptop.

A step must be deterministic for compatible devices, with all randomness carried in job state. It may mutate only its own state. The router alone publishes effects. Replicating a step that directly charges a card or sends a network message would break that contract. The checkpoint boundary is between finished inference steps. This system requires an adapter for each workload and does not suspend arbitrary CUDA processes or live kernels.

## Topology

```
 browser                     private Cloud Run services in one region
 24 kHz PCM            ┌─────────────────────────────────────────────────────┐
   │                   │        stable CPU router                            │
   ├── localhost ──────┼──────► one writer per job                           │
   │   IAM bridge      │        ordered input, leases, GPU admission          │
   │                   │             │                     │                  │
   │                   │        primary RPC           standby RPC             │
   │                   │             ▼                     ▼                  │
   │                   │        GPU worker A           GPU worker B            │
   │                   │        resident model        same resident model     │
   │                   │        job at (e,n)          job at (e+1,n')         │
   │                   │             │                     ▲                  │
   │                   │             └── bounded relay ────┘                  │
   │                   │                 on router CPU                        │
   │                   └─────────────────────────────────────────────────────┘
   └── POST /v1/workers/a/drain  →  stop admissions, move every active job
```

The browser owns one WebSocket for the entire call. The local bridge attaches a Google-issued identity token on connection. The browser and the GPU worker exchange PCM with their respective CPU endpoints. The regional connection supports lossless PCM or a continuous pair of 32 kb/s Opus streams. In reference mode the local bridge inserts a binary speaker profile before the first audio frame. Cloud Run checks IAM on the frontend. The router uses its own service identity to dial the workers over TLS. No microphone audio, state or token is put in Cloud Storage. The private build bucket holds the weights and source archives. Worker logs identify devices. Router logs contain move timings and state hashes. Benchmark recordings are explicit local output from a synthetic fixture.

Each worker is a named service with a maximum of one instance and minimum of zero. Calling an idle endpoint can start it. The session manager uses a capacity reservation per active, staging and retiring lease. It packs onto the most occupied eligible worker with room. Draining forbids new admissions and prompts the existing calls to reserve elsewhere. With no spare slot they keep running. A failed drain retries after ten seconds. Returning a node to the pool enables admissions again. A one-off move leaves admission policy unchanged.

Workers can advertise more than one session slot. A physical device participates in at most one transfer at a time, including replay and release. This bounds competition for the staging buffer, copy channel and spare compute. The worker serializes backend access at step boundaries. Its immutable weights and tokenizer are shared. Each caller has its own sampler, detokenizer, attention cache, recurrent state and codecs.

Concurrent one-off requests for an already moving job coalesce. A persistent drain remains in effect until uncordoned for the lifetime of this router. An in-flight destination that starts draining is rejected at promotion. A job waiting for capacity stays on its original worker.

The example runs one scheduling domain on one CPU instance. Cloud Run can replace instances. The router's in-memory reservations and cordons live only as long as that process. Worker capacity is enforced independently, and a checkpoint lookup routed to another instance fails safely. Durable placement, consensus between multiple routers and reconnection after an ingress loss are outside the current guarantees.

## A handoff at frame k

A cursor `(id, epoch, next)` names the **next** input. Both ends check it on every worker operation. A fresh call starts at epoch zero. Each worker runs one serial command stream per lease. Inputs and outputs have no hidden queue on the GPU side.

1. **Prepare.** The scheduler reserves a target. A background thread waits for the model to be ready and checks the model signature and physical device ID. A cold start can take much longer than a frame. The source keeps processing the call.
2. **Capture.** Immediately after sending frame `s-1`, the router asks the source to freeze at `s`. Device work is synchronized. The worker borrows an immutable, page-locked host buffer prepared at warm-up, copies the live state into it and returns a random, single-use ticket. If the buffer is unavailable, a separate allocation preserves the outstanding copy. This short device copy is on the serial path. The network transfer is asynchronous.
3. **Transfer.** The copier opens a separate connection to claim the ticket. It streams a size-bounded snapshot through the CPU router to the target in 128 KiB blocks with backpressure. A final application acknowledgment keeps the source from closing the socket while a proxy still has bytes buffered. The cloud configuration paces the sender at 24 MiB/s, leaving bandwidth for primary inference RPCs. Each service has one slot by default. The cap applies across downloads from that worker. The destination checks the revision, length, SHA-256 and cursor before accepting the state at epoch `e+1`. It rebuilds its device tensors and execution context. The source concurrently responds and the router journals fresh inputs and hashes of the actual outputs.
4. **Catch up.** The target computes just the tail since the checkpoint. Every replayed output must hash to the source output, including token, incremental text and all 3,200 PCM samples. The tail is bounded by 225 frames and 8 MiB. A replay gap, mismatch or overflow abandons the attempt. A shadow cannot publish to the browser.
5. **Validate and commit.** The target must have matched at least one complete tail frame and have reached exactly `k`. Both GPUs now process input `k` concurrently. After receiving the source answer, the router budgets up to 15 ms of additional wait for the target. It requires byte equality and asks the scheduler to promote the reserved device under its lock. The target must still be eligible. If any of these conditions fail, the source answer is used and ownership stays unchanged. A late trial becomes one more unpublished shadow computation. Its result must match the now published source frame before another trial can begin. This allows a busy target to catch up again without copying the entire checkpoint. The fourth deadline miss aborts the attempt, as does a mismatch or veto. On success, frame `k` is published from the destination and the epoch advances once. The source has also consumed input `k`, so both lease cursors now point to `k+1`.
6. **Release.** The copier frees the previous job in the background. A positive acknowledgment sets `retired`. A lost acknowledgment is reported separately and can never roll the call back. Releasing a session frees its tensors and slot. Cloud Run determines when the model instance and GPU scale to zero.

For example, a snapshot after frame 50 has `s=51`. If the original worker answers through frame 63 during transfer and catch-up, the shadow verifies exactly frames 51 through 63. Its first published frame can be 64. The user receives one packet per input even though the two GPUs computed some of them twice.

## Checkpoint contents

`src/haru.cpp` defines a versioned format for the pinned Haru-4B Q8_0 model and English persona. The patch to speech.cpp exposes the mutable state through narrowly scoped accessors. The worker verifies the entire model's SHA-256 at startup.

| State | Why it is needed |
| --- | --- |
| Decoder row count, reference length, dialogue frame, token and last audio latent | Position, next embedding and conditioning |
| Attention keys and transposed values for populated rows only | Context of prior user and model audio |
| Recurrent delta-rule matrices and convolution states | Qwen3.5 layers that retain information outside attention |
| Streaming codec encoder and decoder histories | Continuity of waveform analysis and synthesis at the boundary |
| Mersenne Twister, repetition history and incremental text decoder | Same future sampling, penalties, partial UTF-8 text and whitespace |

Tensor bytes are copied by live rectangle using the actual strides. In particular, a prefix of the value tensor's backing allocation would lose most heads. No pointers, unpopulated cache, execution graphs, CUDA context or model parameters go over the checkpoint link. The target constructs a new dialogue, allocates the same capacity, restores rows and hidden tensors, then synchronizes. It never replays the original prompt or complete conversation.

The current schema assumes the same model hash, engine build, numeric settings, persona and little-endian layout. The experiment uses matching L4 devices and rejects the same CUDA UUID at both ends. Different GPU generations, changed kernels or quantization can alter floating point results. Exact replay rejects detected differences. Matching a finite tail provides evidence of continuity under the adapter contract. It cannot establish hidden-state equivalence for arbitrary models.

## Voice and transport state

The optional reference comes from the pinned Haru codec encoder. At call creation the local bridge sends a binary profile with the codec fingerprint, latent dimension, reference length, quietest frame and 64 float means per frame. Treat these as private audio data. Haru uses a seeded sample of the means in its prompt. The destination gets their effect in the checkpoint rows and recurrent memory, together with the exact post-sampling RNG state. It never asks the caller to provide the voice again.

A GPU frame is 3,200 samples, or 133⅓ ms at 24 kHz. The speech codec inside Haru migrates. The optional network codec stays on the two stable CPU endpoints. A 10 ms Opus packet contains 240 samples. Senders therefore emit 13, 13, then 14 packets per step, carrying 80, 160, then zero samples forward. Receivers start with 160 zero samples and preserve their residual samples across steps. Opus changes what Haru hears, so separate calls using PCM and Opus can give different replies. The paired tests use identical codecs and check both the worker PCM hashes and the post-transport waveform.

The browser captures on its audio thread and starts consuming replies after the selected initial headroom, 240 ms by default in the live console. The command-line benchmark defaults to 160 ms. An empty queue thereafter increments the exact missing sample counter, including any underflow during a natural pause. It never duplicates the previous sound, removes a response, or hides a stall with a cross-fade. Timing sweeps on saved traces are estimates. The `--render` option drives the same worklet with 128-sample quanta on a Node worker thread. Chrome exports the actual worklet counters and compares complete synthetic samples to a matching uninterrupted baseline when one is present. None of these measurements is a listener assessment.

## Boundaries for verification

The small `Barrier` in `include/defrag/call.hpp` separates safety from CUDA, transport and timing. The [Lean specification](../proof/README.md) models the publisher as a transition system under deterministic step and lossless restore assumptions. It proves the prefix property for arbitrary finite schedules. The correspondence to the C++ implementation is tested separately.

- A snapshot, verified frontier and source frontier satisfy `s ≤ verified ≤ source`. Publication advances only `source`. Replay can advance only the next outstanding `verified` position after a match.
- Promotion requires `s < verified = source = k`, identical trial output at `k` and a live reservation on an eligible node. The old lease can only be retired. An abort preserves the live owner.
- A published prefix is contiguous. Given an exact restore and deterministic steps, induction over the verified tail gives equality to a single uninterrupted execution. Since only one writer can publish, discarding all but one trial answer preserves that prefix.
- Safety does not require a bounded network delay. Progress requires a healthy source and ingress, a compatible target with free capacity, and a replay rate above ingress long enough to empty the journal. The trial budget bounds the extra wait for the destination after the source replies. Scheduler delays, source failures and general network jitter are a separate concern.

This is planned live migration. A hard source loss before the new lease takes over can still drop a call. Production preemption handling would need advance drain notification with adequate lead time, or a continuously replicated checkpoint and input log. The design keeps redundant GPU work confined to migrations.
