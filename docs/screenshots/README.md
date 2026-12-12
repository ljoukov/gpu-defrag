# GPU Defrag in pictures

[Open the console](http://127.0.0.1:7450/?sample) · [Present the deck](http://127.0.0.1:7451/slides/) · [Start the local servers](../../README.md#present-the-demo)

## Live call

The synthetic caller asks Haru about a train journey. A keeps speaking while B copies the conversation. The same connection carries the answer after the handoff.

[![Copying the live session from A to B](demo.png)](demo.png)

[![GPU B takes over the call.](demo-on-b.png)](demo-on-b.png)

[![GPU A serves the same call again.](demo-back-on-a.png)](demo-back-on-a.png)

These stills use Haru’s default voice. A [separate verification run](../../evidence/browser-sample.json) with the same synthetic caller matched the [uninterrupted control](../../evidence/checks.json) across three handoffs. The browser played 1,440,000 reply samples with zero missing samples.

## Pitch

[![Two GPUs around a globe illustrate the infrastructure that runs a job.](slide-01.png)](slide-01.png)

[![A batch job can retry. A live call needs a handoff.](slide-02.png)](slide-02.png)

[![The voice app, C++ runtime and Haru adapter above two L4 workers.](slide-06.png)](slide-06.png)

[![The 117.6 MB checkpoint contains the KV cache, recurrent state, speech codec and generation state.](slide-07.png)](slide-07.png)

[![After a handoff the published frames and active state match an uninterrupted run.](slide-11.png)](slide-11.png)

[![A worker one frame behind can pass the trial and give the wrong answer next.](slide-12.png)](slide-12.png)

[![The worldwide GPU as a service market estimate and forecast.](slide-13.png)](slide-13.png)

[![How restoring workers and resuming token generation compare with moving a live voice session.](slide-15.png)](slide-15.png)

## Protocol verification

[Open the interactive proof](http://127.0.0.1:7451/slides/#16) · [Lean source](../../proof/Migration.lean) · [Counterexample](../live-migration.md#why-even-a-long-run-of-matching-answers-can-be-misleading)

[![The theorem preserves outputs, frame order and model state.](slide-16.png)](slide-16.png)

[![The adapter copies the random generator along with the model state.](slide-17.png)](slide-17.png)

[![Each worker must have the reference state for its own next input.](slide-18.png)](slide-18.png)

[![Lean checks all six ways to reach a protocol state.](slide-19.png)](slide-19.png)

[![Equal cursors let Lean substitute the source position for the destination position.](slide-20.png)](slide-20.png)

[![A stale worker can match every replay and still diverge after the trial.](slide-21.png)](slide-21.png)

[![The router checks the replay, trial bytes, deadline and permission to switch.](slide-22.png)](slide-22.png)

[![A ten-minute call had identical outputs but one predicted 55 ms playback gap.](slide-23.png)](slide-23.png)
