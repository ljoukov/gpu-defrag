# How a voice call moves between GPUs

**The call has one publisher and can temporarily have two executors.** A CPU router keeps the client connection open and decides which GPU's answer to send for each frame. During a planned drain, the destination restores the conversation and catches up. The router switches only after both GPUs produce the same answer on the first unpublished frame. The old GPU keeps serving until that decision.

A ten-minute test moved one call **13 times** between two L4s. The output matched uninterrupted inference for all 4,500 frames. The arrival times still predict one **55 ms playback gap** at a 160 ms buffer. Correct output and on-time playback are separate goals.

[Watch the one-minute recording](../evidence/example.mp4) · [Measurements](#what-the-recording-establishes) · [Lean proof and counterexample](#what-lean-proves) · [NVIDIA comparison](#how-this-compares-with-nvidias-november-2026-work)

## What moves

For Haru-4B, one step consumes 3,200 microphone samples at 24 kHz and produces 3,200 speech samples, a token and incremental text. Each step spans 133⅓ ms of audio. A useful way to think about the model is

```text
(new conversation state, reply) = step(weights, conversation state, incoming audio)
```

Both workers load the same immutable weights, about 6.6 GB in this experiment. The checkpoint carries only the changing conversation state. The first checkpoint in the recording was 65.9 MB, about 1% of the weights' size. A cold destination still needs its own copy of the weights.

| Stays in place | Moves with the conversation |
| --- | --- |
| Browser audio clock, client WebSocket, CPU router and optional network Opus streams | Haru's streaming speech encoder and decoder histories, last audio latent and token |
| Model weights and each worker's CUDA context, allocations and execution graphs | Populated attention key/value rows, recurrent matrices and convolution histories |
| Router's scheduling records and authority to publish | Decoder position, reference length in `state2`, random generator state, repetition history and partial text decoder state |

Copying just the generated words would lose the state of the waveform being spoken. Copying only the attention cache would also miss the model's recurrent memory. Even the layout matters. Haru stores attention values transposed, so the adapter copies the used rectangle of each tensor with its actual strides.

### Checkpoint sizes in the browser test

The [interactive slide](http://127.0.0.1:7451/slides/#7) uses the [one-minute Chrome run](../evidence/browser-3d.json) with a reference voice and the `state2` format. The reference voice adds context during initialization. This explains why its first checkpoint is larger than the default-voice example above.

The trace records each total in bytes and the next frame number. The breakdown below comes from the [adapter’s serialization layout](../src/haru.cpp), using the tensor shapes of the pinned model. The final row sums all serialized components.

| Bytes in the checkpoint | A → B after frame 74 | B → A after frame 204 | A → B after frame 319 |
| --- | ---: | ---: | ---: |
| Populated attention KV cache | 63,700,992 | 72,220,672 | 79,757,312 |
| Recurrent matrices | 50,331,648 | 50,331,648 | 50,331,648 |
| Recurrent convolution history | 2,359,296 | 2,359,296 | 2,359,296 |
| Speech encoder and decoder tensors | 1,230,104 | 1,230,104 | 1,230,104 |
| Generation state and format metadata | 6,761 | 7,015 | 7,247 |
| **Measured total** | **117,628,801** | **126,148,735** | **133,685,607** |

The model has 8 full-attention layers. Each populated row contains keys and values for each layer, for a total of 65,536 bytes per row. The prompt and reference start with 897 rows. The first 75 audio frames bring this to 972 rows, so the KV cache alone occupies `972 × 65,536 = 63,700,992` bytes. The 24 recurrent layers and 68 speech codec tensors keep fixed shapes. The small remaining header includes the random generator, recent tokens, partially decoded text, last latent, positions and schema metadata. The 6,623,102,720-byte model file stays on each worker.

## What we built and what we reused

We use the existing Haru model and pinned builds of [speech.cpp](https://github.com/nyosegawa/speech.cpp/tree/1b4b06cab367d55bbc5e97863ccee09bfac41ef1) and [ggml](https://github.com/nyosegawa/ggml/tree/2e0321200c448d94b3528ff69e432125967a8430) for inference. We [patched speech.cpp](../patches/haru-state.patch) to expose private state through C++ friend declarations and tensor accessors. The patch leaves the inference algorithm in place.

We built the migration runtime in C++20. The browser connects through a local authentication bridge to the CPU router. Cloud Run starts GPU workers on demand. A caller uses one connection across all moves. The [architecture](architecture.md), [wire protocol](protocol.md) and [deployment guide](deploy.md) cover the details.

- [The model interface](../include/defrag/model.hpp) separates `start`, `step`, `save` and `restore`. [The Haru adapter](../src/haru.cpp) defines the checkpoint layout, synchronizes the backend, copies live state into host memory and reconstructs a fresh dialogue on another device. A second, CPU-only echo adapter exercises the same interface.
- [The fleet scheduler](../src/fleet.cpp) packs calls into eligible slots, blocks admissions to draining workers, reserves capacity during a move and rechecks eligibility at promotion. With no spare slot, the call keeps running on the source. The default deployment has two private, on-demand Cloud Run L4 services with one slot each and a single CPU router. Cloud Run provisions and retires instances.
- [The worker protocol](../src/worker.cpp) transfers a single-use checkpoint through the router on a separate connection. The destination verifies the model revision, cursor, length and SHA-256. [The call controller](../src/call.cpp) retains new inputs, coordinates replay and decides whether to keep the original worker or promote the new one. Only [the router](../src/router_main.cpp) sends results to the client.

This is cooperative migration at inference-step boundaries. A new model needs an adapter that captures every dependency of its next step. The runtime cannot relocate an arbitrary running CUDA program. A job must leave externally visible effects to the publisher, since two GPUs may execute the same step.

## Follow one actual handoff

The [recorded run](../evidence/migrated.json) moved A → B → A → B. The final move began with an HTTP drain of A at 36 seconds. Frame numbers start at zero. Every cursor names the **next** input.

```text
Frame                 272       273 through 297           298      299 onward
GPU A                 answer    keep serving              trial    retire
GPU B                           restore, replay 273–297   trial    serve
Router publishes      A         A                         B        B
```

1. **Reserve B.** Check that it reports the same model signature and a different physical CUDA UUID. If B needs to start, A continues the conversation.
2. **Freeze after frame 272.** A captured 77,193,464 bytes at cursor 273. The capture took 76.7 ms in this run. It occupied the source between frames. The longer network transfer ran in the background.
3. **Keep answering.** While B restored and caught up, A answered frames 273–297. The router retained the corresponding inputs and hashes of the complete replies. B processed those 25 inputs in order and matched every hash. The median worker step took 37.6 ms against 133⅓ ms of incoming audio, leaving time to catch up. The current runtime abandons a move if the replay backlog would exceed 225 frames or 8 MiB.
4. **Decide frame 298 once.** Both GPUs computed it. The router allowed up to 15 ms of extra wait after A's answer, required identical bytes and checked that B was still eligible. It published B's result and advanced the ownership generation, called the epoch. A late or differing trial would have left A serving.
5. **Retire A.** The old worker acknowledged releasing the session. That frees a job slot. The platform controls when the underlying GPU instance shuts down.

The router spent **3.57 seconds** preparing and completing the switch. During that time the caller kept receiving replies. Frames 297 and 298 arrived **123 ms apart** and measured −19.1 and −19.5 dBFS RMS.

## What the recording establishes

A paced synthetic caller sent the same 60 seconds of audio to two independent sessions with seed 7. The [control](../evidence/control.json) stayed on A. The [migrating call](../evidence/migrated.json) changed physical L4 UUID at frames **121, 202 and 298**. The first two moves were requested over the socket. The third was the operator drain above.

| Check | Uninterrupted | Three handoffs |
| --- | ---: | ---: |
| Published frames | 450 | 450 |
| Output PCM samples | 1,440,000 | 1,440,000 identical to control |
| Token and incremental text pairs | 450 | 450 identical to control |
| Estimated total audio underrun with 160 ms buffered | 0 ms | 0 ms |
| Estimated total audio underrun with 100 ms buffered | 29.368 ms | 16.965 ms |

The first handoff had a 226.8 ms gap between packet arrivals. Having audio already queued absorbed that delay in the 160 ms calculation. A larger buffer adds latency. The 100 ms results show why exact samples alone cannot establish smooth playback. These are estimates from [packet timestamps](../evidence/example.json), with no listener study or general guarantee of inaudibility. The difference between two runs cannot establish that moving a call improves network timing.

A separate [one-minute regional run](../evidence/regional-60/migrated.json) recorded captures of 7.7, 9.1 and 8.9 ms. Both one-minute examples above use the default voice and checkpoint format `state1`. The [current adapter](../src/haru.cpp) uses `state2` and records the length of an optional reference voice. The router requires matching versions.

Recheck the [FLAC](../evidence/example.flac), frame hashes, ownership changes and playout calculation with Node.js 22+ and FFmpeg. The two `--saved` commands validate the regional reports, digests and timing logs, including the ten-minute run below. The final command checks the repository's proofs with Lean 4.24.0. All four commands run offline from the repository root with those tools installed.

```sh
node scripts/verify-example.mjs
node scripts/collect-probe.mjs --saved evidence/regional-60
node scripts/collect-probe.mjs --saved evidence/regional-600
scripts/check-proof.sh
```

### Longer and reference-voice tests with `state2`

The [ten-minute control](../evidence/regional-600/control.json) and [ten-minute migrated run](../evidence/regional-600/migrated.json) have matching input, output PCM, raw frame and token/text digests. The migrated run committed twelve moves and a final drain. All thirteen source releases were acknowledged. As context grew, the first and last checkpoints were 82.2 MB and 342.1 MB. Preparing the first destination took 33.3 seconds while the source kept serving.

The [arrival log](../evidence/regional-600/migrated.timing.json) shows a 348.7 ms interval ending at frame 2,374, during the seventh move. That move captured at cursor 2,365 and switched at 2,474. With 160 ms of headroom the estimated underrun was **54.96 ms** at frame 2,374, versus zero for the [control](../evidence/regional-600/control.timing.json). This locates the delay during the overlap, well before the switch. The model step took 38.0 ms of the 256.7 ms the router spent waiting for that frame from the worker. The trace alone cannot identify the cause.

In a separate local reference-voice test, the 450 input frames, output PCM and token/text pairs matched the control across switches at 91, 193 and 334. With 160 ms of headroom, the [Node renderer](../scripts/render-clock.mjs) running the [audio worklet](../web/audio.js) logged 0 ms of underrun in the moved run and 85.3 ms in the control. These are renderer counters from one pair of runs. The private recordings are excluded. The [benchmark instructions](../README.md#measure-a-handoff) explain how to repeat this test with another voice.

## What Lean proves

[Migration.lean](../proof/Migration.lean) models a single publisher, an arbitrary fixed input stream and a deterministic step function. Its `lossless` premise says that saving and restoring any state gives back that same state. Including the random generator in the state makes probabilistic sampling compatible with this model when both devices compute deterministically.

**`Defrag.continuity` proves a property of every reachable session, after any finite schedule of publications, snapshots, replay steps, abandoned attempts and promotions.** If `next = k`, the visible sequence equals the first `k` outputs of uninterrupted execution with frame numbers exactly `0 … k−1`. The active worker also has the reference state at `k`. The proof handles repeated migrations with no fixed bound on their count.

The key inductive fact is that the shadow, a second copy of the job, has the reference state **at its own cursor**. At promotion the proof uses `caught`, the equality of the two cursors, to conclude the shadow also has the right state for the next publication. The corresponding [C++ barrier](../include/defrag/call.hpp) checks

```text
snapshot < target  and  target = source = next input
```

The first condition requires a nonempty verified overlap. The second prevents a stale worker from taking over. Under perfect restore and deterministic execution, cursor alignment already implies state equality. The runtime still checks actual outputs to detect violations of those assumptions. The smaller `Defrag.trial_output` lemma establishes agreement on the handoff frame from equal answers alone.

### Why even a long run of matching answers can be misleading

Consider a toy inference job that increments a private counter on every input. It usually emits zero. On a special input it emits the counter's value **before** incrementing it.

| Event | A's counter | B's counter | Answer |
| --- | ---: | ---: | --- |
| Freeze at zero, then publish and replay five ordinary frames | 5 | 5 | All five match |
| A answers one more ordinary frame before B catches up | 6 | 5 | A emits zero |
| Hypothetical handoff despite B being one behind | 7 | 6 | Both emit zero on the trial |
| The next input asks for the counter | 7 before stepping | 6 before stepping | A would say 7, B would say 6 |

The following **Lean example in this document** proves this for **every positive overlap length** `n`. It constructs a reachable prefix with a lossless adapter, an eligible target and `n` successful replays. After one more primary publication it calls `promote` directly, bypassing the cursor check in `Reach.commit`. The visible trial result agrees, yet the next result differs. This demonstrates why the specification needs the catch-up condition. The bad transition is intentionally excluded by the implemented protocol.

<details>
<summary>Run the checked counterexample with Lean 4.24.0</summary>

This extension uses the definitions in `proof/Migration.lean`. Run the shell block below the example from the repository root. It appends the example in memory and leaves the proof file unchanged.

```lean
namespace Defrag.Stale

def counter : Adapter Nat Bool Nat where
  initial := 0
  step n reveal := (n + 1, if reveal then n else 0)
  roundtrip := id
  lossless _ := rfl

def allow (_ : Session Nat Nat) : Prop := True
def shadow (n : Nat) : Shadow Nat := ⟨0, n, n⟩
def synced (xs : Nat → Bool) (n : Nat) : Session Nat Nat :=
  ⟨n, 0, n, some (shadow n), transcript counter xs n⟩

theorem countAt (xs : Nat → Bool) (n : Nat) : stateAt counter xs n = n := by
  induction n with
  | zero => rfl
  | succ n ih => exact congrArg Nat.succ ih

theorem overlap (xs : Nat → Bool) (n : Nat) :
    Reach counter xs allow (synced xs n) := by
  induction n with
  | zero =>
    have h : Reach counter xs allow ⟨0, 0, 0, none, []⟩ := .start
    exact Reach.freeze h rfl
  | succ n ih =>
    have len : (transcript counter xs n).length = n := by
      simpa using congrArg List.length (numbering counter xs n)
    have step := Reach.replay (d := shadow n) (Reach.publish ih) rfl
      (Nat.lt_succ_self n) (by simp [primary, synced, shadow, len])
    simpa [synced, primary, advance, shadow, transcript, countAt] using step

def reveal (n i : Nat) := decide (i = n + 2)
def source (n : Nat) := primary counter (reveal n) (synced (reveal n) n)
def unsafeCut (n : Nat) := promote counter (reveal n) (source n) (shadow n)
def safeStep (n : Nat) := primary counter (reveal n) (source n)

theorem stale_counterexample (n : Nat) (positive : 0 < n) :
    Reach counter (reveal n) allow (source n) ∧
    (source n).shadow = some (shadow n) ∧
    (shadow n).snapshot < (shadow n).next ∧ allow (source n) ∧
    (shadow n).next + 1 = (source n).next ∧
    (unsafeCut n).visible = (safeStep n).visible ∧
    (primary counter (reveal n) (unsafeCut n)).visible ≠
      (primary counter (reveal n) (safeStep n)).visible := by
  refine ⟨Reach.publish (overlap _ n), rfl, positive, True.intro, rfl, ?_, ?_⟩
  · apply trial_output
    simp [source, synced, primary, counter, reveal]
  · intro same
    have last := congrArg List.getLast? same
    simp [primary, unsafeCut, promote, source, safeStep, synced, shadow, counter, reveal] at last

#print axioms stale_counterexample
end Defrag.Stale
```

```sh
(
  cd proof || exit 1
  checker=${LEAN:-lean}
  if [ -z "${LEAN:-}" ] && [ -x ../.work/lean-core/bin/lean ]; then
    checker=../.work/lean-core/bin/lean
  fi
  {
    cat Migration.lean
    printf '\n'
    awk '/^```lean$/ {show=1; next} /^```$/ {show=0} show' ../docs/live-migration.md
    printf '\n#check Defrag.Stale.stale_counterexample\n'
  } | "$checker" -DwarningAsError=true --stdin
)
```

The example succeeds when Lean accepts `stale_counterexample`. The axiom reports use only standard Lean axioms and contain no `sorryAx`.

</details>

**Proof boundary.** Lean checks the abstract protocol. Lossless Haru restoration, deterministic GPU kernels, the correspondence between C++ and Lean, network delivery, completion time and recovery after a hard failure remain outside the theorem. The [proof guide](../proof/README.md) maps transitions to the implementation. The [C++ tests](../tests/protocol.cpp) separately check the real barrier over 16,796 legal orders of ten publications and ten replays, plus failure cases. The [Haru round-trip test](../tests/haru_check.cpp) compares a restored snapshot, 15 continuation outputs and the final serialized state digest.

## How this compares with NVIDIA's November 2026 work

Two November publications address different parts of a drain. **Dynamo request migration** is the closest match for an existing call. **Snapshot** is relevant when the destination still needs to start.

| Mechanism | Unit and recovery method | Consequence for a call |
| --- | --- | --- |
| [NVIDIA Snapshot, November 10](https://developer.nvidia.com/blog/start-and-restore-gpu-workloads-in-seconds-with-nvidia-snapshot/) | Checkpoint a prepared Kubernetes workload, including its process and GPU state. Restore a replica on a node with the same GPU model and driver, skipping initialization such as loading weights and capturing graphs. | A [quiescent workload checkpoint](https://github.com/ai-dynamo/snapshot/blob/main/docs/reference/workload-contract.md) could help prepare B on Kubernetes. Selecting which GPU supplies frame 298 during an active conversation is a separate problem. Our Cloud Run deployment does not use Snapshot. |
| [NVIDIA Dynamo, November 19](https://developer.nvidia.com/blog/reducing-rollout-bottlenecks-in-reinforcement-learning-with-nvidia-dynamo/) | For eligible in-flight generations, the [frontend](https://docs.nvidia.com/dynamo/knowledge-base/concepts/fault-tolerance/request-migration-architecture) tracks prompt and emitted tokens, adjusts the remaining generation budget and resubmits on a healthy worker. | [Worker loss or expiry of the shutdown grace period](https://docs.nvidia.com/dynamo/kubernetes/fault-tolerance/request-migration) can trigger recovery. The generated text prefix alone cannot reconstruct Haru's incoming microphone signal, sampling state or speech codec histories. |
| [NVIDIA vGPU live migration](https://docs.nvidia.com/ai-enterprise/release-9/latest/infra-software/vgpu/features/live-migration.html) | The hypervisor moves a VM with its virtual GPU between compatible hosts. | The guest moves as a unit. Individual sessions within it share the placement decision. |
| GPU Defrag | One full-duplex conversation. Transfer the mutable state, replay recent microphone frames, compare the outputs and change the active worker at a single frame boundary. | A stays available until B passes the trial. This costs temporary capacity on two GPUs and assumes A and the router survive. A hard loss of the only good copy can interrupt the call. |

Replica startup time, time to release a GPU and the caller's audible gap measure different things. The recording gives no head-to-head performance comparison with NVIDIA.

## What is distinctive here

Prior systems already move inference in progress. [Llumnix, §4.2](https://www.usenix.org/system/files/osdi24-sun-biao.pdf#page=6) overlaps key/value cache transfer with decoding. [ServerlessLLM, §5.2](https://www.usenix.org/system/files/osdi24-fu.pdf#page=8) transfers token history to rebuild context. [GDNShift, November 2026](https://arxiv.org/abs/2611.26153) studies how to move recurrent state and attention caches together, including catch-up from ordered updates.

Our contribution is the combination for **a continuously listening and speaking job**. We capture the speech and model state together, verify the new worker against the actual audio already published, and keep a single decision point for each frame. The Lean model explains why the new state can produce the same future outputs given the same future inputs. The recording checks the resulting waveform against uninterrupted inference. General GPU support, savings across a loaded cluster and recovery from a lost router remain open.
