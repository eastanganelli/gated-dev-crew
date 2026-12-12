'use strict';
// node --test test/   (Node 18+). Prueba las tools de payload/tools y los controles de guard.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TOOLS = path.join(ROOT, 'payload', 'tools');
const GUARD = path.join(ROOT, 'payload', 'hooks', 'guard.js');
const G = require(path.join(TOOLS, 'lib', 'git-policy'));
const C = require(path.join(TOOLS, 'lib', 'changes'));
const P = require(path.join(TOOLS, 'lib', 'project'));

function sh(cwd, cmd, args, env) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', env: Object.assign({}, process.env, env || {}) });
}

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-test-'));
  sh(dir, 'git', ['init', '-q']);
  sh(dir, 'git', ['config', 'user.name', 'Dev']);
  sh(dir, 'git', ['config', 'user.email', 'dev@example.com']);
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  sh(dir, 'git', ['add', '-A']);
  sh(dir, 'git', ['commit', '-qm', 'init']);
  return dir;
}

const HUMAN = { policy: 'human-only', isOrchestrator: true };
const AGENT = { policy: 'agent-as-dev', isOrchestrator: true, taskDone: (id) => id === 'T-001', planFiles: (p) => p === 'src/a.ts' };

test('git-policy: lectura permitida', () => {
  for (const c of ['git status', 'git diff HEAD -- src', 'git log --grep commit', 'git -C . show HEAD', 'git branch', 'git stash list',
    'git config user.name', 'gh pr view 3', 'git status && git diff | tail -5', 'npx vitest run a.test.ts | tail -40']) {
    assert.ok(G.check(c, HUMAN).ok, c);
  }
});

test('git-policy: escritura bloqueada con human-only (incluye evasiones)', () => {
  for (const c of ['git commit -m x', 'git add .', 'git push', 'cd x && git commit -m x', 'git -C . commit -m x', 'bash -c "git push"',
    "sh -c 'git add .'", 'VAR=1 git push', 'echo $(git commit -m x)', 'echo `git reset --hard`', 'git -c core.pager=sh log',
    'git branch -D x', 'git stash', 'git checkout -- .', 'git restore x', 'git clean -fd', 'git apply p.diff', 'eval "git reset --hard"',
    'pwsh -Command "git push"', 'powershell -enc ZQBjAGgAbwA=', 'cmd /c git commit -m x', 'xargs git add', '$G commit -m x',
    'git ci -m x', 'git-commit -m x', 'GIT_AUTHOR_NAME=x git log', 'git config user.name Bob', 'gh pr create', 'gh api repos/x -X POST',
    'node -e "require(\'child_process\').execSync(\'git commit -m x\')"']) {
    assert.strictEqual(G.check(c, HUMAN).ok, false, c);
  }
});

test('git-policy: agent-as-dev solo orquestador, rutas del plan, task done', () => {
  assert.ok(G.check('git add src/a.ts', AGENT).ok);
  assert.ok(G.check('git commit --no-gpg-sign -m "feat: x [T-001]"', AGENT).ok);
  for (const c of ['git add .', 'git add -A', 'git add src/b.ts', 'git add src/*.ts', 'git commit -m "feat: x [T-001]"',
    'git commit --no-gpg-sign -am "x [T-001]"', 'git commit --no-gpg-sign -m "x [T-002]"', 'git commit --no-gpg-sign -m "sin task"',
    'git commit --no-gpg-sign --amend -m "T-001"', 'git commit --no-gpg-sign --no-verify -m "T-001"',
    'git commit --no-gpg-sign --author="X <x@x>" -m "T-001"', 'git push']) {
    assert.strictEqual(G.check(c, AGENT).ok, false, c);
  }
  assert.strictEqual(G.check('git commit --no-gpg-sign -m "x [T-001]"', Object.assign({}, AGENT, { isOrchestrator: false })).ok, false);
});

test('changes: símbolos nuevos, modificados y solo formato', () => {
  const dir = repo({
    'src/a.ts': 'export function add(a: number, b: number) {\n  return a + b;\n}\n',
    'src/u.py': 'def foo(x):\n    return x + 1\n',
  });
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function add(a: number, b: number) {\n  if (a < 0) throw new Error("neg");\n  return a + b;\n}\n\nexport const sub = (a: number, b: number) => a - b;\n');
  fs.writeFileSync(path.join(dir, 'src/u.py'), 'def foo(x):\n    return  x + 1\n');
  const cfg = P.loadConfig(dir);
  const a = C.analyze(dir, { cfg });
  assert.deepStrictEqual(a.newSymbols, ['sub']);
  assert.deepStrictEqual(a.changedSymbols, ['add']);
  assert.strictEqual(C.unitBudget(a, cfg), 6);
  const f = C.analyze(dir, { cfg, changed: [{ file: 'src/u.py', ranges: [] }] });
  assert.strictEqual(f.kind, 'format');
  assert.strictEqual(C.unitBudget(f, cfg), 0);
});

test('changes: conteo de casos de test por lenguaje', () => {
  assert.strictEqual(C.countTests('a.test.ts', "it('a',()=>{});test.each([1])('b',()=>{});describe('d',()=>{it('c',()=>{})});test.describe('x',()=>{})"), 3);
  assert.strictEqual(C.countTests('test_a.py', 'def test_a():\n  pass\nasync def test_b():\n  pass\ndef helper():\n  pass'), 2);
  assert.strictEqual(C.countTests('A.Tests.cs', '[Fact]\npublic void A(){}\n[Theory]\n[InlineData(1)]\npublic void B(int x){}'), 2);
  assert.strictEqual(C.countTests('t.cpp', 'TEST(A, b) {}\nTEST_F(F, c) {}'), 2);
  assert.strictEqual(C.countTests('w_test.dart', "testWidgets('x', (t) async {});\ntest('y', () {});"), 2);
});

