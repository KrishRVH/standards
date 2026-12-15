import { expect, test } from 'bun:test';

import { lintBatch } from '../support/oxlint-probe.js';

const probe = lintBatch();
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
