import { expect, test } from 'bun:test';

import { lintBatch } from '../support/lint-probe.js';

/**
 * Contract tests: the shared state, source-policy, failure-channel,
 * test-evidence, and component rules in bunfig.toml must actually fire. A dropped native
 * or local plugin rule would otherwise leave the gate green while the wall
 * silently stops existing. Every probe lints in one batched bun lint run.
 */
const probe = lintBatch();
const applicationSourceExtensions = ['cts', 'mts', 'ts', 'tsx'] as const;
const unsupportedApplicationSourceExtensions = ['cjs', 'js', 'jsx', 'mjs'] as const;
const effectPayload =
  "import { Effect, Schema } from 'effect';\nconst Payload = Schema.Struct({ count: Schema.Number });\n";
const everyExtensionCases: readonly {
  readonly directory?: 'tests';
  readonly name: string;
  readonly ruleId: string;
  readonly source: string;
}[] = [
  {
    name: 'bare setImmediate',
    ruleId: 'no-restricted-globals',
    source: 'setImmediate(() => undefined);\n',
  },
  {
    name: 'qualified setImmediate',
    ruleId: 'standards/no-ambient-runtime',
    source: 'globalThis.setImmediate(() => undefined);\n',
  },
  {
    name: 'orDie',
    ruleId: 'standards/no-or-die',
    source: "import { Effect } from 'effect';\nexport const crashed = Effect.orDie(Effect.fail('expected'));\n",
  },
  {
    name: 'sync decode in an Effect body',
    ruleId: 'standards/no-sync-schema-in-effect',
    source: `${effectPayload}export const load = Effect.gen(function* () {\n  yield* Effect.void;\n  return Schema.decodeUnknownSync(Payload)({});\n});\n`,
  },
  {
    directory: 'tests',
    name: 'focused test',
    ruleId: 'standards/no-excluded-tests',
    source: "import { test } from 'bun:test';\ntest.only('probe', () => undefined);\n",
  },
];

for (const extension of applicationSourceExtensions) {
  const wallResult = probe(
    'let moduleCounter = 0;\nglobalThis.counter++;\nvoid moduleCounter;\n',
    `src/state-wall-probe.${extension}`,
  );
  const caseResults = everyExtensionCases.map((wallCase) => ({
    result: probe(wallCase.source, `${wallCase.directory ?? 'src'}/state-wall-probe.${extension}`),
    wallCase,
  }));

  test(`the application state walls cover .${extension} source`, async () => {
    const messages = await wallResult();

    expect(
      messages.some(
        ({ ruleId, severity, message }) =>
          ruleId === 'standards/no-module-mutable-binding' &&
          severity === 'error' &&
          message.includes('Module-scope mutable binding is ambient shared state'),
      ),
      `.${extension} module wall: ${JSON.stringify(messages)}`,
    ).toBe(true);
    expect(
      messages.some(({ ruleId, severity }) => ruleId === 'standards/no-global-mutation' && severity === 'error'),
      `.${extension} global wall: ${JSON.stringify(messages)}`,
    ).toBe(true);

    for (const { result, wallCase } of caseResults) {
      const caseMessages = await result();
      expect(
        caseMessages.some(({ ruleId, severity }) => ruleId === wallCase.ruleId && severity === 'error'),
        `.${extension} ${wallCase.name} wall: ${JSON.stringify(caseMessages)}`,
      ).toBe(true);
    }
  });
}

for (const extension of unsupportedApplicationSourceExtensions) {
  const result = probe('const value = 1;\nvoid value;\n', `src/state-wall-probe.${extension}`);
  test(`the application source policy rejects .${extension} source before it can bypass typechecking`, async () => {
    const messages = await result();

    expect(
      messages.some(
        ({ ruleId, severity, message }) =>
          ruleId === 'standards/typescript-source-only' &&
          severity === 'error' &&
          message.includes('First-party application source must use .ts, .mts, .cts, or .tsx'),
      ),
      `.${extension} source policy: ${JSON.stringify(messages)}`,
    ).toBe(true);
  });
}

const generatedNameResult = probe('let moduleCounter = 0;\nvoid moduleCounter;\n', 'src/reports/state-wall-probe.ts');

test('the walls cover a source directory named like generated output', async () => {
  const messages = await generatedNameResult();

  expect(
    messages.some(({ ruleId, severity }) => ruleId === 'standards/no-module-mutable-binding' && severity === 'error'),
    JSON.stringify(messages),
  ).toBe(true);
});

const exportedBindingResult = probe('export let counter = 0;\n');
test('the state wall mechanically rejects exported mutable bindings', async () => {
  const messages = await exportedBindingResult();

  expect(
    messages.some(
      ({ ruleId, severity, message }) =>
        ruleId === 'standards/no-module-mutable-binding' &&
        severity === 'error' &&
        message.includes('Exported mutable binding is a global mutable singleton'),
    ),
  ).toBe(true);
});

