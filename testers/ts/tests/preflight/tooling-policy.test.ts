import { expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));
const directiveSourceExtensions = ['cjs', 'cts', 'js', 'jsx', 'mjs', 'mts', 'ts', 'tsx'] as const;
const applicationSourceGlob = 'src/**/*.{cts,mts,ts,tsx}';
const compositionRootSourceGlob = 'src/main.{cts,mts,ts,tsx}';
// The Effect language service honors its directive anywhere in a file's text,
// so the probes below assemble the keyword instead of spelling it here.
const effectDirective = ['@effect', 'diagnostics'].join('-');

async function runScript(
  script: string,
  arguments_: readonly string[],
  cwd = projectRoot,
): Promise<{ code: number; stderr: string; stdout: string }> {
  const child = Bun.spawn([process.execPath, fileURLToPath(new URL(script, import.meta.url)), ...arguments_], {
    cwd,
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const [code, stderr, stdout] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
    new Response(child.stdout).text(),
  ]);

  return { code, stderr, stdout };
}

function taskSection(tasks: string, name: string): string {
  return new RegExp(`\\[tasks\\."${name}"\\]\\n([\\s\\S]*?)(?=\\n\\[tasks|$)`, 'u').exec(tasks)?.[1] ?? '';
}

const directiveCases: readonly {
  readonly accepted: boolean;
  readonly name: string;
  readonly source: string;
}[] = [
  {
    accepted: true,
    name: 'reasoned single-line exceptions',
    source: [
      '// eslint-disable-next-line no-console -- CLI output is the command contract.',
      "console.log('ready');",
      '// @ts-expect-error -- the negative fixture deliberately violates the type.',
      'const value: never = true;',
      '// Stryker disable next-line ConditionalExpression: the platform branch is unobservable in this fixture.',
      'const platform = 1;',
    ].join('\n'),
  },
  {
    accepted: true,
    name: 'reasoned Effect diagnostic suppressions',
    source: [
      `// ${effectDirective}-next-line floatingEffect:off -- the adapter keeps this inert value as data.`,
      'const inert = 1;',
      `// ${effectDirective}-next-line effect/floatingEffect:off -- the adapter keeps this inert value as data.`,
      'const prefixed = 2;',
      `const serviceKey = '${effectDirective}/Service';`,
    ].join('\n'),
  },
  {
    accepted: true,
    name: 'named Stryker mutator classifications',
    source: [
      '// Stryker disable next-line StringLiteral: the label is unobservable in this fixture.',
      "const label = 'ready';",
      '// Stryker disable next-line ConditionalExpression, EqualityOperator: the platform branch is unobservable in this fixture.',
      'const ready = label === label;',
    ].join('\n'),
  },
  {
    accepted: true,
    name: 'directive-like string contents',
    source: "const example = 'eslint-disable @ts-ignore Stryker disable all';\n",
  },
  {
    accepted: true,
    name: 'ordinary lowercase ESLint prose and JSX text',
    source: [
      '// eslint keeps the policy mechanical without owning ordinary prose.',
      '// eslint-enable-next-line is not an ESLint directive.',
      'export const copy = <p>eslint-disable is visible interface text</p>;',
    ].join('\n'),
  },
  {
    accepted: true,
    name: 'ordinary Stryker prose',
    source: '// Stryker runs mutations in an isolated sandbox.\n',
  },
  {
    accepted: false,
    name: 'reasonless ESLint exceptions',
    source: '// eslint-disable-next-line no-console\n',
  },
  {
    accepted: false,
    name: 'line comment with a ranged ESLint disable',
    source: '// eslint-disable no-debugger\ndebugger;\n',
  },
  {
    accepted: false,
    name: 'block disable after template interpolation',
    source: 'const label = `value ${1}`;\n/* eslint-disable no-debugger */\ndebugger;\n',
  },
  {
    accepted: false,
    name: 'classification after a backtick regex',
    source: 'const pattern = /`/;\n// Stryker disable all\n',
  },
  {
    accepted: false,
    name: 'suppression in a JSX expression after backtick text',
    source: 'const element = <p>`{/* eslint-disable no-debugger */}</p>;\n',
  },
  {
    accepted: true,
    name: 'directive-like template and JSX text',
    source: 'const template = `value ${1}\n// @ts-ignore`;\nconst element = <p>/* eslint-disable */</p>;\n',
  },
  {
    accepted: false,
    name: 'native Oxlint exceptions',
    source: '// oxlint-disable-next-line no-console -- bypass the shared exception protocol.\n',
  },
  {
    accepted: false,
    name: 'block ESLint exceptions',
    source: '/* eslint-disable-next-line no-console -- too broad */\n',
  },
  {
    accepted: false,
    name: 'self-suppressed exception controls',
    source: '// eslint-disable-next-line @eslint-community/eslint-comments/no-use -- bypass the exception protocol.\n',
  },
  {
    accepted: false,
    name: 'inline-config self-disable exploit',
    source: '/* eslint @eslint-community/eslint-comments/no-use: off -- disable the protocol itself. */\n',
  },
  {
    accepted: false,
    name: 'reasoned block state-wall disable',
    source: '/* eslint-disable standards/no-global-mutation -- bypass the state wall. */\n',
  },
  {
    accepted: false,
    name: 'inline global declaration',
    source: '/* global hiddenState:readonly */\n',
  },
  {
    accepted: false,
    name: 'non-expiring TypeScript exceptions',
    source: '// @ts-ignore -- this escape does not expire.\n',
  },
  {
    accepted: false,
    name: 'triple-slash TypeScript exceptions',
    source: '/// @ts-expect-error -- a third slash is still a suppression.\n',
  },
  {
    accepted: false,
    name: 'JSDoc TypeScript exceptions',
    source: '/** @ts-expect-error -- a block form is still a suppression. */\n',
  },
  {
    accepted: false,
    name: 'multi-line block TypeScript exceptions',
    source: '/*\n * TypeScript reads the last line.\n * @ts-ignore */\n',
  },
  ...[
    ['lowercase', 'all'],
    ['capitalized', 'All'],
    ['listed', 'StringLiteral, all'],
  ].map(([name, mutators]) => ({
    accepted: false,
    name: `the ${name} Stryker wildcard`,
    source: `// Stryker disable next-line ${mutators}: the platform branch is unobservable in this fixture.\n`,
  })),
  {
    accepted: false,
    name: 'unreasoned named Stryker classifications',
    source: '// Stryker disable next-line StringLiteral\n',
  },
  {
    accepted: false,
    name: 'ranged named Stryker classifications',
    source: '// Stryker disable StringLiteral: the range hides every later literal.\n',
  },
  {
    accepted: false,
    name: 'file-wide Effect wildcard suppressions',
    source: `// ${effectDirective} *:off\n`,
  },
  {
    accepted: false,
    name: 'file-wide Effect rule suppressions',
    source: `/** ${effectDirective} floatingEffect:skip-file */\n`,
  },
  {
    accepted: false,
    name: 'wildcard Effect next-line suppressions',
    source: `// ${effectDirective}-next-line *:off -- every diagnostic on the line disappears.\n`,
  },
  {
    accepted: false,
    name: 'reasonless Effect next-line suppressions',
    source: `// ${effectDirective}-next-line floatingEffect:off\n`,
  },
  {
    accepted: false,
    name: 'multi-rule Effect next-line suppressions',
    source: `// ${effectDirective}-next-line floatingEffect:off anyUnknownInErrorContext:off -- two diagnostics share one reason.\n`,
  },
  {
    accepted: false,
    name: 'Effect severity downgrades',
    source: `// ${effectDirective}-next-line floatingEffect:warning -- a downgrade is not the shared protocol.\n`,
  },
  {
    accepted: false,
    name: 'block Effect next-line suppressions',
    source: `/* ${effectDirective}-next-line floatingEffect:off -- the block form is not the shared protocol. */\n`,
  },
  {
    accepted: false,
    name: 'Effect directives in string contents',
    source: `const note = '${effectDirective} *:off';\n`,
  },
  {
    accepted: false,
    name: 'Effect directives inside a suppression reason',
    source: `// ${effectDirective}-next-line floatingEffect:off -- the reason carries ${effectDirective} *:off\n`,
  },
];

