import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchAny, withFiles } from '../src/util.mjs';
import { violations } from '../src/scope.mjs';
import { parseClaudeMd } from '../src/config.mjs';

const TESTS = ['**/*.test.*', '**/tests/**', '**/__tests__/**'];

test('globs', () => {
  assert.ok(matchAny('src/a.test.js', TESTS));
  assert.ok(matchAny('a.test.js', TESTS));
  assert.ok(matchAny('pkg/tests/x.py', TESTS));
  assert.ok(!matchAny('src/a.js', TESTS));
  assert.ok(matchAny('README.md', ['README*']));
  assert.ok(matchAny('docs/x/y.md', ['docs/**']));
});

test('violations', () => {
  assert.deepStrictEqual(violations(['src/a.js', 'src/b.js'], { files: ['src/a.js'] }), ['src/b.js']);
  assert.deepStrictEqual(violations(['src/a.test.js'], { files: ['src/a.test.js'], denyGlobs: TESTS }), ['src/a.test.js']);
  assert.deepStrictEqual(violations(['tests/x.py'], { globs: TESTS }), []);
  assert.deepStrictEqual(violations(['x'], { files: [] }), ['x']);
});

test('withFiles', () => {
  assert.strictEqual(withFiles('npx vitest run {files}', []), null);
  assert.strictEqual(withFiles('make', []), 'make');
  assert.match(withFiles('a {files}', ['x y.js']), /a ['"]x y\.js['"]/);
});

test('parseClaudeMd', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-'));
  fs.writeFileSync(path.join(d, 'CLAUDE.md'), '<!-- test_cmd: nope -->\n## Comandos\nbuild_cmd: dotnet build -nologo\n- `test_cmd`: dotnet test\nsca_cmd: none\nfoo_cmd: x\n');
  assert.deepStrictEqual(parseClaudeMd(d), { build: 'dotnet build -nologo', test: 'dotnet test', sca: 'none' });
});