const globalMutationResult = probe('globalThis.flag = true;\n');
test('the state wall mechanically rejects globalThis mutation', async () => {
  const messages = await globalMutationResult();

  expect(
    messages.some(
      ({ ruleId, severity, message }) =>
        ruleId === 'standards/no-global-mutation' &&
        severity === 'error' &&
        message.includes('Mutating the ambient global object creates ambient state'),
    ),
  ).toBe(true);
});

const ambientStateBypasses: readonly {
  readonly name: string;
  readonly ruleId: string;
  readonly source: string;
}[] = [
  {
    name: 'extracted setImmediate alias',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const runSoon = globalThis.setImmediate;\nvoid runSoon;\n',
  },
  {
    name: 'destructured setImmediate alias',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const { setImmediate: runSoon } = globalThis;\nvoid runSoon;\n',
  },
  {
    name: 'bare queueMicrotask',
    ruleId: 'no-restricted-globals',
    source: 'queueMicrotask(() => undefined);\n',
  },
  {
    name: 'Bun sleep',
    ruleId: 'standards/no-ambient-runtime',
    source: 'void Bun.sleep(1);\n',
  },
  {
    name: 'module collection write',
    ruleId: 'standards/no-module-mutable-binding',
    source: 'const seen = new Set<string>();\nexport const mark = (key: string): Set<string> => seen.add(key);\n',
  },
  {
    name: 'globalThis deletion',
    ruleId: 'standards/no-global-mutation',
    source: 'delete globalThis.counter;\n',
  },
  {
    name: 'Node global root reassignment',
    ruleId: 'standards/no-global-mutation',
    source: 'global = {};\n',
  },
  {
    name: 'Object.defineProperty on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "Object.defineProperty(globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'Reflect.set on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "Reflect.set(globalThis, 'counter', 1);\n",
  },
  {
    name: 'ambient Object.defineProperty on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "globalThis.Object.defineProperty(globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'ambient Reflect.set on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "globalThis.Reflect.set(globalThis, 'counter', 1);\n",
  },
  {
    name: 'Reflect.preventExtensions on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: 'Reflect.preventExtensions(globalThis);\n',
  },
  {
    name: 'ambient Reflect.preventExtensions on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: 'globalThis.Reflect.preventExtensions(globalThis);\n',
  },
  {
    name: 'aliased Reflect.preventExtensions on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: 'const stop = Reflect.preventExtensions;\nstop(globalThis);\n',
  },
  {
    name: 'aliased ambient Object mutation methods',
    ruleId: 'standards/no-global-mutation',
    source:
      "const ObjectAlias = globalThis.Object;\nObjectAlias.defineProperty(globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'destructured ambient Object aliases',
    ruleId: 'standards/no-global-mutation',
    source:
      "const { Object: ObjectAlias } = globalThis;\nObjectAlias.defineProperty(globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'destructured ambient global aliases',
    ruleId: 'standards/no-global-mutation',
    source: 'const { globalThis: root } = globalThis;\nvoid root;\n',
  },
  {
    name: 'assigned destructured ambient Object aliases',
    ruleId: 'standards/no-global-mutation',
    source: [
      'export function mutate(useAmbient: boolean): void {',
      '  let ObjectAlias = Object;',
      '  if (useAmbient) {',
      '    ({ Object: ObjectAlias } = globalThis);',
      '  }',
      "  ObjectAlias.defineProperty(globalThis, 'counter', { value: 1 });",
      '}',
      '',
    ].join('\n'),
  },
  {
    name: 'destructuring assignment into globalThis',
    ruleId: 'standards/no-global-mutation',
    source: '({ value: globalThis.counter } = { value: 1 });\n',
  },
  {
    name: 'Object.defineProperty.call on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "Object.defineProperty.call(Object, globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'Reflect.set.call on globalThis',
    ruleId: 'standards/no-global-mutation',
    source: "Reflect.set.call(Reflect, globalThis, 'counter', 1);\n",
  },
  {
    name: 'qualified global timers',
    ruleId: 'standards/no-ambient-runtime',
    source: 'globalThis.setTimeout(() => undefined, 1);\n',
  },
  {
    name: 'Node global timers',
    ruleId: 'standards/no-ambient-runtime',
    source: 'global.setTimeout(() => undefined, 1);\n',
  },
  {
    name: 'bare cluster imports',
    ruleId: '@typescript-eslint/no-restricted-imports',
    source: "import cluster from 'cluster';\nvoid cluster;\n",
  },
  {
    name: 'bare worker imports',
    ruleId: '@typescript-eslint/no-restricted-imports',
    source: "import workers from 'worker_threads';\nvoid workers;\n",
  },
  {
    name: 'dynamic cluster imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "await import('node:cluster');\n",
  },
  {
    name: 'dynamic worker imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "await import('worker_threads');\n",
  },
  {
    name: 'static timer-module imports',
    ruleId: '@typescript-eslint/no-restricted-imports',
    source: "import { setTimeout as delay } from 'node:timers';\nvoid delay;\n",
  },
  {
    name: 'static promise timer-module imports',
    ruleId: '@typescript-eslint/no-restricted-imports',
    source: "import { setTimeout as delay } from 'node:timers/promises';\nvoid delay;\n",
  },
  {
    name: 'dynamic timer-module imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "await import('node:timers');\n",
  },
  {
    name: 'dynamic promise timer-module imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "await import('node:timers/promises');\n",
  },
  {
    name: 'globalThis mutation through an alias',
    ruleId: 'standards/no-global-mutation',
    source: 'const root = globalThis;\nroot.counter = 1;\n',
  },
  {
    name: 'mutable globalThis alias creation',
    ruleId: 'standards/no-global-mutation',
    source: 'let root = globalThis;\nvoid root;\n',
  },
  {
    name: 'default-parameter globalThis alias creation',
    ruleId: 'standards/no-global-mutation',
    source: 'export function inspect(root = globalThis): unknown {\n  return root;\n}\n',
  },
  {
    name: 'computed Object mutation methods',
    ruleId: 'standards/no-global-mutation',
    source: "const method = 'define' + 'Property';\nObject[method](globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'aliased Object mutation methods and globalThis targets',
    ruleId: 'standards/no-global-mutation',
    source: "const root = globalThis;\nconst define = Object.defineProperty;\ndefine(root, 'counter', { value: 1 });\n",
  },
  {
    name: 'destructured Object mutation methods',
    ruleId: 'standards/no-global-mutation',
    source: "const { defineProperty: define } = Object;\ndefine(globalThis, 'counter', { value: 1 });\n",
  },
  {
    name: 'computed aliased Reflect mutation methods',
    ruleId: 'standards/no-global-mutation',
    source: "const reflection = Reflect;\nconst method = 'set';\nreflection[method](globalThis, 'counter', 1);\n",
  },
  {
    name: 'qualified global timers through aliases',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const root = globalThis;\nroot.setInterval(() => undefined, 1);\n',
  },
  {
    name: 'aliased qualified global timers',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const delay = globalThis.setTimeout;\ndelay(() => undefined, 1);\n',
  },
  {
    name: 'qualified global timer call indirection',
    ruleId: 'standards/no-ambient-runtime',
    source: 'globalThis.setTimeout.call(globalThis, () => undefined, 1);\n',
  },
  {
    name: 'qualified global timer binding',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const delay = globalThis.setTimeout.bind(globalThis);\nvoid delay;\n',
  },
  {
    name: 'destructured qualified global timeouts',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const { setTimeout: delay } = globalThis;\ndelay(() => undefined, 1);\n',
  },
  {
    name: 'destructured qualified global intervals',
    ruleId: 'standards/no-ambient-runtime',
    source: 'const { setInterval: repeat } = globalThis;\nrepeat(() => undefined, 1);\n',
  },
  {
    name: 'template-literal process imports',
    ruleId: 'standards/no-ambient-runtime',
    source: 'await import(`node:cluster`);\n',
  },
  {
    name: 'statically interpolated process imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "const moduleName = 'worker_threads';\nawait import(`${moduleName}`);\n",
  },
  {
    name: 'repeated statically interpolated process imports',
    ruleId: 'standards/no-ambient-runtime',
    source: "const empty = '';\nawait import(`${empty}worker_threads${empty}`);\n",
  },
  {
    name: 'CommonJS worker loading',
    ruleId: '@typescript-eslint/no-require-imports',
    source: "const workers = require('worker_threads');\nvoid workers;\n",
  },
  {
    name: 'CommonJS cluster loading',
    ruleId: '@typescript-eslint/no-require-imports',
    source: "const cluster = require('node:cluster');\nvoid cluster;\n",
  },
];

