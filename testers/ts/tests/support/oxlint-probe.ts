import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Schema } from 'effect';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));
const oxlint = fileURLToPath(new URL('../../node_modules/.bin/oxlint', import.meta.url));

interface LintMessage {
  readonly message: string;
  readonly ruleId: string;
  readonly severity: 'error' | 'warning';
}

const OxlintDiagnostic = Schema.Struct({
  code: Schema.String,
  filename: Schema.String,
  message: Schema.String,
  severity: Schema.Literals(['error', 'warning']),
});
type OxlintDiagnostic = typeof OxlintDiagnostic.Type;

const isReport = Schema.is(Schema.Struct({ diagnostics: Schema.Array(OxlintDiagnostic) }));

function normalizedRuleId(code: string): string {
  const match = /^(?<plugin>[^()]+)\((?<rule>[^)]+)\)$/u.exec(code);
  const plugin = match?.groups?.['plugin'];
  const rule = match?.groups?.['rule'];
  if (plugin === undefined || rule === undefined) {
    return code;
  }

  return plugin === 'eslint' ? rule : `${plugin}/${rule}`;
}

function lintMessage(diagnostic: OxlintDiagnostic): LintMessage {
  return {
    message: diagnostic.message,
    ruleId: normalizedRuleId(diagnostic.code),
    severity: diagnostic.severity,
  };
}

interface Probe {
  readonly path: string;
  readonly source: string;
}

async function lintFiles(probes: readonly Probe[]): Promise<readonly OxlintDiagnostic[]> {
  const createdDirectories: string[] = [];

  try {
    for (const probe of probes) {
      const probePath = path.join(projectRoot, probe.path);
      const created = await mkdir(path.dirname(probePath), { recursive: true });
      if (created !== undefined) {
        createdDirectories.push(created);
      }
      await writeFile(probePath, probe.source, 'utf8');
    }

    const child = Bun.spawn([oxlint, '--format', 'json', ...probes.map((probe) => probe.path)], {
      cwd: projectRoot,
      stderr: 'pipe',
      stdout: 'pipe',
    });
    const [code, stderr, stdout] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
      new Response(child.stdout).text(),
    ]);

    if (stderr.trim().length > 0) {
      throw new Error(stderr);
    }

    const report: unknown = JSON.parse(stdout);
    if (!isReport(report)) {
      throw new Error('Oxlint returned an invalid JSON report.');
    }
    if (code !== 0 && report.diagnostics.length === 0) {
      throw new Error(`Oxlint exited ${String(code)} without a diagnostic.`);
    }

    return report.diagnostics;
  } finally {
    await Promise.all(probes.map((probe) => rm(path.join(projectRoot, probe.path), { force: true })));
    await Promise.all(createdDirectories.map((directory) => rm(directory, { force: true, recursive: true })));
  }
}

type LintResult = () => Promise<LintMessage[]>;

/**
 * Probes registered on one batch lint together in a single type-aware Oxlint
 * run, which builds the TypeScript program once instead of once per probe.
 * Register every probe while defining tests; the first result read runs the
 * batch, and each result holds only its own file's diagnostics.
 */
export function lintBatch(): (source: string, requestedPath?: string) => LintResult {
  const probes: Probe[] = [];
  let diagnostics: Promise<readonly OxlintDiagnostic[]> | undefined;

  return (source, requestedPath = 'src/lint-probe.ts') => {
    if (diagnostics !== undefined) {
      throw new Error('Register every lint probe before reading a batch result.');
    }

    const extension = path.extname(requestedPath);
    const probePath = `${requestedPath.slice(0, -extension.length)}.${crypto.randomUUID()}${extension}`;
    probes.push({ path: probePath, source });

    return async () => {
      diagnostics ??= lintFiles(probes);
      return (await diagnostics).filter(({ filename }) => filename === probePath).map(lintMessage);
    };
  };
}
