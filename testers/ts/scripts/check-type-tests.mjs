import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execPath } from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url));
const project = fileURLToPath(new URL('../type-tests/tsconfig.json', import.meta.url));

const result = spawnSync(execPath, [compiler, '-p', project, '--pretty', 'false'], { cwd: root, encoding: 'utf8' });

const output = `${result.stdout}${result.stderr}`;

assert.notEqual(result.status, 0, 'The negative type fixtures unexpectedly compiled.');

const diagnostics = Array.from(
  output.matchAll(/^(type-tests\/[^\n(]+)\((\d+),(\d+)\): error TS(\d+):/gm),
  ([, file, line, column, code]) => ({
    code: Number(code),
    column: Number(column),
    file,
    line: Number(line),
  }),
);

assert.deepEqual(diagnostics, [
  { code: 1294, column: 13, file: 'type-tests/emit-syntax.ts', line: 5 },
  { code: 1294, column: 18, file: 'type-tests/emit-syntax.ts', line: 9 },
  { code: 1294, column: 15, file: 'type-tests/emit-syntax.ts', line: 14 },
  {
    code: 1360,
    column: 15,
    file: 'type-tests/nonexhaustive-variant.ts',
    line: 14,
  },
  {
    code: 2379,
    column: 25,
    file: 'type-tests/protected-route-unprojected.ts',
    line: 17,
  },
  {
    code: 2345,
    column: 108,
    file: 'type-tests/unchecked-endpoint-target.ts',
    line: 8,
  },
]);
assert.match(output, /Type 'RateLimited' is not assignable to type 'never'\./);
assert.match(output, /Property 'origin' is missing in type/);