for (const bypass of ambientStateBypasses) {
  const result = probe(bypass.source);
  test(`the state wall rejects ${bypass.name}`, async () => {
    const messages = await result();

    expect(
      messages.some(({ ruleId, severity }) => ruleId === bypass.ruleId && severity === 'error'),
      `${bypass.name}: ${JSON.stringify(messages)}`,
    ).toBe(true);
  });
}

const mutatorTargetResult = probe(
  [
    'const copy: Record<string, unknown> = {};',
    'Object.assign(copy, globalThis);',
    "Object.defineProperty(copy, 'original', { value: globalThis });",
    "globalThis.Object.defineProperty(copy, 'original', { value: globalThis });",
    "Object.defineProperty.call(Object, copy, 'original', { value: globalThis });",
    "Reflect.set(copy, 'original', globalThis);",
    "globalThis.Reflect.set(copy, 'original', globalThis);",
    "Reflect.set.call(Reflect, copy, 'original', globalThis);",
    'Reflect.preventExtensions(copy);',
  ].join('\n'),
);
test('the mutation rule considers only the mutator target argument', async () => {
  const messages = await mutatorTargetResult();

  expect(messages.some(({ ruleId }) => ruleId === 'standards/no-global-mutation')).toBe(false);
});

const shadowedGlobalThisResult = probe(
  'export function update(globalThis: { flag: boolean }): void {\n  globalThis.flag = true;\n}\n',
);
test('the mutation rule respects a lexically shadowed globalThis parameter', async () => {
  const messages = await shadowedGlobalThisResult();

  expect(messages.some(({ ruleId }) => ruleId === 'standards/no-global-mutation')).toBe(false);
});

