import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { execPath, stdout as standardOutput } from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(new URL('../node_modules/@effect/language-service/cli.js', import.meta.url));
const project = fileURLToPath(new URL('../effect-diagnostics/tsconfig.json', import.meta.url));

const result = spawnSync(
  execPath,
  [cli, 'diagnostics', '--project', project, '--format', 'json', '--severity', 'error'],
  { cwd: root, encoding: 'utf8' },
);

assert.notEqual(
  result.status,
  0,
  `Expected configured Effect diagnostics to fail, but the CLI exited successfully.\n${result.stderr}${result.stdout}`,
);

const report = JSON.parse(result.stdout);

const compareLocations = (left, right) =>
  left.file.localeCompare(right.file) ||
  left.line - right.line ||
  left.column - right.column ||
  left.name.localeCompare(right.name);

const actual = report.diagnostics
  .map((diagnostic) => ({
    column: diagnostic.column,
    file: relative(root, diagnostic.file).split(sep).join('/'),
    line: diagnostic.line,
    name: diagnostic.name,
  }))
  .toSorted(compareLocations);

const at = (fixture, line, column, name) => ({
  column,
  file: `effect-diagnostics/fixtures/${fixture}.ts`,
  line,
  name,
});

const expected = [
  at('any-unknown-error-context', 3, 14, 'anyUnknownInErrorContext'),
  at('any-unknown-error-context', 4, 10, 'anyUnknownInErrorContext'),
  at('any-unknown-error-context', 5, 17, 'anyUnknownInErrorContext'),
  at('class-self-mismatch', 7, 60, 'classSelfMismatch'),
  at('crypto-random-uuid-in-effect', 4, 14, 'cryptoRandomUUIDInEffect'),
  at('effect-fn-implicit-any', 3, 46, 'effectFnImplicitAny'),
  at('effect-gen-adapter', 3, 14, 'anyUnknownInErrorContext'),
  at('effect-gen-adapter', 3, 24, 'anyUnknownInErrorContext'),
  at('effect-gen-adapter', 3, 46, 'effectGenUsesAdapter'),
  at('effect-in-failure', 3, 14, 'effectInFailure'),
  at('effect-in-failure', 3, 24, 'effectInFailure'),
  at('effect-in-void-success', 3, 14, 'effectInVoidSuccess'),
  at('floating-effect', 3, 1, 'floatingEffect'),
  at('generic-effect-service', 3, 14, 'genericEffectServices'),
  at('global-date-in-effect', 4, 15, 'globalDateInEffect'),
  at('global-random-in-effect', 4, 17, 'globalRandomInEffect'),
  at('global-timers-in-effect', 4, 3, 'globalTimersInEffect'),
  at('layer-merge-all-dependencies', 13, 39, 'layerMergeAllWithDependencies'),
  at('lazy-promise-in-sync', 3, 36, 'lazyPromiseInEffectSync'),
  at('missing-effect-context', 6, 14, 'missingEffectContext'),
  // @effect/language-service 0.87.5 reports missingEffectError with the
  // missingEffectContext name. Re-verify the observed name on every upgrade.
  at('missing-effect-error', 9, 59, 'missingEffectContext'),
  at('missing-layer-context', 8, 14, 'missingLayerContext'),
  at('missing-return-yield-star', 5, 3, 'missingReturnYieldStar'),
  at('missing-star-in-yield', 3, 35, 'missingStarInYieldEffectGen'),
  at('missing-star-in-yield', 4, 17, 'missingStarInYieldEffectGen'),
  at('multiple-effect-provide', 10, 41, 'multipleEffectProvide'),
  at('outdated-api', 1, 1, 'outdatedApi'),
  at('outdated-api', 4, 56, 'outdatedApi'),
  at('overridden-schema-constructor', 4, 3, 'overriddenSchemaConstructor'),
  at('process-env-in-effect', 4, 10, 'processEnvInEffect'),
  at('return-effect-in-gen', 4, 3, 'returnEffectInGen'),
  at('run-effect-inside-effect', 4, 21, 'runEffectInsideEffect'),
  at('unknown-in-effect-catch', 3, 14, 'anyUnknownInErrorContext'),
  at('unknown-in-effect-catch', 3, 24, 'anyUnknownInErrorContext'),
  at('unknown-in-effect-catch', 3, 24, 'unknownInEffectCatch'),
  at('unsafe-effect-type-assertion', 5, 24, 'unsafeEffectTypeAssertion'),
  at('unused-next-line-suppression', 3, 1, 'effect(-1)'),
];

