# Standards

Copy the templates your project needs for formatting, linting, static
analysis, tests, dependency hygiene, and repeatable CI gates. Your project
owns its copies and needs no ongoing dependency on this catalog.

The maintained profiles are C#, Rust, Python, TypeScript, Shell, Go, Kotlin, Swift,
and Markdown/MDX. The secondary repository,
[standards-archive](https://github.com/KrishRVH/standards-archive), preserves
the other profiles as a dormant catalog.
Each catalog owns its shared tooling; changes do not synchronize between them.

The [shared agent guide](shared/AGENTS.md) describes how people and agents
work together. People own intent, constraints, and acceptance. Agents use
local documentation and tasks to implement and verify bounded changes. The
`hygiene` task checks the tree for stale files and task references as part
of `standards:check`.

Keep terminal interactions fast and feedback loops short. Every rule, tool,
and abstraction should prevent identifiable defects or save enough work to
justify its runtime and maintenance costs. The [mise guide](Mise/README.md)
explains when a command earns a shared task name.

## Adoption Model

Inspect the target repository's languages, tools, workflows, and release
surfaces before copying files. Review each copied file line by line. Prune
unrelated rules, tasks, dependencies, detectors, and guidance across the
whole project. For example, a TypeScript-only project should remove Kotlin
tasks and tool settings from the mise configuration.

Keep applicable cross-cutting rules such as secret scanning and Git guidance.
Copy the shared `.gitignore`, `.gitattributes`, and `.gitleaks.toml` whole.
Their broad ecosystem coverage protects the project as it grows.

Game repositories keep lint and type strictness and leave out mutation
testing, fuzzing, and secret scanning (`.gitleaks.toml` included).

## What to Copy

- `shared/` provides generic top-level project files: `AGENTS.md`,
  `.gitattributes`, `.gitleaks.toml`, and `.gitignore`.
- `Mise/` provides the `.config/mise` templates and the developer command
  surface.
- Each language or tooling folder contains one of the profiles listed below.
- `extras/workstation/` holds optional personal workstation bootstrap scripts.

The standalone projects under `testers/` verify each language template
through the documented mise layout.
Each fixture commits `.config/mise/mise.lock` for deterministic Linux tool
resolution. `standards.manifest.toml` maps profiles to their canonical
templates, tester fixtures, task fragments, exact mirror files, and required
tester-only files.

Keep the root `AGENTS.md`, `.gitignore`, `.gitattributes`, and `.config/mise/`
in the catalog. `docs/IDEAS.md` holds deferred
catalog-wide proposals.

## Create a Project Baseline

### 1. Copy the shared files

Start with the files shared across ecosystems:

```sh
cp shared/AGENTS.md /path/to/project/AGENTS.md
cp shared/.gitattributes /path/to/project/.gitattributes
cp shared/.gitleaks.toml /path/to/project/.gitleaks.toml
cp shared/.gitignore /path/to/project/.gitignore
```

### 2. Add the mise tasks

Copy the mise configuration into `.config/mise/` as
[mise usage](Mise/README.md) describes; it also gives the minimum mise release
and the reasons for it. Keep only the language fragments from `conf.d` that the
project uses. For example, a Python and TypeScript project would retain
`20-python.toml` and `20-ts.toml`.

### 3. Choose the profiles

Copy each language or tooling folder that the project needs:

- `C#/` — pinned .NET and Microsoft Testing Platform configuration, strict
  compiler and analyzer policy, central package management, locked restore,
  application-boundary guidance, Release build and test defaults, a banned-API
  wall, mutation testing, and the agent-driven doctrine shared with the Rust,
  TS, and Python profiles.
- `Go/` — a Go module baseline with gofumpt, module hygiene, `go vet`, a custom
  restricted-dialect analyzer, golangci-lint, govulncheck, tests, race,
  coverage, and benchmark tasks.
- `Kotlin/` — a Gradle Kotlin/JVM baseline with ktlint, Detekt, warnings as
  errors, dependency locking, and dependency-verification generation tasks.
- `Markdown/` — source conventions for agent-readable instructions and
  reference material in Markdown and static MDX. The gate formats Markdown with
  `bun fmt` and checks section structure, labeled examples, optional YAML
  metadata, and link targets.
- `Python/` — `pyproject` and uv-based configuration for Ruff, basedpyright,
  Bandit, pytest/coverage, deptry, Hypothesis property tests, mutmut mutation
  testing, a banned-API wall, wheel and source builds, plus optional deeper
  mypy, documentation, complexity, slots, and dead-code checks. Shares the
  agent-driven doctrine with Rust, TS, and C#.
- `Rust/` — Cargo, rustfmt, Clippy, rustdoc/doctest, locked workspace,
  `cargo package` and `cargo-deny` dependency-policy defaults, mutation
  testing, and an agent-driven development doctrine in its `AGENTS.md`.
- `Shell/` — a Bash-first glue-code baseline with shfmt, ShellCheck, parser
  checks, Bats tests, and a shebang policy for project-owned scripts.
- `Swift/` — a SwiftPM baseline with a pinned Swift toolchain, native
  swift-format linting, Swift 6 concurrency checking with Swift 7 upcoming
  features, warnings as errors, strict memory-safety diagnostics, a policy check
  for target settings and reasoned exceptions, Swift Testing under Thread
  Sanitizer, coverage summaries, an OSV dependency audit, and automatic
  downstream CI.
- `TS/` — selectively Effect v4-enabled, Bun-native TypeScript with strict
  `bun check`, typed `bun lint` plus `bun fmt`, Effect Schema boundaries
  and diagnostics, semantic and negative tests, mutation testing and knip
  gates, and automatic CI.
  Shares the Rust profile's agent-driven doctrine.

A language folder may also contain an `AGENTS.md`. Those files are merge
fragments, not standalone guides: copy `shared/AGENTS.md` first, then merge the
language sections into it.

### 4. Adapt the baseline

The copyable files use neutral project names, conventional `src` and `tests`
directories, and generic package namespaces. Replace those placeholders when
the project uses a different layout or architectural boundary. Package
identity, author, maintainer, copyright, license, and publication metadata must
match the project's legal and release posture.

Start with the ecosystem's formatter, compiler or type checker, test runner,
and lockfile policy. Adjust strictness to the project's risk and lifecycle.
Keep a dependency advisory gate when the ecosystem provides a dependable,
high-signal option. Otherwise, keep its native integrity controls
and choose project-specific auditing after adoption. Style-only rules,
coverage policy, release profiles, and heavier optional analyzers can wait
until the project has taken shape.

Applications and CLIs should usually commit lockfiles, pin toolchains exactly,
and run audits in CI. Libraries may need wider runtime version ranges,
different release profiles, and narrower public API gates. Existing projects
should adopt strict checks through reviewed suppressions or CI ratchets. Do not
broadly disable rules only to get a green build.

### 5. Verify the copied baseline

Run the copied tasks in the target project.

```sh
mise install
mise run standards
mise run standards:check
```

Commit the resulting mise lockfile for the chosen layout, such as
`.config/mise/mise.lock`, and the project's package-manager lockfiles.

### Optional: set up a workstation

The personal bootstrap scripts are at
`extras/workstation/macbook-setup.sh` and
`extras/workstation/wsl-setup.sh`. Read the relevant script before you run it
directly on the target machine. The
[workstation guide](extras/workstation/README.md) describes how they install
host tools, their shell defaults, and maintenance.

## Use Mise for Development and CI

Developers, agents, and CI use the same tasks. [mise usage](Mise/README.md)
lists the project entrypoints and states what earns a task, what the aggregate
gate and `hygiene` check, and how every other command runs.

This catalog has no CI of its own: every gate runs locally before push. The
Rust, TypeScript, C#, Python, and Swift profiles each contain a copyable
workflow for downstream projects. Those run automatically for pull requests,
merge-queue groups, and pushes to `main`, and also support manual dispatch.
All the workflows use the same locked command surface and pin one locally
tested mise release. Configuration `min_version` values are floors, not pins.

The downstream repository host must protect merges with all of these settings:

- require the copied workflow's `quality` job;
- require review from Code Owners;
- dismiss stale approvals when new commits are pushed; and
- disallow bypass of the ruleset or branch protection.

The latest-push approval option is useful defense in depth, but it does not
replace stale-approval dismissal because that approver need not be the code
owner. Committed YAML cannot configure these host settings. Expensive
project-specific integration or deployment checks may remain separate, but
they do not replace the fast, static, deterministic gate.

## Maintain the Catalog

The [agent guide](AGENTS.md) owns the rules for changing the catalog: which
fixture gate, drift check, or aggregate gate a change needs, and how to add or
change a profile. The rest of this section describes the machinery those rules
rely on.

The repository root requires mise `2026.11.1` or newer, the shared mise
template's floor, which the fixtures' format 4 lockfiles set. The root gate
runs every fixture, and mise does not enforce a fixture's own `min_version`
when its tasks run from the monorepo root. The root `.config/mise/mise.lock`
pins jactionlint, gitleaks, Python, and the root Markdown and Shell tools.
`bun.lock` pins the Markdown JavaScript dependencies.

A fixture gate, `mise run //<tester>:<task-prefix>:standards:check`, includes
audits, proof, package checks, and slower quality checks. The aggregate
`mise run standards:check` gate first scans for secrets and runs
`hygiene`, before fixture tests write temporary probe files into the tree. It
then checks drift, Markdown, and Shell and runs every tester fixture, in
parallel.

The root mise configuration discovers fixture tasks through the explicit
`testers/*` monorepo configuration roots. Its `[settings].jobs` value bounds
concurrent task execution; language tools also set their own concurrency.

`[monorepo] lockfile = false` keeps each committed fixture lockfile beside its
standalone configuration. The root gate runs every fixture through the native
`//testers/...:standards:check` path wildcard, so one scheduler attributes
output to each project.

The profile-contract portion of the root gate has three focused checkers.
`scripts/check-standards-drift.py` keeps shared task fragments, aggregate task
dispatch, fixture configurations, full-configuration shared
files, and declared mirror files in sync, and runs the `hygiene` task against
seeded clean and dirty trees. `scripts/check-ignore-contracts.py`
exercises mutation-output ignore scope with Git's matcher.
`scripts/check-profile-governance.mjs` fails if the catalog ships a root
workflow. It lints the downstream workflow YAML with jactionlint's default
profile, which adds security and policy rules to the correctness checks, honors
no jactionlint ignore comment, and fails on a finding of any level. It then parses the downstream YAML to enforce the
workflow, Code Owners, host-setting, and pull-request contracts. Fixture source
and tests outside the declared mirrors stay small.