const shadowedGlobalResult = probe(
  'export function replace(global: unknown): void {\n  global = {};\n  void global;\n}\n',
);
test('the mutation rule respects a lexically shadowed Node global parameter', async () => {
  const messages = await shadowedGlobalResult();

  expect(messages.some(({ ruleId }) => ruleId === 'standards/no-global-mutation')).toBe(false);
});

const shadowedCommonJsResult = probe(
  'function use(require, module, exports) {\n  require();\n  module.exports = {};\n  exports.value = 1;\n}\nvoid use;\n',
  'scripts/shadowed-commonjs.mjs',
);
test('the ESM rule respects lexically shadowed CommonJS names', async () => {
  const messages = await shadowedCommonJsResult();

  expect(messages.some(({ ruleId }) => ruleId === 'standards/esm-only')).toBe(false);
});

const commonJsResult = probe('module.exports = {};\n', 'scripts/lint-probe.mjs');
test('the ESM rule rejects CommonJS exports in tooling JavaScript', async () => {
  const messages = await commonJsResult();

  expect(
    messages.some(({ ruleId, severity }) => ruleId === 'standards/esm-only' && severity === 'error'),
    JSON.stringify(messages),
  ).toBe(true);
});

const floatingPromiseResult = probe('void Promise.resolve(1);\n');
test('type-aware linting rejects floating promises even when they are explicitly voided', async () => {
  const messages = await floatingPromiseResult();

  expect(
    messages.some(
      ({ ruleId, severity }) => ruleId === '@typescript-eslint/no-floating-promises' && severity === 'error',
    ),
  ).toBe(true);
});

const uselessAssignmentResult = probe(
  'function value(): number {\n  let result = 1;\n  result = 2;\n  return result;\n}\nvoid value;\n',
);
test('the linter rejects overwritten assignments that are never observed', async () => {
  const messages = await uselessAssignmentResult();

  expect(messages.some(({ ruleId, severity }) => ruleId === 'no-useless-assignment' && severity === 'error')).toBe(
    true,
  );
});

const unnecessaryConditionResult = probe(
  "function value(input: string): string {\n  if (input === undefined) {\n    return '';\n  }\n  return input;\n}\nvoid value;\n",
);
test('type-aware linting rejects conditions proven unnecessary', async () => {
  const messages = await unnecessaryConditionResult();

  expect(
    messages.some(
      ({ ruleId, severity }) => ruleId === '@typescript-eslint/no-unnecessary-condition' && severity === 'error',
    ),
  ).toBe(true);
});

// The compiler erases a namespace that holds only types, so lint alone rejects it.
const typeNamespaceResult = probe('namespace Shapes {\n  export type Id = string;\n}\nexport type Id = Shapes.Id;\n');
test('the linter rejects a namespace the compiler would erase', async () => {
  const messages = await typeNamespaceResult();

  expect(
    messages.some(({ ruleId, severity }) => ruleId === '@typescript-eslint/no-namespace' && severity === 'error'),
    JSON.stringify(messages),
  ).toBe(true);
});

const rawRunFork = probe('const runtime = { runFork: () => 1 }; runtime.runFork();', 'src/UnsafeComponent.tsx');
const missingAlt = probe('<img src="/avatar.png" />;', 'src/UnsafeImage.tsx');

test('the UI overlay mechanically rejects raw runFork in component source', async () => {
  const messages = await rawRunFork();

  expect(messages.some(({ ruleId, severity }) => ruleId === 'no-restricted-properties' && severity === 'error')).toBe(
    true,
  );
});

test('the UI overlay mechanically rejects inaccessible component markup', async () => {
  const messages = await missingAlt();

  expect(messages.some(({ ruleId, severity }) => ruleId === 'jsx-a11y/alt-text' && severity === 'error')).toBe(true);
});