test('project: clasificación de archivos', () => {
  const cfg = P.loadConfig(os.tmpdir());
  assert.strictEqual(P.classify('e2e/login.spec.ts', cfg), 'e2e-test');
  assert.strictEqual(P.classify('src/a.test.ts', cfg), 'unit-test');
  assert.strictEqual(P.classify('tests/test_a.py', cfg), 'unit-test');
  assert.strictEqual(P.classify('src/components/Button.tsx', cfg), 'ui');
  assert.strictEqual(P.classify('src/api/users.ts', cfg), 'code');
  assert.strictEqual(P.classify('README.md', cfg), 'doc');
  assert.strictEqual(P.classify('package.json', cfg), 'config');
});

test('git-hooks: rechaza commits de agentes y spoof de identidad; humano libre', () => {
  const dir = repo({ 'a.txt': 'a' });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-home-'));
  fs.mkdirSync(path.join(home, 'tools'), { recursive: true });
  // CLAUDE_CONFIG_DIR apunta al payload para no depender de una instalación
  const env = { CLAUDE_CONFIG_DIR: path.join(ROOT, 'payload') };
  assert.strictEqual(sh(dir, process.execPath, [path.join(TOOLS, 'git-hooks.js'), 'install'], env).status, 0);
  assert.notStrictEqual(sh(dir, 'git', ['commit', '-qm', 'x', '--allow-empty'], Object.assign({ GDC_AGENT: '1' }, env)).status, 0);
  assert.strictEqual(sh(dir, 'git', ['commit', '-qm', 'human', '--allow-empty'], env).status, 0);
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'commit_policy: agent-as-dev\n');
  assert.strictEqual(sh(dir, 'git', ['commit', '-qm', 'ok', '--allow-empty'], Object.assign({ GDC_AGENT: '1' }, env)).status, 0);
  assert.notStrictEqual(sh(dir, 'git', ['-c', 'user.name=Bot', 'commit', '-qm', 'x', '--allow-empty'], Object.assign({ GDC_AGENT: '1' }, env)).status, 0);
  assert.notStrictEqual(sh(dir, 'git', ['commit', '-qm', 'x', '--allow-empty'], Object.assign({ GDC_AGENT: '1', GIT_AUTHOR_EMAIL: 'b@b' }, env)).status, 0);
});

function hook(mode, payload) {
  return spawnSync(process.execPath, [GUARD, mode], { input: JSON.stringify(payload), encoding: 'utf8' });
}

test('guard: gates de flujo, zonas y tope de tests', () => {
  const dir = repo({ 'src/a.ts': 'export function add(a: number, b: number) {\n  return a + b;\n}\n', 'src/u.py': 'def foo(x):\n    return x + 1\n' });
  fs.mkdirSync(path.join(dir, '.gdc'));
  fs.writeFileSync(path.join(dir, 'src/a.ts'), 'export function add(a: number, b: number) {\n  return a + b + 0;\n}\n');
  fs.writeFileSync(path.join(dir, 'src/u.py'), 'def foo(x):\n    return  x + 1\n');
  const S = { session_id: 'gdc-test-' + process.pid + '-' + Date.now(), cwd: dir };
  const spawn = (type, prompt) => hook('spawn-pre', Object.assign({ tool_name: 'Agent', tool_input: { subagent_type: type, prompt } }, S));

  assert.strictEqual(spawn('unit-tester', 'task_id: T-001\nmode: write+run\nchanged: [src/u.py]').status, 2, 'solo formato → bloquea');
  assert.strictEqual(spawn('qa', 'task_id: T-001\nmode: run\nsurface: none').status, 2, 'qa sin surface → bloquea');
  assert.strictEqual(spawn('unit-tester', 'task_id: T-001\nmode: write+run\nchanged: [src/a.ts:1-3]').status, 0);
  assert.strictEqual(hook('spawn-start', Object.assign({ agent_id: 'u1', agent_type: 'unit-tester' }, S)).status, 0);

  const w = (type, id, file, content, tool) => hook('write-guard', Object.assign({ agent_id: id, agent_type: type, tool_name: tool || 'Write', tool_input: { file_path: file, content } }, S));
  assert.strictEqual(w('unit-tester', 'u1', 'src/x.ts', 'x').status, 2, 'unit-tester en código → bloquea');
  assert.strictEqual(w('unit-tester', 'u1', 'tests/a.test.ts', "it('a',()=>{});it('b',()=>{});").status, 0);
  assert.strictEqual(w('unit-tester', 'u1', 'tests/b.test.ts', "it('c',()=>{});it('d',()=>{});").status, 2, 'budget 3 (1 símbolo) → bloquea');
  assert.strictEqual(w('dev-coder', 'd1', 'tests/a.test.ts', 'x').status, 2, 'dev-coder en tests → bloquea');
  assert.strictEqual(w('dev-coder', 'd1', 'src/a.ts', 'x').status, 0);

  const bash = (cmd, extra) => hook('loop', Object.assign({ tool_name: 'Bash', tool_input: { command: cmd } }, S, extra || {}));
  assert.strictEqual(bash('git commit -m x').status, 2, 'commit en proyecto gdc → bloquea');
  assert.strictEqual(bash('git status').status, 0);
  assert.strictEqual(bash('git add tests', { agent_id: 'u1', agent_type: 'unit-tester' }).status, 2);
  assert.strictEqual(bash('npm test', { agent_type: 'tech-leader' }).status, 2, 'tech-leader solo git');
});
