# Python Standards

## Set up the project

Copy `pyproject.toml`, `scripts/`, and `.github/` (workflow, CODEOWNERS, and
pull request template). Replace `project-name` with the distribution name and
`project_name` with the import package under `src/`.

Merge the [Python agent guide](AGENTS.md) into the project's guide. Copy or
merge `shared/.gitignore` to keep `mutants/`, `.mutmut-run.lock`,
`.hypothesis/`, and other tool output out of version control.

Register the Hypothesis `ci` profile in `tests/conftest.py`. Pin triaged
counterexamples as `@example` cases.

```python
from hypothesis import settings

settings.register_profile("ci", derandomize=False, print_blob=True)
settings.load_profile("ci")
```

Copy the shared mise template and Python task fragment to these paths.

```text
.config/mise/config.toml
.config/mise/conf.d/20-python.toml
.config/mise/tasks/hygiene
```

Generate and commit `uv.lock` with `mise run py:lock`. The gate fails on
a missing or stale lockfile. To establish the mutation floor, run
`MUTMUT_FLOOR=0 mise run py:mutants` once. Copy the complete decimal from
`Ratchet floor candidate` into `.mutmut-floor` and commit it.

## Run the checks

Use `mise run py:standards` for Ruff fixes and formatting. Run
`mise run py:standards:check` for the full Python gate. The shared
`fmt`, `lint`, `test`, and `standards:check` tasks dispatch to the corresponding
Python tasks. See `mise tasks` for individual checks.

- Ruff checks imports, security, ambient state, blocking async calls, and
  naive datetimes. [pyproject.toml](pyproject.toml) lists the rules and
  replacements for banned APIs. Basedpyright runs in `all` mode.
- Tests measure branch coverage against `fail_under`. The gate also checks
  wheel and source distributions, missing and unused dependencies with
  deptry, and locked dependencies with `py:audit`.
- `py:deep` adds mypy, exact zero-missing documentation coverage, complexity,
  dataclass slots, and high-confidence dead-code checks. Use
  `mise run py:standards:check:deep` to run the standard gate, including the
  dependency audit, before these analyzers.

Adjust strictness to the project's risk, lifecycle, and typing requirements.

## Suppression policy and scanner scope

The [local exception rules](AGENTS.md#local-exceptions) give the accepted
forms and the two-rule mypy exception for Hypothesis. Ruff removes stale
`noqa` comments during `py:standards` and rejects invalid codes. Ruff security
checks and Bandit run independently. Each finding needs its own exception.

`py:suppressions` tokenizes comments, including directives after another
comment fragment. It catches alternate Coverage spellings and mutmut
exclusions hidden in another directive's reason. Coverage reads raw source
text, so under `src/` the scanner also rejects pragma text outside a single
comment. The `exclude_also` patterns anchor at line start to avoid matching
mentions in trailing comments and strings. A line of a multiline string
that starts with a pattern can still match.

With no arguments, the scanner checks root-level `.py` and `.pyi` files,
packages, tests, and scripts. It prunes dependency, cache, and generated
trees while retaining nested first-party packages named `mutants/` or
`vendor/`. Python file symlinks stay in scope. Directory symlinks outside
pruned trees fail because tools disagree on which files to inspect and
package. Ruff, Bandit, and Vulture also inspect nested `mutants/` directories.

## Mutation testing

`py:mutants` runs a cold sweep against the committed `.mutmut-floor`. The
report must have consistent terminal counts and at least one executed
mutant. Skipped and untested mutants count toward the total used to
calculate the score, but they cannot satisfy the execution requirement.
The floor detects overall regressions. Review each survivor in changed
code. During development, `py:mutants:incremental` can reuse valid
per-function results.

Both tasks hold a kernel lock on `.mutmut-run.lock` across preparation,
mutation, report export, and validation. An overlapping run fails before it
touches shared state. The lock passes to mutmut and its children and clears
when the last process exits, including after failures.

## Configure pull request review

`.github/CODEOWNERS` deliberately assigns every path to the placeholder owner
because source files can carry mutation classifications and diagnostic
suppressions. Point the placeholder at a real human, require the `quality` job
and Code Owner review, dismiss stale approvals on every new commit, and
disallow protection bypass. The latest-push approval option is not a substitute
for stale dismissal: its approver need not be the code owner. These host
settings turn "loosening requires human countersign" from an instruction into
a gate.