// Bun fills each option a rule leaves unset with its own default, and some of
// those defaults are looser than ESLint's. Each probe proves that bunfig.toml
// keeps the stricter option, or that a rule still fires where Bun predefines
// host globals.
const strictOptionCases: readonly {
  readonly name: string;
  readonly path: string;
  readonly ruleId: string;
  readonly source: string;
}[] = [
  {
    name: 'an ambient namespace outside a declaration file',
    path: 'src/lint-probe.ts',
    ruleId: '@typescript-eslint/no-namespace',
    source: 'declare namespace Ambient {\n  const value: number;\n}\nexport type Value = typeof Ambient.value;\n',
  },
  {
    name: 'an unused rest sibling',
    path: 'src/lint-probe.ts',
    ruleId: '@typescript-eslint/no-unused-vars',
    source:
      'export function rest(input: { a: number; b: number }): object {\n  const { a, ...others } = input;\n  return others;\n}\n',
  },
  {
    name: 'an unused caught error with an underscore',
    path: 'src/lint-probe.ts',
    ruleId: '@typescript-eslint/no-unused-vars',
    source:
      'export function attempt(run: () => void): boolean {\n  try {\n    run();\n    return true;\n  } catch (_error) {\n    return false;\n  }\n}\n',
  },
  {
    name: 'a short-circuit expression statement',
    path: 'src/lint-probe.ts',
    ruleId: '@typescript-eslint/no-unused-expressions',
    source: 'export function maybe(flag: boolean, run: () => void): void {\n  flag && run();\n}\n',
  },
  {
    name: 'an empty object pattern parameter',
    path: 'src/lint-probe.ts',
    ruleId: 'no-empty-pattern',
    source: 'export function ignore({}: object): number {\n  return 1;\n}\n',
  },
  {
    name: 'a fallthrough marked only as no break',
    path: 'src/lint-probe.ts',
    ruleId: 'no-fallthrough',
    source:
      'export function step(value: number): number {\n  let result = value;\n  switch (value) {\n    case 1:\n      result += 1;\n    // no break\n    case 2:\n      return result;\n    default:\n      return 0;\n  }\n}\n',
  },
  {
    name: 'a no-break space in a comment',
    path: 'src/lint-probe.ts',
    ruleId: 'no-irregular-whitespace',
    source: '// a\u00A0b\nexport const value = 1;\n',
  },
  {
    name: 'an optional string in a template literal',
    path: 'src/lint-probe.ts',
    ruleId: '@typescript-eslint/restrict-template-expressions',
    source: `export function label(name?: string): string {\n  return \`name: \${name}\`;\n}\n`,
  },
  {
    name: 'a literal toggle in tooling JavaScript',
    path: 'scripts/lint-probe.mjs',
    ruleId: 'no-constant-binary-expression',
    source: 'export const enabled = false && Date.now() > 0;\n',
  },
  {
    name: 'an unused rest sibling in tooling JavaScript',
    path: 'scripts/lint-probe.mjs',
    ruleId: 'no-unused-vars',
    source: 'export function rest(input) {\n  const { a, ...others } = input;\n  return others;\n}\n',
  },
  {
    name: 'an unused caught error with an underscore in tooling JavaScript',
    path: 'scripts/lint-probe.mjs',
    ruleId: 'no-unused-vars',
    source:
      'export function attempt(run) {\n  try {\n    run();\n    return true;\n  } catch (_error) {\n    return false;\n  }\n}\n',
  },
  {
    name: 'a host global in tooling JavaScript',
    path: 'scripts/lint-probe.mjs',
    ruleId: 'no-undef',
    source: 'export const argv = process.argv;\n',
  },
  {
    name: 'an undeclared name in tooling JavaScript',
    path: 'scripts/lint-probe.mjs',
    ruleId: 'no-undef',
    source: 'export const value = undeclaredProbeName;\n',
  },
];
const strictOptionResults = strictOptionCases.map((optionCase) => ({
  optionCase,
  result: probe(optionCase.source, optionCase.path),
}));
test('the lint config keeps ESLint options where Bun defaults are looser', async () => {
  for (const { optionCase, result } of strictOptionResults) {
    const messages = await result();
    expect(
      messages.some(({ ruleId, severity }) => ruleId === optionCase.ruleId && severity === 'error'),
      `${optionCase.name}: ${JSON.stringify(messages)}`,
    ).toBe(true);
  }
});

interface RuleCase {
  readonly allowed?: true;
  readonly message?: string;
  readonly name: string;
  readonly source: string;
}

function ruleContract(ruleId: string, cases: readonly RuleCase[], directory: 'src' | 'tests' = 'src'): void {
  const results = cases.map((ruleCase) => ({ result: probe(ruleCase.source, `${directory}/lint-probe.ts`), ruleCase }));

  test(`${ruleId} holds its documented boundary`, async () => {
    for (const { result, ruleCase } of results) {
      const messages = await result();
      expect(
        messages.some(
          (reported) =>
            reported.ruleId === ruleId &&
            reported.severity === 'error' &&
            reported.message.includes(ruleCase.message ?? ''),
        ),
        `${ruleCase.name}: ${JSON.stringify(messages)}`,
      ).toBe(ruleCase.allowed !== true);
    }
  });
}

const registry = [
  'export class Registry {',
  '  static readonly items = new Map<string, number>();',
  '  static readonly totals = { count: 0 };',
  '  readonly id = 1;',
  '}',
  '',
].join('\n');