test('the out-of-band directive policy accepts only narrow reasoned exceptions', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-directives-'));

  try {
    for (const directiveCase of directiveCases) {
      const sourcePath = path.join(directory, `${directiveCase.name.replaceAll(' ', '-')}.tsx`);
      await writeFile(sourcePath, directiveCase.source, 'utf8');
    }
    const result = await runScript('../../scripts/check-directives.mjs', [], directory);
    expect(result.code).toBe(1);

    for (const directiveCase of directiveCases) {
      const fileName = `${directiveCase.name.replaceAll(' ', '-')}.tsx:`;
      expect(result.stderr.includes(fileName), `${directiveCase.name}: ${result.stderr}`).toBe(!directiveCase.accepted);
    }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test('the directive scanner discovers every JavaScript-like tooling extension', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-directive-extensions-'));

  try {
    for (const extension of directiveSourceExtensions) {
      await writeFile(
        path.join(directory, `reasonless.${extension}`),
        '// eslint-disable-next-line no-console\n',
        'utf8',
      );
    }

    const result = await runScript('../../scripts/check-directives.mjs', [], directory);
    expect(result.code).toBe(1);
    for (const extension of directiveSourceExtensions) {
      expect(result.stderr).toContain(`reasonless.${extension}`);
    }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test('the directive scanner skips generated output only at the project root', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-directive-roots-'));

  try {
    for (const reports of ['reports', 'src/reports']) {
      await mkdir(path.join(directory, reports), { recursive: true });
      await writeFile(
        path.join(directory, reports, 'reasonless.ts'),
        '// eslint-disable-next-line no-console\n',
        'utf8',
      );
    }

    const result = await runScript('../../scripts/check-directives.mjs', [], directory);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      'src/reports/reasonless.ts:1: use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>\n',
    );
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

function mutant(status: string, testsCompleted?: number): object {
  return {
    id: `mutant-${status}`,
    location: { start: { column: 1, line: 1 }, end: { column: 2, line: 1 } },
    mutatorName: 'StringLiteral',
    status,
    ...(testsCompleted === undefined ? {} : { testsCompleted }),
  };
}

function mutationReport(
  statuses: readonly { readonly status: string; readonly testsCompleted?: number }[],
  options: {
    readonly bunTimeout?: number;
    readonly concurrency?: number;
    readonly excludedMutations?: readonly string[];
    readonly force?: boolean;
    readonly ignoreStatic?: boolean;
    readonly inPlace?: boolean;
    readonly incremental?: boolean;
    readonly timeoutMS?: number;
  } = {},
) {
  return {
    config: {
      bun: { timeout: options.bunTimeout ?? 60000 },
      concurrency: options.concurrency ?? 4,
      force: options.force ?? true,
      ignoreStatic: options.ignoreStatic ?? false,
      inPlace: options.inPlace ?? false,
      incremental: options.incremental ?? true,
      mutator: { excludedMutations: options.excludedMutations ?? [] },
      timeoutMS: options.timeoutMS ?? 30000,
    },
    files: {
      'src/example.ts': {
        language: 'typescript',
        mutants: statuses.map(({ status, testsCompleted }) => mutant(status, testsCompleted)),
        source: 'export const example = true;\n',
      },
    },
    schemaVersion: '1.0',
    thresholds: { high: 80, low: 60 },
  };
}

test('the Effect diagnostics gate fails on a warning-level diagnostic', async () => {
  const probes = [
    { value: "Effect.fail(new Error('boom'))", warns: true },
    { value: 'Effect.succeed(1)', warns: false },
  ];

  await Promise.all(
    probes.map(async ({ value, warns }) => {
      const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-effect-check-'));

      try {
        // A one-file project under the real configuration, checked by the real script.
        await copyFile(path.join(projectRoot, 'package.json'), path.join(directory, 'package.json'));
        await symlink(path.join(projectRoot, 'node_modules'), path.join(directory, 'node_modules'));
        await writeFile(
          path.join(directory, 'tsconfig.json'),
          JSON.stringify({ extends: path.join(projectRoot, 'tsconfig.json'), include: ['probe.ts'] }),
          'utf8',
        );
        await writeFile(
          path.join(directory, 'probe.ts'),
          `import { Effect } from 'effect';\n\nexport const probe = ${value};\n`,
          'utf8',
        );

        const child = Bun.spawn([process.execPath, 'run', 'effect:check'], {
          cwd: directory,
          stderr: 'ignore',
          stdout: 'pipe',
        });
        const [code, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);

        expect({ code, warned: stdout.includes('globalErrorInEffectFailure') }, `${value}: ${stdout}`).toEqual({
          code: warns ? 1 : 0,
          warned: warns,
        });
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    }),
  );
});

test('the mutation report gate distinguishes fresh full evidence from compatible incremental reuse', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-mutation-report-'));

  try {
    const validForMalformedFile = mutationReport([{ status: 'Killed', testsCompleted: 1 }]);
    const malformedFile = {
      ...validForMalformedFile,
      files: { ...validForMalformedFile.files, 'src/broken.ts': { mutants: [] } },
    };
    const validForMalformedMutant = mutationReport([{ status: 'Killed', testsCompleted: 1 }]);
    const malformedMutant = {
      ...validForMalformedMutant,
      files: {
        ...validForMalformedMutant.files,
        'src/example.ts': {
          ...validForMalformedMutant.files['src/example.ts'],
          mutants: [...validForMalformedMutant.files['src/example.ts'].mutants, { status: 'Killed' }],
        },
      },
    };

    const cases = [
      {
        accepted: true,
        mode: 'full',
        name: 'freshly-executed',
        output: 'freshly tested mutant(s)',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'all-timeout',
        report: mutationReport([{ status: 'Timeout', testsCompleted: 1 }]),
      },
      {
        accepted: true,
        mode: 'full',
        name: 'terminal-statuses',
        output: 'freshly tested mutant(s)',
        report: mutationReport([
          { status: 'Killed', testsCompleted: 1 },
          { status: 'Survived', testsCompleted: 1 },
          { status: 'NoCoverage' },
          { status: 'CompileError' },
          { status: 'RuntimeError' },
          { status: 'Timeout' },
          { status: 'Ignored' },
        ]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'timeout-score-inflation',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }, { status: 'Timeout' }, { status: 'Timeout' }]),
      },
      {
        accepted: true,
        mode: 'incremental',
        name: 'compatibly-reused',
        output: 'tested or compatibly reused mutant outcome(s)',
        report: mutationReport([{ status: 'Killed' }], { force: false }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'not-executed',
        report: mutationReport([{ status: 'NoCoverage', testsCompleted: 1 }]),
      },
      {
        accepted: false,
        mode: 'incremental',
        name: 'incremental-not-executed',
        report: mutationReport([{ status: 'NoCoverage' }], { force: false }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'ignored',
        report: mutationReport([{ status: 'Ignored', testsCompleted: 1 }]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'zero-tests',
        report: mutationReport([{ status: 'Survived', testsCompleted: 0 }]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'mixed-pending',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }, { status: 'Pending' }]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'mixed-unknown',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }, { status: 'FutureStatus' }]),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'wrong-full-mode',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { force: false }),
      },
      {
        accepted: false,
        mode: 'incremental',
        name: 'wrong-incremental-force',
        report: mutationReport([{ status: 'Killed' }]),
      },
      {
        accepted: false,
        mode: 'incremental',
        name: 'incremental-disabled',
        report: mutationReport([{ status: 'Killed' }], { force: false, incremental: false }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'in-place',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { inPlace: true }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'unbounded-concurrency',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { concurrency: 24 }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'reduced-concurrency',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { concurrency: 2 }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'short-core-timeout',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { timeoutMS: 5000 }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'short-bun-timeout',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { bunTimeout: 10000 }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'ignored-static-mutants',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { ignoreStatic: true }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'excluded-mutators',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }], { excludedMutations: ['StringLiteral'] }),
      },
      {
        accepted: false,
        mode: 'full',
        name: 'another-runs-report',
        report: mutationReport([{ status: 'Killed', testsCompleted: 1 }]),
      },
      { accepted: false, mode: 'full', name: 'mixed-malformed-file', report: malformedFile },
      { accepted: false, mode: 'full', name: 'mixed-malformed-mutant', report: malformedMutant },
    ] as const;

    for (const reportCase of cases) {
      const reportPath = path.join(directory, `${reportCase.name}.json`);
      const incrementalFile = reportCase.name === 'another-runs-report' ? 'elsewhere.json' : reportPath;
      const report = { ...reportCase.report, config: { ...reportCase.report.config, incrementalFile } };
      await writeFile(reportPath, JSON.stringify(report), 'utf8');
      const result = await runScript('../../scripts/check-stryker-report.mjs', [reportCase.mode, reportPath]);

      expect(result.code, `${reportCase.name}: ${result.stderr}`).toBe(reportCase.accepted ? 0 : 1);
      if (reportCase.accepted) {
        expect(result.stdout).toContain(reportCase.output);
      }
    }
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test('the install age gate has no exceptions', async () => {
  const config = await Bun.file(new URL('../../bunfig.toml', import.meta.url)).text();

  expect(config).toContain('minimumReleaseAge = 259200');
  expect(config).not.toContain('minimumReleaseAgeExcludes');
});

test('the mutation task graph runs its preflight before both mutation lanes', async () => {
  const tasks = await Bun.file(new URL('../../.config/mise/conf.d/20-ts.toml', import.meta.url)).text();
  const section = (name: string): string => taskSection(tasks, name);

  expect(section('ts:install')).toContain('depends = ["ts:lock:check"]');
  for (const check of [
    'ts:lint',
    'ts:type',
    'ts:type-tests:check',
    'ts:effect:check',
    'ts:effect:diagnostics:check',
    'ts:fmt:check',
    'ts:audit',
    'ts:knip',
  ]) {
    expect(section('ts:preflight')).toContain(`"${check}"`);
  }
  expect(section('ts:preflight')).toContain('run = "bun run test"');
  expect(section('ts:mutants')).toContain('depends = ["ts:preflight"]');
  expect(section('ts:mutants:diff')).toContain('depends = ["ts:preflight"]');
  expect(section('ts:standards:check')).toContain('depends = ["ts:mutants"]');
});

// Stands in for Stryker: records how the lane called it, writes the report the
// case prepared to the path the lane chose, and exits with the case's status.
const fakeStryker = [
  "const { existsSync, readFileSync, writeFileSync } = require('node:fs');",
  'const options = process.argv.slice(2);',
  "const target = options[options.indexOf('--incrementalFile') + 1];",
  "const force = options.includes('--force');",
  "writeFileSync('stryker-call.json', JSON.stringify({ force, seeded: existsSync(target) }));",
  "if (existsSync('next-report.json')) {",
  "  const report = JSON.parse(readFileSync('next-report.json', 'utf8'));",
  '  report.config.force = force;',
  '  report.config.incrementalFile = target;',
  '  writeFileSync(target, JSON.stringify(report));',
  '}',
  "process.exit(Number(readFileSync('next-exit', 'utf8')));",
].join('\n');

test('each mutation lane publishes only a checked report and cleans up only after a passing run', async () => {
  const tasks = await Bun.file(new URL('../../.config/mise/conf.d/20-ts.toml', import.meta.url)).text();
  const accepted = mutationReport([{ status: 'Killed', testsCompleted: 1 }]);
  const rejected = mutationReport([{ status: 'Killed', testsCompleted: 1 }], { inPlace: true });
  const cache = JSON.stringify({ ...accepted, config: { ...accepted.config, incrementalFile: 'earlier-run.json' } });
  // A report names the file Stryker wrote it to; this prefix marks one a lane run wrote.
  const ownReport = '"incrementalFile":".stryker-tmp/report.';
  const outcomes = [
    { cached: true, code: 0, name: 'pass', strykerExit: 0, wrote: accepted },
    { cached: false, code: 0, name: 'pass-without-cache', strykerExit: 0, wrote: accepted },
    { cached: true, code: 7, name: 'score-failure', strykerExit: 7, wrote: accepted },
    { cached: true, code: 1, name: 'rejected-report', strykerExit: 0, wrote: rejected },
    { cached: true, code: 1, name: 'no-report', strykerExit: 7, wrote: undefined },
  ] as const;
  const cases = (['ts:mutants', 'ts:mutants:diff'] as const).flatMap((lane) =>
    outcomes.map((outcome) => ({ ...outcome, lane })),
  );

  for (const laneCase of cases) {
    const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-mutation-lane-'));

    try {
      const strykerPath = path.join(directory, 'node_modules/@stryker-mutator/core/bin/stryker.js');
      const cachePath = path.join(directory, 'reports/stryker-incremental.json');
      await mkdir(path.dirname(strykerPath), { recursive: true });
      await mkdir(path.join(directory, 'scripts'));
      await writeFile(strykerPath, fakeStryker, 'utf8');
      for (const script of ['check-stryker-report.mjs', 'stryker-report-contract.mjs']) {
        const source = await Bun.file(new URL(`../../scripts/${script}`, import.meta.url)).text();
        await writeFile(path.join(directory, 'scripts', script), source, 'utf8');
      }
      if (laneCase.cached) {
        await mkdir(path.dirname(cachePath));
        await writeFile(cachePath, cache, 'utf8');
      }
      if (laneCase.wrote !== undefined) {
        await writeFile(path.join(directory, 'next-report.json'), JSON.stringify(laneCase.wrote), 'utf8');
      }
      await writeFile(path.join(directory, 'next-exit'), String(laneCase.strykerExit), 'utf8');

      const body = /run = """\n([\s\S]*?)"""/u.exec(taskSection(tasks, laneCase.lane))?.[1] ?? '';
      const child = Bun.spawn(['sh', '-c', body], { cwd: directory, stderr: 'pipe', stdout: 'ignore' });
      const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
      const call: unknown = JSON.parse(await Bun.file(path.join(directory, 'stryker-call.json')).text());
      const keptDirectories = (await readdir(path.join(directory, '.stryker-tmp'))).filter((entry) =>
        entry.startsWith('report.'),
      );
      const keptPath = path.join(directory, '.stryker-tmp', keptDirectories[0] ?? '', 'stryker-incremental.json');
      const kept = (await Bun.file(keptPath).exists()) ? await Bun.file(keptPath).text() : '';
      const published = (await Bun.file(cachePath).exists()) ? await Bun.file(cachePath).text() : '';

      expect(
        {
          call,
          code,
          keptOwnReport: kept.includes(ownReport),
          publishedOwnReport: published.includes(ownReport),
          keptDirectories: keptDirectories.length,
        },
        `${laneCase.lane} ${laneCase.name}: ${stderr}`,
      ).toEqual({
        call: { force: laneCase.lane === 'ts:mutants', seeded: laneCase.cached && laneCase.lane === 'ts:mutants:diff' },
        code: laneCase.code,
        keptOwnReport: laneCase.code !== 0 && laneCase.wrote !== undefined,
        publishedOwnReport: laneCase.wrote === accepted,
        keptDirectories: laneCase.code === 0 ? 0 : 1,
      });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }
});

test('static analysis and mutation use the complete application source extension policy', async () => {
  const knip = await Bun.file(new URL('../../knip.jsonc', import.meta.url)).text();
  const stryker = await Bun.file(new URL('../../stryker.config.mjs', import.meta.url)).text();
  const mutationPatterns = /mutate:\s*\[([\s\S]*?)\]/u.exec(stryker)?.[1] ?? '';

  expect(knip).toContain(`"entry": ["${compositionRootSourceGlob}"`);
  expect(knip).toContain(`"project": ["${applicationSourceGlob}"`);
  expect(knip).toContain('"tests/**/*.test.{cts,mts,ts,tsx}"]');
  expect(knip).toContain('"tests/**/*.{cts,mts,ts,tsx}"]');
  expect(mutationPatterns).toContain(`'${applicationSourceGlob}'`);
  expect(mutationPatterns).toContain(`'!${compositionRootSourceGlob}'`);
  expect(stryker).toContain("globSync('tests/**/*.test.{cts,mts,ts,tsx}', { exclude: ['tests/preflight/**'] })");
});

test('the CI cache validator accepts only structurally usable Stryker incremental state', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'standards-ts-mutation-cache-'));

  try {
    const validForMalformedFile = mutationReport([{ status: 'Killed', testsCompleted: 1 }], { force: false });
    const malformedFile = {
      ...validForMalformedFile,
      files: { ...validForMalformedFile.files, 'src/broken.ts': { mutants: [] } },
    };
    const validForMalformedMutant = mutationReport([{ status: 'Killed', testsCompleted: 1 }], { force: false });
    const malformedMutant = {
      ...validForMalformedMutant,
      files: {
        ...validForMalformedMutant.files,
        'src/example.ts': {
          ...validForMalformedMutant.files['src/example.ts'],
          mutants: [...validForMalformedMutant.files['src/example.ts'].mutants, { status: 'Killed' }],
        },
      },
    };
    const cases = [
      { accepted: true, name: 'valid', state: mutationReport([{ status: 'Killed' }], { force: false }) },
      { accepted: false, name: 'mixed-malformed-file', state: malformedFile },
      { accepted: false, name: 'mixed-malformed-mutant', state: malformedMutant },
      {
        accepted: false,
        name: 'in-place',
        state: mutationReport([{ status: 'Killed' }], { force: false, inPlace: true }),
      },
      {
        accepted: false,
        name: 'non-terminal',
        state: mutationReport([{ status: 'Pending' }], { force: false }),
      },
      {
        accepted: false,
        name: 'non-incremental',
        state: mutationReport([{ status: 'Killed' }], { force: false, incremental: false }),
      },
    ] as const;

    for (const cacheCase of cases) {
      const cachePath = path.join(directory, `${cacheCase.name}.json`);
      await writeFile(cachePath, JSON.stringify(cacheCase.state), 'utf8');
      const result = await runScript('../../scripts/check-stryker-cache.mjs', [cachePath]);
      expect(result.code, `${cacheCase.name}: ${result.stderr}`).toBe(cacheCase.accepted ? 0 : 1);
    }

    const invalidJsonPath = path.join(directory, 'invalid-json.json');
    await writeFile(invalidJsonPath, '{"files":', 'utf8');
    expect((await runScript('../../scripts/check-stryker-cache.mjs', [invalidJsonPath])).code).toBe(1);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
