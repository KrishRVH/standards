# TypeScript, Effect v4, and Bun agent guide

Use this fragment with the project's shared agent guide. `package.json`,
`bun.lock`, and the mise tasks own the tested versions and commands. Write
Effect v4: before using a non-obvious Effect API, read its installed
declaration and the `AGENTS.md` and `ai-docs/` examples shipped in
`node_modules/effect`. Translate remembered v3 code with the upstream
[migration guide](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md);
where it describes a newer 4.x surface, the installed declarations win. The
`outdatedApi` diagnostic blocks removed v3 APIs. Read
[the upgrade workflow](README.md#pinned-baseline-not-a-freeze) when changing
dependencies; update the diagnostic inventory when the language service changes.

The [enforcement map](docs/effect/enforcement.md) owns mandatory rules, narrow
exceptions, version scope, and the distinction between executable checks and
manual review. **MUST** is a contract; **PROJECT PREFERENCE** identifies a
local design choice.

## Work and verification

Use `mise run ...` for project workflows. Run `mise run ts:effect:overview` when
orienting to services, layers, and errors. Select checks for the change:

| Change                         | First checks                                     |
| ------------------------------ | ------------------------------------------------ |
| Source or tests                | `ts:lint`, `ts:type`, `ts:test`                  |
| Effect contract                | `ts:effect:check`, `ts:type-tests:check`         |
| Language-service configuration | `ts:effect:diagnostics:check`                    |
| Dependencies or exports        | `ts:audit`, `ts:knip`                            |
| Formatting                     | `ts:fmt:check`; `ts:standards` applies autofixes |

`mise run ts:preflight` runs all non-mutation checks. Use
`mise run ts:mutants:diff` for incremental feedback. Before handoff, run the
project's aggregate `mise run standards:check`, which includes
`ts:standards:check`; report skipped checks and their reasons.
Run `mise run ts:lock` after changing declared dependencies and commit the lock.
Select one lint/format workflow; the [secondary workflow](README.md#tooling-choices)
has its own repair tasks.

## Read when changing a boundary

| Boundary                                                 | Guide                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Pure calculation or Effect function                      | [Adoption and functions](docs/effect/adoption-and-functions.md)              |
| Domain type, variant, brand, or assertion                | [Type discipline](docs/effect/type-discipline.md)                            |
| Error, Cause, HTTP/client response, or projection        | [Errors, Cause, and projection](docs/effect/errors-cause-and-projection.md)  |
| Service, layer, runtime, or application task             | [Services, layers, and runtime](docs/effect/services-layers-and-runtime.md)  |
| Async adapter, timeout, deadline, retry, or cancellation | [Time, retry, and cancellation](docs/effect/time-retry-and-cancellation.md)  |
| Fork, batch, queue, resource, or finalizer               | [Concurrency and resources](docs/effect/concurrency-and-resources.md)        |
| Schema, config, secret, URL, or destination policy       | [Schema, config, and security](docs/effect/schema-config-and-security.md)    |
| Time, interruption, resource, or negative-contract test  | [Testing and diagnostics](docs/effect/testing-and-diagnostics.md)            |
| Bun process, HTTP route, fetch, redirect, or body stream | [Bun server](docs/effect/overlays/bun-server.md)                             |
| Component runtime or result publication                  | [Framework UI](docs/effect/overlays/framework-ui.md)                         |
| Published package                                        | [Published library](docs/effect/overlays/published-library.md)               |
| Telemetry export or production logging                   | [Production observability](docs/effect/overlays/production-observability.md) |

## Design defaults

Keep total synchronous calculations plain TypeScript. Use `Option`/`Result`
for absence or validation as data; use Effect for operational failure,
dependencies, time, interruption, concurrency, and resource lifetime. Use
Schema at untrusted and protocol boundaries.

Use `Effect.gen` for local orchestration, `Effect.fn("package.operation")`
for a useful named trace boundary, `Effect.fnUntraced` for a
reusable helper that is no trace boundary, and combinators for short
transformations. Declare a service as a `Context.Service` class over a named
shape interface, with its primary layer as a static `layer`. Build layers with
`Layer.succeed` for a value and `Layer.effect` for effectful construction; an
`Effect.acquireRelease` inside `Layer.effect` releases with the layer.

State belongs to a service, layer, or root model. Keep module bindings and the
values they hold immutable, and static fields `readonly`; pass ambient
capabilities through owned boundaries. Source uses `.cts`, `.mts`, `.ts`, or
`.tsx` so type, lint, Effect, knip, and mutation checks cover the same files.
Local lint rules catch common ambient-state forms; review aliases and
indirection that exceed their documented analysis.

## Exceptions and evidence

- Lint exceptions use `// eslint-disable-next-line <rule> -- <reason>`.
  Type exceptions use `// @ts-expect-error -- <reason>`. Effect diagnostic
  exceptions use `// @effect-diagnostics-next-line <rule>:off -- <reason>`
  and name one diagnostic. The independent directive check enforces the
  forms; the relevant analyzer rejects stale exceptions. A reason names the
  invariant and why restructuring loses.
- A focused or disabled test, such as `.only`, `.skip`, `.todo`, or `xit`,
  needs the same reasoned lint exception.
- Read [testing and diagnostics](docs/effect/testing-and-diagnostics.md) before
  adding Effect suppressions or changing a diagnostic. Inspect each quick fix
  and verify its semantics. For `runEffectInsideEffect`, use `yield*` when
  the caller owns the work. `Effect.runSyncWith` restores services but runs
  outside parent supervision and can turn a typed failure into a defect.
- A behavior change needs a test that fails without it. Trust boundaries get
  properties imported from `fast-check` directly; preserve discovered
  counterexamples as deterministic example tests.
- Put a test that never loads `src/` in the test process, such as a process,
  tool, or configuration test, in `tests/preflight/`; the header of
  `stryker.config.mjs` gives the reason.
- A surviving mutant needs a test that kills it, removal of unreachable code,
  or a reasoned `// Stryker disable next-line <mutator>: <reason>`
  classification. Name the surviving mutators, comma-separated; `all` also
  hides every later mutant on the line. Classification and weakened gates
  require human approval; raising the measured floor is normal work. Carry
  survivors, classifications with source reasons, and timeouts into the
  handoff. Read [mutation operation](README.md#developer-api) before changing
  mutation settings.

## Review and handoff

The shared guide owns review and the handoff report. Use additional focused
reviewers when the risk or breadth warrants them. Challenge material findings
with source evidence or a regression test; record unresolved design questions
explicitly. Review enforcement changes for lost coverage and justify every
relaxation. Recheck affected evidence after further edits.
