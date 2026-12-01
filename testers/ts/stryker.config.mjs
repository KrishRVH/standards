/**
 * Mutation gate: would the tests notice if this code were wrong?
 * - `mise run ts:mutants` runs the full sweep (`--force` bypasses the cache).
 * - `mise run ts:mutants:diff` is the incremental inner loop.
 * - A surviving mutant is a review finding with exactly three exits: the
 *   suite gains a test that kills it, the code loses the branch the suite
 *   cannot reach, or a `// Stryker disable next-line <mutator>: <reason>`
 *   comment classifies it as unobservable — a wall edit requiring human
 *   countersign.
 * - `thresholds.break` is pinned at the measured floor. The template's 100
 *   fails the gate on any surviving or uncovered mutant; a project that
 *   measures lower pins its own floor, which is then a coarse regression
 *   alarm, and survivors in changed code are dispositioned in review. Raising
 *   it as mutants die is normal work; lowering it is a wall edit that requires
 *   human countersign.
 * - `src/main.*` is the composition root under every supported source suffix:
 *   side-effectful wiring with no unit seam, verified by the preflight gates.
 * - `inPlace: false` mutates a sandbox copy, so an interrupted run cannot
 *   leave mutated source behind; the report gate rejects in-place runs.
 * - `coverageAnalysis`, `incrementalFile`, and `thresholds.high`/`low` pin
 *   Stryker's current defaults so an upstream change cannot silently move
 *   the reporting surface; only `break` is load-bearing.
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
 * - Stryker runs the whole `bun.testFiles` list for every static mutant, so
 *   the list holds only test files that import application source directly.
 *   Tooling and contract tests that exercise configuration, scripts, or
 *   helpers cannot observe a source mutation and still run in the preflight
 *   gate. A unit test must import `src/` itself to count; a test that reaches
 *   source only through a helper drops its mutants to no-coverage, which the
 *   score surfaces instead of hiding.
 */
import { globSync, readFileSync } from 'node:fs';

const sourceImport = /from\s+['"](?:\.\.\/)+src\//u;
const testFiles = globSync('tests/**/*.test.{cts,mts,ts,tsx}')
  .filter((file) => sourceImport.test(readFileSync(file, 'utf8')))
  .sort();

// eslint-disable-next-line standards/no-default-export -- Stryker loads its config through a default export by contract.
export default {
  testRunner: 'bun',
  plugins: ['@hughescr/stryker-bun-runner'],
  coverageAnalysis: 'perTest',
  inPlace: false,
  mutate: ['src/**/*.{cts,mts,ts,tsx}', '!src/main.{cts,mts,ts,tsx}'],
  incremental: true,
  incrementalFile: 'reports/stryker-incremental.json',
  concurrency: 4,
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  thresholds: { high: 80, low: 60, break: 100 },
  timeoutMS: 30000,
  bun: { timeout: 60000, testFiles },
};
