# C# Standards

Copy `.editorconfig`, `Directory.Build.props`, `Directory.Packages.props`,
`global.json`, `BannedSymbols.txt`, `stryker-config.json`, `scripts/`, and
`.github/` into a .NET repository, and use them with the shared mise template:

```text
.config/mise/config.toml
.config/mise/conf.d/20-csharp.toml
.config/mise/tasks/hygiene
```

Merge `AGENTS.md` into the repository's agent guide. Applications should also
copy `APPLICATION.md`; libraries and specialized workloads should skip that
profile or adopt only the rules that fit their public contract.

## Compiler and analyzer policy

The profile tracks the latest SDK patch of the current long-term support
release, .NET 10, and skips standard-term support releases. It pins C# 14,
`MSTest.Sdk`, and Microsoft Testing Platform (MTP). Nullable analysis and
checked arithmetic are enabled. Unsafe code, implicit usings, and preview
features are disabled.

Compiler, code-style, and analyzer warnings fail the build.
[Directory.Build.props](Directory.Build.props) and [.editorconfig](.editorconfig)
define the `10.0-recommended` SDK baseline with all security, reliability,
usage, and performance rules enabled. Meziantou and Roslynator use their
package defaults.

- `BannedSymbols.txt` lists ambient and shared state APIs and their
  replacements (RS0030).
- StyleCop enforces SA1404 alone. It rejects missing, blank, and `<Pending>`
  justifications for `[SuppressMessage]`. Review other justifications and
  remove stale suppressions. IDE0079 runs only in the IDE.
- ReferenceTrimmer flags unused direct compile references (RT0001–RT0003).
  SDK, transitive, and build-asset references fall outside its analysis.

## Test projects

CsCheck is the default for property tests. Use the centrally pinned test SDK
without a test package reference.

```xml
<Project Sdk="MSTest.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
</Project>
```

The profile requires at least one discovered test per test application. Keep
all test projects on Microsoft Testing Platform; .NET 10 does not support
mixing MTP and VSTest projects in one `dotnet test` invocation.

## Run the checks

Use `mise run csharp:standards` for formatting and
`mise run csharp:standards:check` for the full gate. See `mise tasks` for
individual checks.

`csharp:restore` generates project lock files and CI restores them in locked
mode. NuGet audit covers direct and transitive dependencies at `low` severity;
audit warnings fail under warnings-as-errors. Commit `global.json`,
`Directory.Packages.props`, and every project lock file. Change SDK, language,
test SDK, target framework, and package versions together in a deliberate
platform update.

`csharp:policy` self-tests the JSON/log verifier and compiles negative probes
that must trigger RS0030 for a banned API and SA1404 for a suppression without a
justification.

## Mutation testing

Put sources and tests in separate projects joined by a `ProjectReference`.
Stryker.NET cannot mutate a single mixed project. The mise fragment pins
Stryker.NET through the dotnet backend. The MTP runner is in preview.
Coverage analysis stays off because its MTP integration is unreliable.

Each run preserves JSON and the full log in its own output directory. The
dependency-free verifier checks the mutated source and accepts only the
[one-shot line comment](AGENTS.md#tests-and-review) for suppressing a mutant.
Ranged `disable`/`restore` pairs and block directives fail. The same rules
apply inside strings. The verifier rejects pending or unknown statuses and
ignored mutants without a custom reason. A full run requires at least one
`Killed`, `Survived`, or `Timeout` mutant, so empty and all-`NoCoverage` runs fail.

Set `thresholds.break` in `stryker-config.json` to your measured floor. The
fixture uses 100 to fail on every survivor. A lower floor detects overall
regressions. Review each survivor in changed code.

For large projects, use `csharp:mutants:diff` in the pull request gate and
schedule the full `csharp:mutants` sweep separately. First set `fetch-depth: 0`
on the workflow checkout step so Git has the history for `--since`.

`csharp:mutants:diff` resolves an explicit `MUTANTS_BASE_REF`
exactly as supplied; when unset, it prefers `refs/remotes/origin/main` over
local `main` and passes the full merge-base commit ID (SHA-1 or SHA-256) to
Stryker. Because Stryker tests branch and tag names before its SHA lookup, the
task fails closed if any local Git ref name contains that SHA. It also rejects
untracked files with `git add -N` guidance because Git diff cannot review them.

## Configure pull request review

`.github/CODEOWNERS` deliberately assigns every path to the placeholder owner
because source files can carry mutation classifications and analyzer
suppressions. Point the placeholder at a real human, require the `quality` job
and Code Owner review, dismiss stale approvals on every new commit, and
disallow protection bypass. The latest-push approval option is not a substitute
for stale dismissal: its approver need not be the code owner. These host
settings turn "loosening requires human countersign" from an instruction into
a gate.
