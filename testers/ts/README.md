# TypeScript and Effect v4 standards

Copy this profile into a private Bun TypeScript application, replace
`project-name`, and keep the generated `bun.lock`. Merge `TS/AGENTS.md` into
`shared/AGENTS.md`; it is an Effect v4 standards fragment, not a standalone
project guide.

`package.json` pins every application dependency and development tool to an
exact version, and the lockfile is mirrored, because a copied private app must
not install an untested version. The `effect` package contains the platform,
RPC, SQL, and cluster modules, so the Bun runtime adapter is the only other
Effect runtime dependency. `effect` and its `@effect/*` platform, SQL, AI, and
test packages share one version and release in lockstep, so keep `effect` and
`@effect/platform-bun` on the same version; `@effect/language-service` is
versioned separately. The
[published-library overlay](docs/effect/overlays/published-library.md) defines
the deliberate peer/range alternative.

## Pinned baseline, not a freeze

The exact versions are an evidence anchor, not a commitment to stay on them.
Pinning proves version-sensitive executable behavior such as diagnostic names,
retry/timeout ordering, redirect behavior, and runtime ownership against one
reproducible dependency set. This gives an agent a trustworthy repair loop
without claiming that tests prove every architectural obligation. Most rules in
the enforcement map are architectural and survive version changes unchanged;
each row records its version scope.

Upgrading is a supported, ordinary workflow, not an exception. For a routine
bump: change the declared version, run `mise run ts:lock`, run the full
`mise run ts:standards:check` gate, and re-audit the
[diagnostic inventory](docs/effect/diagnostic-inventory.md) whenever
`@effect/language-service` changes, because diagnostic names and severities
drift between releases. The executable contracts are the migration test: a
green gate verifies the maintained contracts on the new lock, and a
red gate identifies remaining migration work. Downstream projects upgrade the same
way and do not need this catalog's permission to move.

A future Effect major is handled as one separately scoped migration per
EFF-028: update the inventory, canonical examples, diagnostics configuration,
semantic suites, and locks together, so the profile lands on the new major
with the same closed feedback loop it has today. Evidence comes from Effect 4
alone: v3 APIs, examples, and documentation describe a different runtime.

The profile pins TypeScript 6.0.3. `typescript-eslint` 8.74 accepts only
TypeScript below 6.1. The Stryker Bun runner 1.7 requires TypeScript below 7.
`@effect/language-service` targets TypeScript 6. TypeScript 7 needs the
separate `@effect/tsgo` language service. Upgrade the compiler when those
consumers support it and the full gate passes.

## Integrating into an existing project

The copy steps above assume a fresh application. For a project that already
has TypeScript tooling:

- Merge `TS/AGENTS.md` into the project's existing agent guide instead of
  replacing it; it stays a routed fragment either way.
- Review configuration against the project's contracts and risks. Where an
  existing setting conflicts with this profile, choose the setting justified
  by local evidence and record any deliberate exception next to it.
- Never downgrade an existing dependency to match this profile's pins. Keep
  the project's newer version, run the full `ts:standards:check` gate against
  it, and treat any red result as the concrete migration work list. The pins
  are the catalog's tested evidence floor, not a ceiling.
