# Ideas

Catalog-wide proposals that are worth doing but not yet worth their churn, and
proposals that wait on an upstream change. Each entry states the problem, the
proposal, and its tradeoff. Delete an entry when it lands or is rejected; git
keeps the history.

## Profile docs that survive copying

**Problem.** A profile's `AGENTS.md` is a fragment merged into a project's root
agent guide, but it links to the profile's `README.md`, for example the TS
upgrade workflow, the Rust mutation operation, and the Python mutation-lock
recovery. After the merge, those links resolve to the adopter's own README, so
an agent in the adopting repository cannot reach the operational guidance and
nothing fails to say so. Python, Rust, Shell, Swift, TS, Go, and C# carry such
links.

**Proposal.** Move the operational sections each `AGENTS.md` links to into a
copied `docs/<lang>-standards.md` per profile, point the links there, and keep
`README.md` as the catalog's adoption page. TS already ships its Effect guides
under `docs/effect/`.

**For.** Links keep working after copying; README becomes purely
catalog-facing, so adopters never weigh copying it over their own.

**Against.** About seven profiles change at once: README splits, new mirror
entries, re-pointed links, and adjusted documentation tests. Each profile then
maintains two documents with a boundary between adoption and operation, and
adopters carry one more file.

**Alternatives.** Link to the catalog on GitHub, which works anywhere but needs
network and shows the catalog's latest version rather than the copied one; or
inline the must-know facts into each `AGENTS.md`, which costs context on every
turn.

## One Python type checker

**Problem.** The Python profile runs two type checkers: basedpyright in the gate
and mypy in `py:deep`. basedpyright installs a Node runtime with it, about
270 MB in the development environment, and each checker adds its own
suppression grammar to `py:suppressions`.

**Proposal.** Replace both with ty once it reports `Any`: an explicit `Any`, an
unannotated parameter, and `Any` that flows out of a library call. ty 1.0.0 has
no rule for the first two and reports the third only where an annotated
function returns it. They are the profile's main type wall: `reportAny`,
`reportExplicitAny`, the Unknown reports of `all` mode, and mypy's
`disallow_any_*`. ty 1.0.0 also has no report for unreachable code, an
uninitialized instance variable, or an unused parameter.

**For.** One 40 MB binary from the vendor of uv and Ruff. ty checks the fixture
in 0.05 s where basedpyright takes 1.1 s. `# ty: ignore[rule] -- reason` fits
the suppression protocol, and ty reports stale, unknown, and renamed rule names
in an ignore comment.

**Against.** Every reasoned `# pyright: ignore` in a project is rewritten, ty
infers differently enough to raise new diagnostics, and its minor releases may
add type errors.

**Alternatives.** Ruff's `ANN` rules cover a missing annotation and an explicit
`Any` syntactically, but not `Any` that flows from a call. Running ty beside
basedpyright adds a second suppression grammar for little extra coverage.
