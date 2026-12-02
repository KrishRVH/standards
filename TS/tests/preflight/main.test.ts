/**
 * Runs the composition root as a process: argument parsing, layer wiring,
 * encoding, and output.
 */
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('../../src/main.ts', import.meta.url));

async function runMain(
  ...targets: readonly string[]
): Promise<{ readonly code: number; readonly stderr: string; readonly stdout: string }> {
  const child = Bun.spawn([process.execPath, main, ...targets], { stderr: 'pipe', stdout: 'pipe' });
  const [code, stderr, stdout] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
    new Response(child.stdout).text(),
  ]);

  return { code, stderr, stdout };
}

test('prints one encoded outcome for each target argument', async () => {
  // The default policy allows another origin, so no request leaves the process.
  const result = await runMain('feed=https://outside.invalid/health');

  expect(result).toEqual({ code: 0, stderr: '', stdout: '[{"_tag":"EndpointNotAllowed","id":"feed"}]\n' });
});

test('reports only the public failure when a target argument names no endpoint', async () => {
  const result = await runMain('https://outside.invalid/health');

  expect(result.code).toBe(1);
  expect(result.stderr).toBe('');
  expect(result.stdout).toContain('The endpoint request is invalid.');
  expect(result.stdout).not.toContain('outside.invalid');
});
