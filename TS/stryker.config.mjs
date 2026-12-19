/**
 * Mutation gate: would the tests notice if this code were wrong?
 * - `mise run ts:mutants` runs the full sweep (`--force` bypasses the cache).
 * - `mise run ts:mutants:diff` is the incremental inner loop.
 * - `thresholds.break` is pinned at the measured floor. The template's 100
 *   fails the gate on any surviving or uncovered mutant; a project that
 *   measures lower pins its own floor, which is then a coarse regression
 *   alarm, and survivors in changed code are dispositioned in review. Raising
 *   it as mutants die is normal work; lowering it is a wall edit that requires
 *   human countersign.
 * - `src/main.*` is the composition root under every supported source suffix:
 *   side-effectful wiring with no unit seam. `tests/preflight/main.test.*` runs
 *   it as a process.
 * - `inPlace: false` mutates a sandbox copy, so an interrupted run cannot
 *   leave mutated source behind; the report gate rejects in-place runs.
 * - `coverageAnalysis` and `thresholds.high`/`low` pin Stryker's current
 *   defaults so an upstream change cannot silently move the reporting
 *   surface; only `break` is load-bearing.
 * - The pinned Stryker core and Bun runner run under Bun for both mutation
 *   orchestration and tests; the full gate verifies this version pairing.
 * - Stryker core sizes each mutant run's timeout from the measured test time
 *   scaled by its timeout factor, plus 30 seconds of absolute deviation, and
 *   the Bun runner ends the run just before it. Ordinary host load must not
 *   turn survivors into score-inflating timeouts. `bun.timeout` budgets only
 *   the dry run, which the runner extends by a 30-second drain allowance; 60
 *   seconds keeps a loaded host from failing it.
 * - Four mutation workers keep the sweep short while leaving capacity for
 *   Bun's child processes and for a second fixture gate in the repository
 *   aggregate; CPU-count concurrency oversubscribes the host and makes timeout
 *   outcomes load-dependent.
 * - The Bun runner discovers tests in the sandbox. Static mutants run the
 *   whole suite, so keep tests that never load `src/` in the test process
 *   under `tests/preflight/`. The preflight gate runs them once. Keep shared
 *   test inputs outside that directory so the sandbox includes them.
 */
// eslint-disable-next-line standards/no-default-export -- Stryker loads its config through a default export by contract.
export default {
  testRunner: 'bun',
  plugins: ['@hughescr/stryker-bun-runner'],
  coverageAnalysis: 'perTest',
  inPlace: false,
  ignorePatterns: ['/{.scratch,artifacts,build,coverage,dist,out,reports}', '/tests/preflight'],
  mutate: ['src/**/*.{cts,mts,ts,tsx}', '!src/main.{cts,mts,ts,tsx}'],
  incremental: true,
  concurrency: 4,
  reporters: ['clear-text', 'progress'],
  thresholds: { high: 80, low: 60, break: 100 },
  timeoutMS: 30_000,
  bun: { timeout: 60_000 },
};