const guidanceByDiagnostic = {
  'effect(-1)': 'EFF-027 docs/effect/enforcement.md#eff-027--narrow-diagnostic-suppressions',
  anyUnknownInErrorContext: 'EFF-002 docs/effect/enforcement.md#eff-002--precise-application-channels',
  classSelfMismatch: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  cryptoRandomUUIDInEffect: 'EFF-024 docs/effect/enforcement.md#eff-024--deterministic-synchronization',
  effectFnImplicitAny: 'EFF-002 docs/effect/enforcement.md#eff-002--precise-application-channels',
  effectGenUsesAdapter: 'EFF-028 docs/effect/enforcement.md#eff-028--exact-effect-v4-dependency-evidence',
  effectInFailure: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  effectInVoidSuccess: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  floatingEffect: 'EFF-011 docs/effect/enforcement.md#eff-011--named-runtime-edges',
  genericEffectServices: 'EFF-008 docs/effect/enforcement.md#eff-008--non-generic-runtime-service-identity',
  globalDateInEffect: 'EFF-024 docs/effect/enforcement.md#eff-024--deterministic-synchronization',
  globalRandomInEffect: 'EFF-024 docs/effect/enforcement.md#eff-024--deterministic-synchronization',
  globalTimersInEffect: 'EFF-024 docs/effect/enforcement.md#eff-024--deterministic-synchronization',
  layerMergeAllWithDependencies: 'EFF-010 docs/effect/enforcement.md#eff-010--deliberate-layer-and-runtime-roots',
  lazyPromiseInEffectSync: 'EFF-004 docs/effect/enforcement.md#eff-004--lazy-side-effects',
  missingEffectContext: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  missingLayerContext: 'EFF-010 docs/effect/enforcement.md#eff-010--deliberate-layer-and-runtime-roots',
  missingReturnYieldStar: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  missingStarInYieldEffectGen: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  multipleEffectProvide: 'EFF-010 docs/effect/enforcement.md#eff-010--deliberate-layer-and-runtime-roots',
  outdatedApi: 'EFF-028 docs/effect/enforcement.md#eff-028--exact-effect-v4-dependency-evidence',
  overriddenSchemaConstructor: 'EFF-020 docs/effect/enforcement.md#eff-020--schema-trust-and-wire-boundaries',
  processEnvInEffect: 'EFF-021 docs/effect/enforcement.md#eff-021--secret-containment',
  returnEffectInGen: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
  runEffectInsideEffect: 'EFF-011 docs/effect/enforcement.md#eff-011--named-runtime-edges',
  unknownInEffectCatch: 'EFF-002 docs/effect/enforcement.md#eff-002--precise-application-channels',
  unsafeEffectTypeAssertion: 'EFF-003 docs/effect/enforcement.md#eff-003--accurate-exported-effect-contracts',
};
const expectedNames = [...new Set(expected.map(({ name }) => name))].toSorted();
const missingGuidance = expectedNames.filter((name) => guidanceByDiagnostic[name] === undefined);

assert.deepEqual(missingGuidance, [], 'Every blocking diagnostic needs a direct local rule reference.');

const describeLocation = ({ column, file, line, name }) => `${file}:${String(line)}:${String(column)} ${name}`;
// The locations of `from` that `other` lacks, counting repeats.
const locationsMissingFrom = (other, from) => {
  const remaining = other.map((location) => describeLocation(location));

  return from.filter((location) => {
    const index = remaining.indexOf(describeLocation(location));
    if (index !== -1) {
      remaining.splice(index, 1);
    }

    return index === -1;
  });
};
const drift = [
  ...locationsMissingFrom(actual, expected).map((location) => ['expected, not reported', location]),
  ...locationsMissingFrom(expected, actual).map((location) => ['reported, not expected', location]),
];

if (drift.length > 0) {
  assert.fail(
    [
      'Blocking diagnostics drifted from the pinned list:',
      ...drift.map(
        ([difference, location]) =>
          `  ${difference}: ${describeLocation(location)} (${guidanceByDiagnostic[location.name] ?? 'no local rule'})`,
      ),
    ].join('\n'),
  );
}

const fixtureDirectory = new URL('../effect-diagnostics/fixtures/', import.meta.url);
const triggerFiles = (await readdir(fixtureDirectory))
  .filter((file) => file.endsWith('.ts'))
  .map((file) => `effect-diagnostics/fixtures/${file}`)
  .toSorted();
const diagnosedFiles = [...new Set(actual.map(({ file }) => file))].toSorted();

assert.deepEqual(diagnosedFiles, triggerFiles, 'Every invalid fixture must produce a blocking diagnostic.');

standardOutput.write(`Verified ${String(actual.length)} blocking Effect diagnostic location(s).\n`);
