import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

// scripts/check-profile-governance.mjs enforces the workflow contract every
// profile shares; this test covers the step the TypeScript gate adds.
test('the template quality workflow installs locked dependencies explicitly', async () => {
  const workflow = await readFile(new URL('../.github/workflows/quality.yml', import.meta.url), 'utf8');

  expect(workflow).toContain('run: mise run ts:install');
});
