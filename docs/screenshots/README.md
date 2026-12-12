# GPU Defrag in pictures

[Open the console](http://127.0.0.1:7450/?sample) · [Present the deck](http://127.0.0.1:7451/slides/) · [Start the local servers](../../README.md#present-the-demo)

## Live call

The synthetic caller asks Haru about a train journey. A keeps speaking while B copies the conversation. The same connection carries the answer after the handoff.

[![Copying the live session from A to B](demo.png)](demo.png)

| B takes over | A takes the call back |
| --- | --- |
| [![GPU B serving](demo-on-b.png)](demo-on-b.png) | [![GPU A serving again](demo-back-on-a.png)](demo-back-on-a.png) |

These stills use Haru’s default voice. A [separate verification run](../../evidence/browser-sample.json) with the same synthetic caller matched the [uninterrupted control](../../evidence/checks.json) across three handoffs. The browser played 1,440,000 reply samples with zero missing samples.

## Pitch

| | |
|---|---|
| [![1 · An operating system for GPU jobs](slide-01.png)](slide-01.png) | [![2 · The cost of eviction](slide-02.png)](slide-02.png) |
| [![6 · Technical stack](slide-06.png)](slide-06.png) | [![7 · Session state size](slide-07.png)](slide-07.png) |
| [![11 · Lean verification](slide-11.png)](slide-11.png) | [![12 · Same answer, wrong state](slide-12.png)](slide-12.png) |
| [![13 · Market size](slide-13.png)](slide-13.png) | [![15 · NVIDIA and our approach](slide-15.png)](slide-15.png) |

## Protocol verification

[Start at slide 16](http://127.0.0.1:7451/slides/#16) · [Lean source](../../proof/Migration.lean) · [Counterexample](../live-migration.md#why-even-a-long-run-of-matching-answers-can-be-misleading)

| | |
|---|---|
| [![16 · What counts as the same call?](slide-16.png)](slide-16.png) | [![17 · Determinism and lossless restore](slide-17.png)](slide-17.png) |
| [![18 · The invariant at each cursor](slide-18.png)](slide-18.png) | [![19 · Induction over six actions](slide-19.png)](slide-19.png) |
| [![20 · The two lines in the commit case](slide-20.png)](slide-20.png) | [![21 · A million matching replies](slide-21.png)](slide-21.png) |
| [![22 · The C++ handoff decision](slide-22.png)](slide-22.png) | [![23 · Safety and timing](slide-23.png)](slide-23.png) |