const money = [
  'export class Money {',
  '  static readonly zero = new Money(0);',
  '  readonly cents: number;',
  '  constructor(cents: number) {',
  '    this.cents = cents;',
  '  }',
  '  add(other: Money): Money {',
  '    return new Money(this.cents + other.cents);',
  '  }',
  '}',
  '',
].join('\n');

ruleContract('standards/no-module-mutable-binding', [
  {
    message: 'Mutating module-scope state',
    name: 'a module Map write',
    source:
      'const cache = new Map<string, number>();\nexport const remember = (key: string): unknown => cache.set(key, 1);\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a module array write',
    source: 'const list: string[] = [];\nexport const append = (item: string): number => list.push(item);\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a module object field assignment',
    source: 'const state = { count: 0 };\nexport function bump(): void {\n  state.count += 1;\n}\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a module object field update',
    source: 'const state = { count: 0 };\nexport function bump(): void {\n  state.count++;\n}\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a module object field deletion',
    source:
      'const state: { count?: number } = { count: 0 };\nexport function reset(): void {\n  delete state.count;\n}\n',
  },
  {
    message: 'mutable static field',
    name: 'a mutable static field',
    source: 'export class Registry {\n  static count = 0;\n  readonly id = 1;\n}\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a static member assignment',
    source: `${registry}Registry.totals.count += 1;\n`,
  },
  {
    message: 'Mutating module-scope state',
    name: 'a static collection write',
    source: `${registry}Registry.items.set('a', 1);\n`,
  },
  {
    message: 'Mutating module-scope state',
    name: 'a static collection write through this',
    source: [
      'export class Registry {',
      '  static readonly items = new Map<string, number>();',
      '  readonly id = 1;',
      '  static register(key: string): void {',
      '    this.items.set(key, 1);',
      '  }',
      '}',
      '',
    ].join('\n'),
  },
  {
    message: 'static accessor',
    name: 'a static accessor field',
    source: 'export class Registry {\n  static accessor hits = 0;\n  readonly id = 1;\n}\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a write to a const that shares its name with a type',
    source:
      'export const Counter = { value: 0 };\nexport type Counter = typeof Counter;\nexport function bump(): void {\n  Counter.value += 1;\n}\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a write to an imported object',
    source: "import { registry } from './registry.js';\nexport function count(): void {\n  registry.count += 1;\n}\n",
  },
  {
    allowed: true,
    name: 'a write to a host module object',
    source: "import process from 'node:process';\nprocess.env['PROBE'] = '1';\n",
  },
  {
    allowed: true,
    name: 'a collection method on a deeper member chain',
    source:
      'declare function make(): { items: string[] };\nconst state = { items: [] as string[], sub: make() };\nexport const append = (item: string): number => state.sub.items.push(item);\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a write to a function object',
    source: 'export function tally(): number {\n  tally.calls += 1;\n  return tally.calls;\n}\ntally.calls = 0;\n',
  },
  {
    message: 'Mutating module-scope state',
    name: 'a collection nested in a module object',
    source:
      'const state = { items: [] as string[] };\nexport const append = (item: string): number => state.items.push(item);\n',
  },
  {
    allowed: true,
    name: 'a value method on a static readonly instance',
    source: `${money}export const total = (price: Money): Money => Money.zero.add(price);\n`,
  },
  {
    allowed: true,
    name: 'a value method on a module object property',
    source: `${money}const prices = { base: new Money(1) };\nexport const total = (price: Money): Money => prices.base.add(price);\n`,
  },
  {
    allowed: true,
    name: 'an ambient class declaration',
    source: 'declare class Legacy {\n  static count: number;\n}\nexport type LegacyCount = typeof Legacy.count;\n',
  },
  {
    allowed: true,
    name: 'a never-mutated lookup table',
    source:
      "const allowed = new Set(['a', 'b']);\nexport const isAllowed = (key: string): boolean => allowed.has(key);\n",
  },
  {
    allowed: true,
    name: 'a static readonly layer',
    source: [
      "import { Context, Layer } from 'effect';",
      "export class Probe extends Context.Service<Probe, { readonly ready: boolean }>()('probe/Probe') {",
      '  static readonly layer = Layer.succeed(Probe, { ready: true });',
      '}',
      '',
    ].join('\n'),
  },
  {
    allowed: true,
    name: 'immutable Effect collection updates on imports',
    source: [
      "import { HashMap, HashSet } from 'effect';",
      'const empty = HashMap.empty<string, number>();',
      'export const withKey = (key: string): HashMap.HashMap<string, number> => HashMap.set(empty, key, 1);',
      "export const tags = HashSet.add(HashSet.empty<string>(), 'a');",
      '',
    ].join('\n'),
  },
  {
    allowed: true,
    name: 'function-local collection writes',
    source:
      "export function collect(): string[] {\n  const seen: string[] = [];\n  seen.push('a');\n  return seen;\n}\n",
  },
]);