- A project still on Effect v3 migrates to v4 first, following the upstream
  [migration guide](https://github.com/Effect-TS/effect/blob/main/MIGRATION.md),
  as its own scoped change. With v4 installed, the gate's `outdatedApi` and
  TypeScript errors list the remaining v3 call sites.
- Conformance is the green gate, not visual similarity to this catalog.

## Profile boundary

This is a Bun application baseline, not one universal tsconfig for Bun servers,
browser bundles, React Native, and published libraries. The always-loaded agent
fragment routes agents to the checks and boundary guides needed for a change. One normative enforcement map
owns every mandatory rule; routed guides hold rationale, exact-version notes,
and boundary patterns. Bun CLI/server, browser/framework UI,
published-library, and optional observability guidance are path-local overlays.

Pure synchronous calculations stay plain TypeScript. Use Effect where typed
operational failure, service requirements, interruption, concurrency, or
resource lifetime is useful. Use Effect Schema at untrusted/runtime contract
boundaries; internal trusted types do not require schemas.

The canonical endpoint checker is intentionally small:

- `src/endpoint-contracts.ts` decodes bounded unknown target input with stable
  IDs and owns the outcome wire Schema and the public failure projection.
- `src/endpoint-policy.ts` validates finite millisecond/origin configuration
  before constructing the checked normalized policy.
- `src/endpoint-checker.ts` owns exact-origin authorization, explicit redirect
  rejection, the `Context.Service` and its static layer, signal-aware promise
  adapter, per-attempt timeout, narrowly classified duplicate-safe retry, total
  deadline, bounded concurrency, and deliberate ordered outcome collection.
  A probe reports only a status or a failure; the request loop attaches each
  endpoint's ID to its outcome.
- `src/main.ts` uses the narrow
  `@effect/platform-bun/BunRuntime` import and `BunRuntime.runMain`.
  `tests/preflight/main.test.ts` runs it as a process.
- `tests/endpoint-checker.test.ts` asserts exact policy and SchemaError
  failures, target identity, normalized destination rejection, redirect
  classification, cancellation, attempts, non-retry, batch outcomes,
  concurrency, native adapter behavior, and operation tracing.
- `tests/endpoint-contracts.test.ts` verifies ID validation, wire outcome
  classifications, encoding, and the exact redaction-safe public projection.
- `tests/endpoint-properties.test.ts` holds the trust-boundary `fast-check`
  property tests. Fast-check keeps no regression corpus, so a counterexample
  found by a run is pinned there as a deterministic example.
- The copyable profile includes the expected-diagnostic harness because it
  guards the configured language-service contract. The tester alone adds the
  larger fixture-owned semantic probes so the downstream seed remains readable.

Use the BunRuntime subpath rather than the `@effect/platform-bun` barrel.
With `skipLibCheck: false`, the barrel pulls unrelated cluster and RPC
declarations that reference the DOM-only `Transferable` type. The narrow
entrypoint declaration checks cleanly.

## Effect diagnostics

Effect includes its own declarations; there is no `@types/effect`.
`@effect/language-service` supplies editor diagnostics, standalone CI
diagnostics, and the architecture overview. Configure editors to use the
workspace TypeScript version; do not patch the installed compiler.

The config does not enable the blanket `effect-native` preset. Exact
correctness and ownership diagnostics are errors. Shape/style opportunities
are editor suggestions. Outside-Effect native APIs and native boundary
adapters remain allowed when their contract is explicit.

The standalone command omits `--strict`: in language service 0.87.5, strict
only makes warnings affect the exit code; it does not promote messages or
suggestions. The expected-diagnostic harness proves configured blockers fail
and catches silently ignored diagnostic-name drift. `outdatedApi` is an error,
so a removed or renamed v3 API fails the gate by name; the migration guide maps
it to the v4 form.

Do not bulk-apply Effect quick fixes. Some exact-version fixes turn typed
failure into a defect, change layer dependency topology/lifetime, or change a
runtime/schema identifier.

## Developer API

`mise tasks` lists the project workflows.

`ts:effect:overview` is an orientation command; it should show the exported
service, its static `layer`, and errors from the canonical fixture. Its output is
generated and is not committed.

`ts:standards` runs the out-of-band directive check and Oxlint autofix before
the final Oxfmt pass, so neither an exception bypass nor a lint fix can leave
the tree green incorrectly. `ts:standards:check` runs lint, TypeScript,
Effect diagnostics, expected diagnostics, formatting, deterministic
unit/semantic/type-negative tests, randomized fast-check property tests,
`bun audit --audit-level=low`, knip, and the full Stryker mutation sweep.

Application source is compiler-owned and uses `.cts`, `.mts`, `.ts`, or `.tsx`;
`jsx: preserve` keeps TSX inside the strict type gate. Oxlint state walls, knip,
and Stryker use that same suffix set. First-party `.cjs`, `.js`, `.jsx`, and
`.mjs` files under `src/` fail lint instead of silently escaping typechecking.
The directive scanner covers all eight JavaScript-like suffixes so
tooling and configuration files cannot bypass the exception protocol. It uses
the existing TypeScript ESLint parser to identify comments outside the linter,
including after template interpolation and inside JSX expressions. A lint
directive cannot disable the exception protocol itself.

The audit gate covers development dependencies and ignores no advisories; an
advisory exception requires human approval. The overrides in `package.json`
pin patched releases of `minimatch` and `qs` because lint and mutation tools
require affected versions. Remove each override when the dependency tree
resolves a patched version on its own.

`ts:knip` fails on unused declared dependencies, unused files, and unused
exports from both entry and non-entry modules. It ignores exports used inside
their own module (`ignoreExportsUsedInFile`), which contract schemas and
projection types rely on.

`ts:preflight` runs every non-mutation gate before Stryker can touch source.
`ts:mutants` then audits whether the tests would notice wrong code in Stryker's
isolated sandbox. The header of `stryker.config.mjs` gives the reasons for its
test-file selection, `break` floor, timeouts, and worker count.

Both mutation tasks run `stryker.config.mjs` and acquire the project-scoped
`reports/.stryker-mutation.lock` before replacing the machine report. The lock
is held while Stryker and the report checker access the shared report and
incremental state; a second run fails immediately instead of racing. A stale
lock fails closed: first verify that no mutation process is running, then
remove `reports/.stryker-mutation.lock` manually and rerun.

The full task bypasses cached outcomes, requires `force=true` in the report,
and requires at least one killed or surviving mutant with a positive
completed-test count; timeouts alone are not fresh-test evidence.
`ts:mutants:diff` requires `force=false` and `incremental=true`; its evidence
may be newly tested or compatibly reused from Stryker's incremental state.

Because Stryker scores timeouts as detected, the report gate permits at most
one percent (with a one-mutant minimum allowance); every remaining timeout
needs investigation and a handoff explanation.

The incremental lane proves less than the full sweep. Stryker reuses a
mutant's result while its source and the test files that covered it are
unchanged, so a change that only weakens a test helper, a fixture, or
configuration passes on reused evidence. A project too large to sweep on every
pull request can gate pull requests on `ts:mutants:diff` and schedule
`ts:mutants`; the schedule then finds such a regression after the merge, so
run the full sweep before merging such a change. A fresh CI checkout makes
`ts:mutants:diff` a cold full sweep, so also cache
`reports/stryker-incremental.json`, and only that file, in that workflow:

- Restore it before the gate and save it after, through separate restore and
  save actions so that a failed gate still saves.
- Key it on the tool and configuration inputs:
  `.config/mise/conf.d/20-ts.toml`, `.config/mise/mise.lock`, `bun.lock`,
  `bunfig.toml`, `package.json`, `stryker.config.mjs`, and `tsconfig.json`.
  Add the commit and run so every run saves, and restore by the input prefix.
- Save only when the run was not cancelled and `ts:mutants:cache:check` finds
  the state structurally usable.

The recommended fast repair loop is format check, lint, TypeScript, Effect
diagnostics, semantic tests, audit, knip, incremental mutants, then the
aggregate gate. `AGENTS.md` routes changes to the relevant boundary guides;
this README owns the verification and upgrade workflow.

## Automatic quality gate

Copy `.github/workflows/quality.yml` with the profile. It runs the pinned,
locked `mise run standards:check` gate for every pull request, every push to
`main`, merge-queue groups, and manual dispatch. The mandatory job is named
`quality`.
Pull-request runs cancel superseded work; main-branch runs do not, so a later
push cannot hide an earlier main failure.

The workflow pins mise 2026.11.16. The configuration's 2026.11.1 minimum is the
documented compatibility floor, not an instruction for CI to float.

`.github/CODEOWNERS` deliberately assigns every path to the placeholder owner
because source files can carry mutation classifications and diagnostic
suppressions. Point the placeholder at a real human, require the `quality` job
and Code Owner review, dismiss stale approvals on every new commit, and
disallow protection bypass. The latest-push approval option is not a substitute
for stale dismissal: its approver need not be the code owner. These host
settings turn "loosening requires human countersign" from an instruction into
a gate. Committed workflow YAML cannot configure them. Project-specific
database, device, deployment, or other expensive checks may be separate
required jobs, but they do not replace this static and deterministic gate.

## Tooling choices

The committed primary workflow is typed Oxlint plus Oxfmt. Oxlint runs its
type-aware rules on the `oxlint-tsgolint` TypeScript 7 backend, while `tsc`
6.0.3 stays authoritative for compilation and the Effect language service
keeps its own diagnostics gate.

The primary lint config keeps `typescript/no-floating-promises` at
`ignoreVoid: false`; writing `void runtime.runPromise(...)` is not accepted as
background-task ownership. It also blocks narrowing and object-literal type
assertions (`no-unsafe-type-assertion`, `consistent-type-assertions`): a value
proves conformance with `satisfies`, and a cast is earned only inside a
validated boundary adapter per EFF-030 and the
[type discipline guide](docs/effect/type-discipline.md). Project-local rules
preserve the ESM-only, TypeScript-source-only, default export, and TypeScript
emit-syntax walls that are part of this profile, plus two walls with a
defined reach:

- State: rejects module-scope `let`, a static field that is not `readonly`,
  and assignment, update, or `delete` through a module-scope `const`, class,
  or function, or through an import of project or package code. A host
  object such as `process` is outside this rule, global or imported. A
  collection method such as `set` or `push` counts as mutation only on a
  collection the file constructs with an array literal or `new Map`, `Set`,
  `WeakMap`, `WeakSet`, or `Array`: a module-scope `const`, a property of its
  object literal, or a static field. An immutable API such as `HashMap.set`
  stays legal. Mutation through an alias, a helper, `Object.assign`, a
  destructuring assignment, a class expression, an object built by a function
  call, or a collection method on a deeper member chain is a review item.
- Test evidence: rejects focused and disabled `bun:test` registrations in
  every linted file, on an imported registrar or a Bun global: `.only`,
  `.skip`, `.todo`, `.if`, `.skipIf`, `.todoIf`, `.failing`,
  `.failingIf`, and the `x`-prefixed skipping aliases such as `xit`. A
  registrar reached through a local alias is a review item.

The [enforcement map](docs/effect/enforcement.md) states what the
ambient-runtime rule blocks under EFF-016, EFF-024, and EFF-026 and what the
typed-failure rules block under EFF-003 and EFF-020, each with its manual
remainder. The ambient-runtime rule follows a global, `globalThis`, a `const`
alias, destructuring, and a `bun` or `node:process` import or named
re-export. It also rejects `process.chdir`, which mutates process-global
state.

`skipLibCheck` is false. This costs some feedback time but checks dependency
declarations. Re-enable it only after measuring a material project-specific
cost and record which declaration mismatch becomes invisible.

`moduleResolution: "bundler"`, Bun types, and the Bun package manager are
application-profile choices. Browser, React Native, and published-library
projects need their own runtime/module/declaration overlay rather than
weakening this one.

ESLint plus Prettier remains a pinned secondary workflow for projects that need
its ecosystem or editor compatibility. It shares the local semantic rules and
the canonical `eslint-disable-next-line <rule> -- <reason>` exception syntax.
Use `mise run ts:standards:secondary` and
`mise run ts:standards:secondary:check` only after deliberately selecting that
workflow.

The catalog maintains and validates both lint-and-format workflows, but a
copied profile's default gate runs only the primary workflow. The primary
standards gate also owns type checks, tests, audits, knip, and mutation testing.
Do not run both repair loops over one working tree. The catalog's root
`standards:eslint-prettier:check` task proves that the secondary workflow
accepts the canonical source, converges in scratch space, and then checks its
own output.

## Runtime note

`bunfig.toml` sets `[run] bun = true`, so package scripts and `node` shebang
subprocesses resolve through Bun's PATH shim. Mutation orchestration and tests
also run under Bun. Stryker core 10.1.1 and Bun runner 1.7.2 pass the full
fixture together. Keep this pairing covered by the full mutation gate when
upgrading either tool.

`bunfig.toml` also pins install posture and records why: new dependencies land
exact, and `minimumReleaseAge` delays newly resolved versions for three days.
The emergency path for a critical patch younger than the window is one
`bun update --minimum-release-age-excludes=<package>` run, which requires human
countersign; `bunfig.toml` carries no exception list.

Long-running Bun programs use `BunRuntime.runMain`. Framework applications
instead build one application-owned `ManagedRuntime`, dispose it at application
teardown, and supervise background work separately: disposing a ManagedRuntime
closes its layer and interrupts the fibers its asynchronous runners started,
but nothing observes their failures.
