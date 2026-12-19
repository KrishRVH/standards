import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Schema } from 'effect';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

interface LintMessage {
  readonly message: string;
  readonly ruleId: string;
  readonly severity: 'error' | 'warning';
}

const LintFileResult = Schema.Struct({
  filePath: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      message: Schema.String,
      ruleId: Schema.NullOr(Schema.String),
      severity: Schema.Literals([1, 2]),
    }),
  ),
});
type LintFileResult = typeof LintFileResult.Type;

const isReport = Schema.is(Schema.Array(LintFileResult));

interface Probe {
  readonly path: string;
  readonly source: string;
}

async function lintFiles(probes: readonly Probe[]): Promise<readonly LintFileResult[]> {
  const createdDirectories: string[] = [];
  const reportDirectory = await mkdtemp(path.join(tmpdir(), 'standards-ts-lint-'));
  const reportPath = path.join(reportDirectory, 'report.json');

  try {
    for (const probe of probes) {
      const probePath = path.join(projectRoot, probe.path);
      const created = await mkdir(path.dirname(probePath), { recursive: true });
      if (created !== undefined) {
        createdDirectories.push(created);
      }
      await writeFile(probePath, probe.source, 'utf8');
    }

    const child = Bun.spawn(
      [
        process.execPath,
        'lint',
        '--no-script',
        '--format',
        'json',
        '--output-file',
        reportPath,
        ...probes.map((probe) => probe.path),
      ],
      { cwd: projectRoot, stderr: 'pipe', stdout: 'ignore' },
    );
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);

    // With --output-file, bun lint prints only its run summary.
    const unexpected = stderr.split('\n').filter((line) => line.trim() !== '' && !/^Linted \d+ files? \[/u.test(line));
    if (unexpected.length > 0) {
      throw new Error(stderr);
    }

    const report: unknown = JSON.parse(await readFile(reportPath, 'utf8'));
    if (!isReport(report)) {
      throw new Error('bun lint returned an invalid JSON report.');
    }
    if (code !== 0 && report.every(({ messages }) => messages.length === 0)) {
      throw new Error(`bun lint exited ${String(code)} without a problem.`);
    }

    return report;
  } finally {
    await Promise.all(probes.map((probe) => rm(path.join(projectRoot, probe.path), { force: true })));
    await Promise.all(
      [...createdDirectories, reportDirectory].map((directory) => rm(directory, { force: true, recursive: true })),
    );
  }
}

type LintResult = () => Promise<LintMessage[]>;

/**
 * Probes registered on one batch lint together in a single type-aware bun lint
 * run, which builds the TypeScript program once instead of once per probe.
 * Register every probe while defining tests; the first result read runs the
 * batch, and each result holds only its own file's problems.
 */
export function lintBatch(): (source: string, requestedPath?: string) => LintResult {
  const probes: Probe[] = [];
  let results: Promise<readonly LintFileResult[]> | undefined;

  return (source, requestedPath = 'src/lint-probe.ts') => {
    if (results !== undefined) {
      throw new Error('Register every lint probe before reading a batch result.');
    }

    const extension = path.extname(requestedPath);
    const probePath = `${requestedPath.slice(0, -extension.length)}.${crypto.randomUUID()}${extension}`;
    probes.push({ path: probePath, source });

    return async () => {
      results ??= lintFiles(probes);
      return (await results)
        .filter(({ filePath }) => path.relative(projectRoot, filePath) === probePath)
        .flatMap(({ messages }) =>
          messages.map(({ message, ruleId, severity }) => ({
            message,
            ruleId: ruleId ?? '',
            severity: severity === 2 ? 'error' : 'warning',
          })),
        );
    };
  };
}