ruleContract('standards/no-ambient-runtime', [
  { message: 'Use Effect.sleep', name: 'Bun.sleepSync', source: 'Bun.sleepSync(1);\n' },
  {
    message: 'Use Effect.sleep',
    name: 'a named bun sleep import',
    source: "import { sleep } from 'bun';\nvoid sleep;\n",
  },
  {
    message: 'unowned microtask',
    name: 'qualified queueMicrotask',
    source: 'globalThis.queueMicrotask(() => undefined);\n',
  },
  { message: 'BunRuntime.runMain', name: 'process.exit', source: 'process.exit(1);\n' },
  { message: 'BunRuntime.runMain', name: 'process.abort', source: 'process.abort();\n' },
  { message: 'working directory', name: 'process.chdir', source: "process.chdir('/');\n" },
  {
    message: 'BunRuntime.runMain',
    name: 'a destructured process exit',
    source: 'const { exit } = globalThis.process;\nvoid exit;\n',
  },
  {
    message: 'BunRuntime.runMain',
    name: 'a named node:process exit import',
    source: "import { exit } from 'node:process';\nvoid exit;\n",
  },
  {
    message: 'BunRuntime.runMain',
    name: 'exit on an imported process object',
    source: "import process from 'node:process';\nprocess.exit(1);\n",
  },
  {
    message: 'BunRuntime.runMain',
    name: 'a re-exported process exit',
    source: "export { exit as quit } from 'node:process';\n",
  },
  {
    message: 'Use Effect.sleep',
    name: 'a re-exported bun sleep',
    source: "export { sleep as nap } from 'bun';\n",
  },
  {
    allowed: true,
    name: 'a type-only process import',
    source: "import type { exit } from 'node:process';\nexport type Exit = typeof exit;\n",
  },
  {
    allowed: true,
    name: 'an inline type-only process specifier',
    source: "import { type exit } from 'node:process';\nexport type Exit = typeof exit;\n",
  },
  {
    allowed: true,
    name: 'reading process arguments',
    source: 'void globalThis.Bun.argv;\nvoid process.argv;\n',
  },
  {
    allowed: true,
    name: 'an import-equals binding, which names no module',
    source: "import legacy = require('legacy');\nlegacy();\nlegacy.exit(1);\n",
  },
]);

ruleContract(
  'standards/no-excluded-tests',
  [
    {
      message: 'focused test',
      name: 'test.only',
      source: "import { test } from 'bun:test';\ntest.only('probe', () => undefined);\n",
    },
    {
      message: 'focused test',
      name: 'describe.only',
      source: "import { describe } from 'bun:test';\ndescribe.only('probe', () => undefined);\n",
    },
    {
      message: 'focused test',
      name: 'only on an aliased import',
      source: "import { it as check } from 'bun:test';\ncheck.only('probe', () => undefined);\n",
    },
    {
      message: 'focused test',
      name: 'only through a namespace import',
      source: "import * as bunTest from 'bun:test';\nbunTest.test.only('probe', () => undefined);\n",
    },
    {
      message: 'focused test',
      name: 'only on a global registrar',
      source: '/// <reference types="bun-types/test-globals" />\ntest.only(\'probe\', () => undefined);\n',
    },
    {
      message: 'not evidence',
      name: 'the global x-prefixed describe alias',
      source: '/// <reference types="bun-types/test-globals" />\nxdescribe(\'probe\', () => undefined);\n',
    },
    {
      message: 'not evidence',
      name: 'the xit alias through a namespace import',
      source: "import * as bunTest from 'bun:test';\nbunTest.xit('probe', () => undefined);\n",
    },
    ...['failing', 'skip', 'todo'].map((modifier) => ({
      message: 'not evidence',
      name: `test.${modifier}`,
      source: `import { test } from 'bun:test';\ntest.${modifier}('probe', () => undefined);\n`,
    })),
    ...['failingIf', 'if', 'skipIf', 'todoIf'].map((modifier) => ({
      message: 'not evidence',
      name: `test.${modifier}`,
      source: `import { test } from 'bun:test';\ntest.${modifier}(true)('probe', () => undefined);\n`,
    })),
    {
      message: 'not evidence',
      name: 'describe.skip.each',
      source: "import { describe } from 'bun:test';\ndescribe.skip.each([1])('probe %d', () => undefined);\n",
    },
    ...['describe', 'it', 'test'].map((registrar) => ({
      message: 'not evidence',
      name: `the x${registrar} alias`,
      source: `import { x${registrar} } from 'bun:test';\nx${registrar}('probe', () => undefined);\n`,
    })),
    {
      allowed: true,
      name: 'a parameter named like a registrar',
      source: "export const run = (test: { skip: (name: string) => void }): void => {\n  test.skip('probe');\n};\n",
    },
    {
      allowed: true,
      name: 'ordinary and table-driven tests',
      source:
        "import { test } from 'bun:test';\ntest('probe', () => undefined);\ntest.each([1])('probe %d', () => undefined);\n",
    },
  ],
  'tests',
);

