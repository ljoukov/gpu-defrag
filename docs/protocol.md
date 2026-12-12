# Wire contract and operator controls

The stable endpoint is the CPU router. All sample numbers below use 24,000 Hz, mono, signed little-endian PCM16. A step covers 3,200 samples. WebSocket messages are binary, including the UTF-8 JSON control messages. Use a 64-bit integer for every sequence number. Each counter denotes a zero-based frame except where it explicitly denotes the next frame.

## Local bridge

The default origin is `http://127.0.0.1:7450`. The bridge binds to loopback, checks the Host and browser origin, and forwards an allowlist of routes. Anyone able to run programs on the local account may use the bridge. Do not publish or tunnel this port. The browser never has to manage a Google token. Use HTTPS and an authorized ID token when talking directly to a private Cloud Run endpoint.

| Request | Effect |
| --- | --- |
| `GET /config` | Local mode, region, replay and voice availability. No endpoints or credentials. |
| `GET /v1/fleet` | Workers, reserved slot counts, admission state and live positions. Includes support for Opus and speaker profiles. |
| `POST /v1/workers/a/drain` | Close admission on A and ask all affected jobs to move. Returns the current fleet. Substitute B using lowercase `b`. |
| `POST /v1/workers/a/uncordon` | Open admission on A. Does not move existing calls back. |
| `POST /warm` | Wait for both GPU workers to load the model. Cloud console only. |
| `GET /readout.wav` | Local reference recording converted to PCM. Available only on the configured local console. |
| `GET /example.mp4` | Recorded, instrumented call. Local private replay when prepared, otherwise the bundled recording. |

An HTTP 200 from the drain request means the router accepted the request. Wait for `workers[].used == 0` while `draining == true` to check that no active, staging or retiring reservations remain. An acknowledgment from the old worker is a separate observation, reported as `move.retired`. Production orchestration must also confirm that an unacknowledged lease is gone before destroying its node. A minimum of zero instances allows the platform to reclaim idle devices without the application terminating a VM.

## Voice WebSocket

Open `/v1/call?seed=25&voice=1&codec=opus`. The parameter order is fixed. Remove `&voice=1` for the base Haru voice and `&codec=opus` for PCM. A plain `/v1/call` uses a random seed with the default voice and PCM. The version in `ready.model` must match across workers.

1. On the localhost bridge, the client waits for a greeting before sending any audio. For a **direct router connection** with `voice=1`, first send exactly one binary profile message. The local bridge does this itself. The profiles are never returned to a browser.
2. The router replies with a JSON `ready` event containing `id`, `node`, `uuid`, `device`, `model`, `setup_ms`, `seed`, `samples`, `sample_rate`, `reference` and `codec`. A rejected call gets a JSON `error` event.
3. Each input message has an unsigned LE64 sequence starting at zero, a one-byte operation and the audio. The browser and CLI always submit 6,400 PCM bytes per step to the local bridge. A direct Opus connection uses the packetization below.
4. Each reply is LE32 metadata length, UTF-8 JSON of exactly that length, then the audio. Exactly one reply is published per accepted audio input on a healthy connection. Validate the sequence before playing any audio. The UI has a bounded backlog and never retries a missing input.
5. End with the next LE64 sequence and operation 3, no audio bytes. Keep reading until the JSON `ended` receipt. The caller is responsible for closing after the receipt. Disconnecting also releases the scoped worker lease.

| Operation byte | Effect |
| --- | --- |
| 0 | Ordinary audio |
| 1 | Drain the current worker while processing this audio |
| 2 | Request one move without changing the worker's admission state |
| 3 | Release and end, with no audio payload |

Multiple one-off move requests during an active migration coalesce. Use a drain to express persistent intent. When every eligible slot is taken, the original continues serving until capacity is available. Admission, staging, promotion and retirement use the same per-router reservation table.

The private route accepts a profile of at most 512 KiB. It contains two LE32-length-prefixed strings (`haru-ref/1` and the model's codec fingerprint), three unsigned LE32 integers (latent dimension, frame count, quietest frame index plus one) and contiguous little-endian float32 means. A quietest field of zero denotes none. The decoder checks the codec, shape, length and numeric values. Profiles contain acoustic information. Treat them with the same care as source audio.

With Opus, the bridge encodes the uplink and decodes the downlink. The router performs the inverse. Both use 32 kb/s CBR mono restricted-low-delay packets of 10 ms and 40 bytes each. Blocks carry 13, 13 and 14 packets cyclically, inferred from the stream position. Both codec pairs persist across epochs. The audio on the GPU RPC is always PCM.

## Interpreting a response

`seq` increases by one. `epoch` increases by one only at a committed handoff. The `node` and physical `uuid` must change together at that frame. `compute_ms` measures the worker's model step. `worker_ms` covers the router request including the trial wait. `ingress_ms` and `egress_ms` are relative to the first audio frame at the router. A client measures its own round trip independently. `raw_sha256` is present when compression is active and identifies the raw worker reply before encoding. Token and text are part of the model response. The browser's metrics export omits both and all audio and hashes.

`move` is the current or most recent attempt. A typical order is `preparing → ready → copying → replaying → matched → retiring → committed`. Some phases are shorter than one input period and can be absent from a trace. `aborted` preserves the original owner. The target processes `[snapshot, cut)` in the background, then both process frame `cut`. Thus a successful move has `snapshot + replayed == cut`, with at least one replayed frame. The new GPU supplies the published cut frame.

- `prepare_ms` covers reservation-to-connection startup and device validation. It can include provisioning the GPU.
- `capture_ms` measures the serial request to freeze the state. It includes the device-to-host copy and ticket response.
- `relay_ms` covers claiming the ticket, hashing and sending the state. `restore_ms` covers the remaining target acknowledgment wait, including any network backlog, verification, allocation and GPU transfer.
- `total_ms` runs from the move request to the cut decision. `trial_wait_ms` is the maximum extra wait on a candidate cut, measured after the primary's own answer. A late answer is checked as replay evidence only. `trial_misses` counts such deadlines, with the fourth aborting the attempt. None of these fields directly measures missing speaker samples.

## Internal job RPC

A worker exposes two private binary sockets. `/internal/job` creates a lease and `/internal/checkpoint` claims a single-use ticket. Workers use the `GDF2` magic, one-byte opcode, and a length-prefixed job identifier followed by LE64 epoch and next input cursor. Hello and failure packets are unpositioned. Commands are `start_job`, `infer`, `snapshot`, `claim`, `install` and `release_job`. A successful positioned response echoes the expected cursor. See [worker.cpp](../src/worker.cpp) for the encoder and bounds.

A claim must match both the secret ticket and source position before the ticket expires. The target verifies the exact length and SHA-256 of the stream before invoking the model adapter. The relay never needs to buffer a complete checkpoint. The target receives the next epoch, while the old worker remains able to execute the trial. Only the publisher can select an answer. A stalled shadow cannot block the source indefinitely. A stalled primary can still interrupt a call.
