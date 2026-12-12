# Publication safety

Run `scripts/check-proof.sh`. This checks [Migration.lean](Migration.lean) and the [one-frame-behind counterexample](../docs/live-migration.md) using Lean 4.24.0 with warnings as errors. Only Lean's `Init` library is needed. With elan installed, the toolchain is selected by [lean-toolchain](lean-toolchain). The script also accepts a `LEAN` executable path.

## What the theorem says

Pick any deterministic adapter, including all its random generator state, and fix any ordered stream of inputs. Assume restoring a saved state reconstructs that state exactly. A single publisher may start a shadow, continue publishing from the primary, replay earlier frames in order, abandon an attempt, or promote a shadow that has caught up. The scheduler may grant or refuse promotion according to any policy.

For every reachable session, `Defrag.continuity` proves three facts.

1. The visible pairs of frame number and output equal the prefix of an uninterrupted execution.
2. Their frame numbers are exactly `0, 1, …, next-1`.
3. The live model state is the state of that same uninterrupted execution at `next`.

The proof is by induction over arbitrary finite schedules. The invariant tracks the target's state at its own cursor, even as the primary continues to run. There is no bound on the number of moves. The companion lemma `Defrag.trial_output` proves that matching trial answers protect the cut frame even if the source and target states differ. A finite comparison alone cannot establish equivalence of their future answers.

## Where it connects to the implementation

| Lean | C++ |
| --- | --- |
| `Adapter.step`, `roundtrip` | `Job::step`, `Model::restore(Job::save())` |
| `Session.next`, `epoch` | Router's `Position` |
| `freeze` | `Call::after_publish` after successful capture |
| `publish` | Primary answers while `Flight` transfers and replays |
| `replay` | Journal input consumed and reply verified by `Flight::run`, including any late trial after the primary has published |
| `drop` | Shadow cancelled, primary continues |
| `commit` | `Barrier::ready`, matching trial, `Fleet::promote`, one selected output |

The formal model abstracts transport, hashing, the C++ memory model, device kernels, resource ownership, errors after publication and time. Its sequence numbers are natural numbers. The concrete caller is bounded to 4,500 frames. A failed transfer can be represented by a dropped shadow. A stopped input stream yields a prefix. Recovery, progress, release, timing and physical delivery are separate properties.

This is a proof of the specification. There is no mechanically checked refinement from the C++ or CUDA implementation. `tests/protocol.cpp` enumerates 16,796 legal interleavings of ten publications and ten replay steps against the actual C++ barrier. The other tests check the adapter, wire protocol, live service and playout.