const strayTestResults = ['src/lint-probe.test.ts', 'scripts/lint-probe.test.mjs'].map((path) =>
  probe("import { test } from 'bun:test';\ntest.skip('probe', () => undefined);\n", path),
);
test('standards/no-excluded-tests covers a test file in any directory', async () => {
  for (const result of strayTestResults) {
    const messages = await result();
    expect(
      messages.some(({ ruleId, severity }) => ruleId === 'standards/no-excluded-tests' && severity === 'error'),
      JSON.stringify(messages),
    ).toBe(true);
  }
});

const effectGenBody = (expression: string): string =>
  `${effectPayload}export const run = Effect.gen(function* () {\n  yield* Effect.void;\n  return ${expression};\n});\n`;

ruleContract('standards/no-sync-schema-in-effect', [
  ...['decodeSync', 'decodeUnknownSync', 'encodeSync', 'encodeUnknownSync'].map((codec) => ({
    name: `${codec} in Effect.gen`,
    source: effectGenBody(`Schema.${codec}(Payload)({ count: 1 })`),
  })),
  {
    name: 'a hoisted sync decoder called in a named Effect.fn',
    source: `${effectPayload}const decodePayload = Schema.decodeUnknownSync(Payload);\nexport const load = Effect.fn('probe.load')(function* (input: unknown) {\n  yield* Effect.void;\n  return decodePayload(input);\n});\n`,
  },
  {
    name: 'a sync decode in an unnamed Effect.fn',
    source: `${effectPayload}export const load = Effect.fn(function* (input: unknown) {\n  yield* Effect.void;\n  return Schema.decodeUnknownSync(Payload)(input);\n});\n`,
  },
  {
    name: 'a sync decode in Effect.fnUntraced',
    source: `${effectPayload}export const load = Effect.fnUntraced(function* (input: unknown) {\n  yield* Effect.void;\n  return Schema.decodeUnknownSync(Payload)(input);\n});\n`,
  },
  {
    name: 'a sync decoder passed to a call',
    source: effectGenBody('[{}].map(Schema.decodeUnknownSync(Payload))'),
  },
  {
    name: 'a hoisted sync decoder passed to a call',
    source: `${effectPayload}const decodePayload = Schema.decodeUnknownSync(Payload);\nexport const run = Effect.gen(function* () {\n  yield* Effect.void;\n  return [{}].map(decodePayload);\n});\n`,
  },
  {
    name: 'a destructured sync decoder',
    source: `${effectPayload}const { decodeUnknownSync } = Schema;\nexport const run = Effect.gen(function* () {\n  yield* Effect.void;\n  return decodeUnknownSync(Payload)({});\n});\n`,
  },
  {
    allowed: true,
    name: 'a decoder built in an Effect body and applied under Effect.try',
    source: `${effectPayload}export const load = Effect.gen(function* () {\n  const decode = Schema.decodeUnknownSync(Payload);\n  return yield* Effect.try({\n    try: () => decode({}),\n    catch: (cause) => new Error('invalid payload', { cause }),\n  });\n});\n`,
  },
  {
    allowed: true,
    name: 'a sync decode outside an Effect body',
    source: `${effectPayload}export const parse = (input: unknown): unknown => Schema.decodeUnknownSync(Payload)(input);\nvoid Effect;\n`,
  },
  {
    allowed: true,
    name: 'an Effect decode in an Effect body',
    source: effectGenBody('yield* Schema.decodeUnknownEffect(Payload)({})'),
  },
  {
    allowed: true,
    name: 'a sync decode that Effect.try wraps inside an Effect body',
    source: `${effectPayload}export const load = Effect.gen(function* () {\n  return yield* Effect.try({\n    try: () => Schema.decodeUnknownSync(Payload)({}),\n    catch: (cause) => new Error('invalid payload', { cause }),\n  });\n});\n`,
  },
]);

ruleContract('standards/no-or-die', [
  {
    name: 'Effect.orDie',
    source: "import { Effect } from 'effect';\nexport const crashed = Effect.fail('expected').pipe(Effect.orDie);\n",
  },
  {
    name: 'Layer.orDie',
    source: "import { Layer } from 'effect';\nexport const crash = Layer.orDie;\n",
  },
  {
    name: 'a named orDie import',
    source: "import { orDie } from 'effect/Effect';\nvoid orDie;\n",
  },
  {
    name: 'a re-exported orDie',
    source: "export { orDie as crash } from 'effect/Effect';\n",
  },
  {
    allowed: true,
    name: 'a local export named orDie',
    source: 'const orDie = 1;\nexport { orDie };\n',
  },
  {
    allowed: true,
    name: 'a type-only orDie import and re-export',
    source:
      "import type { orDie } from 'effect/Effect';\nexport type { orDie as OrDie } from 'effect/Effect';\nexport type Crash = typeof orDie;\n",
  },
  {
    name: 'a destructured orDie',
    source: "import { Effect } from 'effect';\nconst { orDie: crash } = Effect;\nvoid crash;\n",
  },
]);
