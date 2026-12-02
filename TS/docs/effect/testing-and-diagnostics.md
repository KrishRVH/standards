# Testing and diagnostics

The [enforcement map](enforcement.md) owns mandatory wording. This guide defines
the executable evidence expected from Effect v4 code.

## Red, then green

For a semantic correction, identify or add the exact regression test, observe
it fail under the faulty behavior, apply the fix, and observe it pass. Remove
temporary mutation scaffolding. Record the injected or retained fault and the
red and green commands in the change handoff.

Assert the property, not merely `Exit.isFailure`: expected tag and safe fields,
absence or presence of defects/interruption, forwarded signal, attempt count,
provider input, max concurrency, result order, publication permission,
acquisition/release counts, or full Cause shape. Read a `Cause` with
`Cause.findErrorOption`, `Cause.hasDies`, `Cause.hasInterruptsOnly`, or its
ordered `reasons`.

## Virtual time and interruption

Effect-based tests run at the `bun:test` edge with `Effect.runPromise` and
provide virtual time explicitly with `testClockLayer` from
`tests/support/test-clock.ts`. It builds on `TestClock.layer()`, so forked
fibers run under its scheduler and one `TestClock.adjust` also wakes a sleep
registered after several scheduler hops. `TestClock` keeps its sleep queue
private, so `testClockLayer` also records each requested wake time for
`waitForScheduledSleep`. Fork timed work. Use `waitForScheduledSleep`,
`Deferred`, `Ref`, latches, or another explicit probe to prove the fiber entered
the attempt or sleep before calling `TestClock.adjust`. Use real time only in a
bounded isolated subprocess when process signals or real host time are the
subject.

Gate a slow finalizer with a `Deferred` rather than a virtual sleep. The pinned
`TestClock` forks its warning fiber interruptibly, so a pending interrupt can
end a virtual sleep inside an otherwise uninterruptible finalizer; the live
clock keeps such a finalizer uninterruptible.

`Fiber.interrupt` returns `void` after finalizers finish; assert the
interrupted `Exit` with `Fiber.await`. Tests distinguish wrapper completion
from underlying behavior. A timeout test for a signal-aware adapter also
proves abort; a signal-ignorant test proves the underlying Promise can
continue. Cancellation/publication tests prove handlers
do not publish a normal success or expected-failure result after interruption.

Resource tests cover success, typed failure, interruption, slow/failing
finalizers, shared layer acquisition, and runtime disposal. Batch tests cover
fail-fast sibling interruption and outcome collection. Task-service tests cover
shutdown and non-interruption failure observation.

The catalog's tester owns the reference suites for these contracts; the
enforcement map marks them `(catalog)`. A copied profile starts with only the
endpoint-checker suite and the diagnostics harness. When a project adds an
async adapter, fork, scoped resource, publication controller, or client
boundary, port the matching tester suite shape next to it in the same change.

## Static and negative contracts

Keep exact-version Effect language-service diagnostics. The normal project runs
the standalone CLI for configured errors/warnings. A separate expected-
diagnostic project contains intentionally invalid fixtures and asserts exact
diagnostic name, file, line, severity, and nonzero CLI exit.

Do not put intentionally invalid HTTP/type examples in the normal compilation
unit. Use an isolated negative TypeScript project and `@ts-expect-error` or a
diagnostic harness so adding a residual route error fails until projected.
A negative fixture proves what it compiles: one that declares its own types
shows that the compiler configuration rejects the form, and it constrains a
project export only when it imports that export.

For each explicitly configured LS rule, retain the pinned severity, exit
behavior, editor/CI match, quick-fix meaning, and false-positive risk. A
suppression uses the one
[accepted form](../../AGENTS.md#exceptions-and-evidence). The directive check
rejects every other form, including directive text in a string or in comment
prose, because the language service reads directives from raw source text. The
harness rejects stale suppressions and diagnostic-name drift. The exact
per-configured-rule record lives in the
[0.87.5 diagnostic inventory](diagnostic-inventory.md).

## CI and documentation contracts

The copied workflow reacts to pull requests, merge-queue groups, pushes to
`main`, and manual dispatch; performs locked setup and frozen dependency
installation through the mise task graph; and runs `standards:check`. The
catalog's governance check validates these triggers, the required task,
immutable action references, and checkout credential hardening; its tester
covers the dependency install step. Branch protection remains host
configuration and requires the workflow's `quality` job.

The catalog's documentation drift checks keep routed paths present, give every
stable rule ID one complete record in the enforcement map, and keep the
always-loaded TypeScript fragment under the measured word budget. The manifest
keeps copied files byte-identical with the tester. Prose-only residuals stay
explicitly marked `Manual` in the enforcement map.
