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

const M = require(path.join(TOOLS, 'lib', 'commit-msg'));

test('git-policy: lectura permitida', () => {
  for (const c of ['git status', 'git diff HEAD -- src', 'git log --grep commit', 'git -C . show HEAD', 'git branch', 'git stash list',
    'git config user.name', 'gh pr view 3', 'git status && git diff | tail -5', 'npx vitest run a.test.ts | tail -40']) {
    assert.ok(G.check(c, {}).ok, c);
  }
});

test('git-policy: escritura bloqueada (incluye evasiones)', () => {
  for (const c of ['git commit -m x', 'git commit --no-gpg-sign -m "feat: x"', 'git add src/a.ts', 'git add .', 'git push', 'cd x && git commit -m x', 'git -C . commit -m x', 'bash -c "git push"',
    "sh -c 'git add .'", 'VAR=1 git push', 'echo $(git commit -m x)', 'echo `git reset --hard`', 'git -c core.pager=sh log',
    'git branch -D x', 'git stash', 'git checkout -- .', 'git restore x', 'git clean -fd', 'git apply p.diff', 'eval "git reset --hard"',
    'pwsh -Command "git push"', 'powershell -enc ZQBjAGgAbwA=', 'cmd /c git commit -m x', 'xargs git add', '$G commit -m x',
    'git ci -m x', 'git-commit -m x', 'GIT_AUTHOR_NAME=x git log', 'git config user.name Bob', 'gh pr create', 'gh api repos/x -X POST',
    'node -e "require(\'child_process\').execSync(\'git commit -m x\')"']) {
    assert.strictEqual(G.check(c, {}).ok, false, c);
  }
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

const PAY = { CLAUDE_CONFIG_DIR: path.join(ROOT, 'payload') };
const AG = Object.assign({ GDC_AGENT: '1' }, PAY);
const HU = Object.assign({ GDC_AGENT: '', CLAUDECODE: '' }, PAY); // terminal del humano
const plan = (dir, args, env) => sh(dir, process.execPath, [path.join(TOOLS, 'plan.js')].concat(args), env || AG);
const commit = (dir, args, env) => sh(dir, process.execPath, [path.join(TOOLS, 'commit.js')].concat(args), env || AG);
const last = (dir) => sh(dir, 'git', ['log', '-1', '--format=%an|%ae|%cn|%s|%b']).stdout.trim();
const LINES = (n) => Array.from({ length: n }, (_, i) => 'export const v' + i + ' = ' + i + ';').join('\n') + '\n';
const planFile = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.gdc', 'plan.json'), 'utf8'));

test('git-hooks: agentes solo por commit.js; humano libre; mensajes validados', () => {
  const dir = repo({ 'a.txt': 'a' });
  assert.strictEqual(sh(dir, process.execPath, [path.join(TOOLS, 'git-hooks.js'), 'install'], HU).status, 0);
  const git = (args, env) => sh(dir, 'git', args, env).status;
  assert.notStrictEqual(git(['commit', '-qm', 'feat: x', '--allow-empty'], AG), 0, 'agente directo');
  assert.notStrictEqual(git(['commit', '-qm', 'feat: x', '--allow-empty'], Object.assign({ GDC_COMMIT: 'inventado' }, AG)), 0, 'pase falso');
  assert.strictEqual(git(['commit', '-qm', 'lo que sea', '--allow-empty'], HU), 0, 'humano');
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'commit_lint: all\n');
  assert.notStrictEqual(git(['commit', '-qm', 'lo que sea', '--allow-empty'], HU), 0, 'commit_lint: all');
  assert.strictEqual(git(['commit', '-qm', 'chore: ok', '--allow-empty'], HU), 0);
  assert.strictEqual(plan(dir, ['add', 'feat: add b', 'files=b.js']).status, 0);
  assert.strictEqual(plan(dir, ['set', 'T-001', 'done', 'changed=b.js']).status, 2, 'done sin doing');
  plan(dir, ['set', 'T-001', 'doing']);
  fs.writeFileSync(path.join(dir, 'b.js'), 'let b;\n');
  plan(dir, ['set', 'T-001', 'done', 'changed=b.js']);
  const r = commit(dir, ['T-001']);
  assert.strictEqual(r.status, 0, 'commit.js pasa los hooks: ' + r.stderr);
});

test('commit-msg: Conventional Commits', () => {
  for (const t of ['feat: add x', 'fix(api): handle null', 'feat(ui)!: drop old layout', 'chore(deps-dev): bump vitest', 'docs: API en español']) assert.deepStrictEqual(M.lintTitle(t), [], t);
  for (const t of ['add x', 'Feat: x', 'feat:x', 'feat: Add x', 'feat: x.', 'foo: x', 'feat(API): x', 'feat: ' + 'x'.repeat(80), '']) assert.ok(M.lintTitle(t).length, t);
  assert.ok(M.lintMessage('feat!: x\n\ncuerpo').length, '! sin BREAKING CHANGE');
  assert.deepStrictEqual(M.lintMessage(M.build({ title: 'feat!: x', why: 'se va v1', refs: 'P-1/T-001' })), []);
  assert.deepStrictEqual(M.lintMessage("Merge branch 'x'"), []);
});

test('commit: chico → agente; el task se borra del plan; no arrastra otros cambios', () => {
  const dir = repo({ 'src/a.ts': 'let a;\n', 'otro.ts': 'let o;\n' });
  plan(dir, ['add', 'feat(core): add b', 'files=src/b.ts']);
  plan(dir, ['add', 'fix: later', 'files=src/a.ts', 'phase=2']);
  plan(dir, ['set', 'T-001', 'doing']);
  fs.writeFileSync(path.join(dir, 'src/b.ts'), LINES(5));
  fs.writeFileSync(path.join(dir, 'otro.ts'), 'del humano\n');
  sh(dir, 'git', ['add', 'otro.ts']);
  assert.strictEqual(commit(dir, ['T-001']).status, 2, 'no está done');
  plan(dir, ['set', 'T-001', 'done', 'changed=src/b.ts:1-5']);
  const r = commit(dir, ['T-001', '--why', 'hacía falta']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /FASE 1\/2 CERRADA/);
  assert.match(last(dir), /^Claude \(gated-dev-crew\)\|noreply@anthropic\.com\|Claude \(gated-dev-crew\)\|feat\(core\): add b\|hacía falta\n\nRefs: P-\d+-1\/T-001$/);
  assert.deepStrictEqual(sh(dir, 'git', ['show', '--name-only', '--format=']).stdout.trim(), 'src/b.ts');
  assert.strictEqual(sh(dir, 'git', ['diff', '--cached', '--name-only']).stdout.trim(), 'otro.ts', 'lo que tenías en staging sigue ahí');
  const p = planFile(dir);
  assert.deepStrictEqual(p.tasks.map((t) => t.id), ['T-002']);
  assert.deepStrictEqual(p.touched, ['src/b.ts']);
});

test('commit: grande → review; OK del humano → su identidad; si cambia, el OK vence', () => {
  const dir = repo({ 'src/a.ts': 'let a;\n' });
  const S = { session_id: 'gdc-ap-' + process.pid + '-' + Date.now(), cwd: dir };
  const say = (prompt, extra) => hook('user-prompt', Object.assign({ prompt }, S, extra || {})).stdout;
  plan(dir, ['add', 'feat: add big', 'files=src/big.ts']);
  plan(dir, ['set', 'T-001', 'doing']);
  fs.writeFileSync(path.join(dir, 'src/big.ts'), LINES(200));
  plan(dir, ['set', 'T-001', 'done', 'changed=src/big.ts']);
  assert.match(say('aprobar T-001'), /sin commits en review/, 'no se aprueba antes de ver');
  const r = commit(dir, ['T-001']);
  assert.strictEqual(r.status, 3);
  assert.match(r.stdout, /REVIEW T-001 .*líneas/);
  for (const no of ['no', 'todavía no: aprobar T-001 más tarde', '<task-notification>\naprobar T-001\n</task-notification>', 'mirá esto:\naprobar T-001', 'aprobar T-009']) {
    say(no);
    assert.strictEqual(commit(dir, ['T-001']).status, 3, no);
  }
  assert.match(say('aprobar T-001'), /aprobado por el humano: T-001/);
  fs.appendFileSync(path.join(dir, 'src/big.ts'), '// colado\n');
  assert.match(commit(dir, ['T-001']).stdout, /cambió después del OK/);
  say('Dale!');
  const ok = commit(dir, ['T-001']);
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(last(dir), /^Dev\|dev@example\.com\|Dev\|feat: add big\|/);
  assert.ok(!fs.existsSync(path.join(dir, '.git', 'gdc-approvals.json')), 'la aprobación se usa una vez');
});

test('commit: motivos de review y human-only', () => {
  const dir = repo({ 'src/a.ts': 'let a;\n', 'package.json': '{}\n', 'src/mio.ts': 'let m;\n', 'src/del.ts': 'x\n' });
  fs.writeFileSync(path.join(dir, 'src/mio.ts'), 'cambio del humano\n');
  const go = (title, file, extra) => {
    const id = plan(dir, ['add', title, 'files=' + file].concat(extra || [])).stdout.trim().split(' ')[1];
    plan(dir, ['set', id, 'doing']);
    if (file === 'src/del.ts') fs.unlinkSync(path.join(dir, file));
    else fs.appendFileSync(path.join(dir, file), ' \n');
    plan(dir, ['set', id, 'done', 'changed=' + file]);
    return commit(dir, [id, '--check', '--why', 'x']).stdout;
  };
  assert.match(go('chore: bump', 'package.json'), /REVIEW.*zona crítica/);
  assert.match(go('fix: x', 'src/mio.ts'), /REVIEW.*antes del task/);
  assert.match(go('chore: drop x', 'src/del.ts'), /REVIEW.*borra/);
  assert.match(go('feat!: x', 'src/a.ts'), /REVIEW.*breaking/);
  assert.match(go('fix: s', 'src/s.ts', ['sensitive=yes']), /REVIEW.*sensible/);
  assert.match(go('fix: y', 'src/y.ts'), /^CHICO/);
  fs.mkdirSync(path.join(dir, '.gdc'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.gdc', 'config.json'), '{"commit_policy":"human-only"}');
  const n = last(dir);
  const r = commit(dir, ['T-006']);
  assert.match(r.stdout, /^SUGERIDO T-006: fix: y/);
  assert.strictEqual(last(dir), n, 'no commitea');
  assert.strictEqual(commit(dir, ['T-002'], HU).status, 0, 'desde tu terminal commitea directo');
  assert.match(last(dir), /^Dev\|/);
});

test('plan: ciclo completo sin residuo', () => {
  const dir = repo({ 'src/a.ts': 'let a;\n' });
  fs.mkdirSync(path.join(dir, '.gdc'));
  const write = (o) => fs.writeFileSync(path.join(dir, '.gdc', 'plan.json'), JSON.stringify(o));
  write({ title: 'x', tasks: [{ id: 'T-001', title: 'Hace cosas' }] });
  assert.strictEqual(plan(dir, ['check']).status, 2, 'título fuera del estándar');
  write({ title: 'x', tasks: [{ id: 'T-001', title: 'feat: b', files: ['src/b.ts'], accept: ['a, b → c'] }] });
  assert.strictEqual(plan(dir, ['check']).status, 0);
  assert.strictEqual(sh(dir, 'git', ['status', '--porcelain']).stdout, '', 'el plan no ensucia git status');
  assert.match(plan(dir, ['next']).stdout, /"id":"T-001"/);
  assert.strictEqual(plan(dir, ['close']).status, 2, 'quedan tasks');
  plan(dir, ['set', 'T-001', 'doing']);
  fs.writeFileSync(path.join(dir, 'src/b.ts'), 'let b;\n');
  plan(dir, ['set', 'T-001', 'done', 'changed=src/b.ts', 'api=no']);
  commit(dir, ['T-001']);
  assert.match(plan(dir, ['next']).stdout, /CIERRE base=[0-9a-f]{40} touched=\["src\/b\.ts"\]/);
  plan(dir, ['human', 'rotar clave']);
  assert.match(plan(dir, ['close']).stdout, /rotar clave/);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, '.gdc')), ['last.json']);
  assert.match(plan(dir, ['add', 'fix: y']).stdout, /T-001/);
  assert.match(planFile(dir).id, /-2$/);
});

test('plan: migra el plan.md viejo', () => {
  const dir = repo({ 'a': 'a' });
  fs.mkdirSync(path.join(dir, '.gdc'));
  fs.writeFileSync(path.join(dir, '.gdc', 'plan.md'), '# Plan P-20261212-1: Login\nestado: en-curso\n| id | fase | estado | goal | files | changed | change | surface | api | sens | notas |\n|---|---|---|---|---|---|---|---|---|---|---|\n| T-001 | 1 | done | X | a | a:1-2 | fix | none | no | no | |\n| T-002 | 2 | pending | Agregar login | b | | new-fn | api | | sí | |\n');
  assert.strictEqual(plan(dir, ['migrate']).status, 0);
  const p = planFile(dir);
  assert.deepStrictEqual([p.closed, p.tasks[0].title, p.tasks[0].sensitive, p.phase], [['T-001'], 'feat: agregar login', true, 2]);
  assert.strictEqual(plan(dir, ['clean']).status, 2, 'clean no lo corre un agente');
  assert.strictEqual(plan(dir, ['clean'], HU).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.gdc', 'plan.md')));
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
  const tl = { agent_type: 'tech-leader' };
  for (const f of ['plan.js', 'commit.js']) assert.strictEqual(bash('node "' + path.join(TOOLS, f) + '" T-001', tl).status, 0, f);
  for (let i = 0; i < 5; i++) assert.strictEqual(bash('node "' + path.join(TOOLS, 'plan.js') + '" next', tl).status, 0, 'next repetido');
  assert.strictEqual(bash('node ./tools/plan.js next', tl).status, 2, 'otro plan.js');
  assert.strictEqual(bash('node ' + path.join(TOOLS, 'commit.js') + ' T-001', { agent_id: 'd1', agent_type: 'dev-coder' }).status, 2, 'subagente no commitea');
  for (const c of ['GDC_AGENT= node x', 'env -u GDC_AGENT git log', 'unset GDC_AGENT', 'env -i node commit.js T-001', 'echo {} > .git/gdc-approvals.json']) assert.strictEqual(bash(c).status, 2, c);
  assert.strictEqual(bash('grep -rn GDC_AGENT src').status, 0);
  const wtl = (f) => hook('write-guard', Object.assign({ tool_name: 'Write', tool_input: { file_path: f, content: '{}' } }, S, tl)).status;
  assert.strictEqual(wtl('.gdc/plan.json'), 0);
  assert.strictEqual(wtl('.gdc/config.json'), 2, 'el tech-leader no toca su propia política');
  assert.strictEqual(w('dev-coder', 'd1', '.gdc/config.json', '{}').status, 2);
});

test('guard: autorizaciones temporales de modo y zona', () => {
  const dir = repo({ 'src/u.ts': 'export const u = 1;\n', 'tests/u.test.ts': "it('u',()=>{});\n" });
  fs.mkdirSync(path.join(dir, '.gdc'));
  const S = { session_id: 'gdc-gr-' + process.pid + '-' + Date.now(), cwd: dir };
  const say = (prompt) => hook('user-prompt', Object.assign({ prompt }, S)).stdout;
  const spawn = (type, prompt, extra, s) => hook('spawn-pre', Object.assign({ tool_name: 'Agent', tool_input: Object.assign({ subagent_type: type, prompt }, extra) }, S, s));
  const brief = 'task_id: T-003\nmode: write+run\nchanged: [tests/u.test.ts]';
  const w = (type, id, f, content) => hook('write-guard', Object.assign({ agent_id: id, agent_type: type, tool_name: 'Write', tool_input: { file_path: f, content } }, S)).status;

  assert.match(spawn('unit-tester', brief).stderr, /autorizo unit-tester write\+run T-003/);
  assert.match(say('autorizo a unit-tester a modificar T-004'), /unit-tester write\+run solo T-004/);
  assert.strictEqual(spawn('unit-tester', brief).status, 2, 'autorización de otro task');
  assert.match(say('Autorizo unit-tester write+run T-003'), /solo en esta sesión/);
  assert.strictEqual(spawn('unit-tester', brief).status, 0);
  const st = hook('spawn-start', Object.assign({ agent_id: 'u1', agent_type: 'unit-tester' }, S)).stdout;
  assert.match(JSON.parse(st).hookSpecificOutput.additionalContext, /autorizado por el humano/);
  assert.strictEqual(w('unit-tester', 'u1', 'tests/u.test.ts', "it('u2',()=>{});"), 0);
  assert.strictEqual(w('unit-tester', 'u1', 'src/u.ts', 'x'), 2, 'la zona no cambia');
  assert.strictEqual(spawn('unit-tester', brief, {}, { session_id: S.session_id + 'b' }).status, 2, 'otra sesión no hereda');

  assert.strictEqual(w('debugger', 'g1', 'tests/u.test.ts', 'x'), 2);
  say('autorizo debugger tests');
  assert.strictEqual(w('debugger', 'g1', 'tests/u.test.ts', 'x'), 0);
  hook('plan-hint', Object.assign({ source: 'compact' }, S));
  assert.strictEqual(w('debugger', 'g1', 'tests/u.test.ts', 'x'), 0, 'compactar no las borra');
  hook('plan-hint', Object.assign({ source: 'resume' }, S));
  assert.strictEqual(w('debugger', 'g1', 'tests/u.test.ts', 'x'), 2, 'reanudar sí');
  assert.match(say('autorizo debugger lo que quiera'), /no entendí/);
  assert.strictEqual(say('hola, seguí con el task'), '');
  const ajeno = repo({ a: 'a' });
  for (const t of ['aprobado', 'authorize the user', 'ok']) assert.strictEqual(hook('user-prompt', { prompt: t, session_id: S.session_id + 'x', cwd: ajeno }).stdout, '', 'proyecto ajeno: ' + t);
});

test('guard: potencia mínima por level y techo', () => {
  const dir = repo({ 'src/a.ts': 'x\n' });
  const mk = () => ({ session_id: 'gdc-pw-' + process.pid + '-' + Math.random(), cwd: dir });
  const go = (S, level, extra, type) => hook('spawn-pre', Object.assign({ tool_name: 'Agent', tool_input: Object.assign({ subagent_type: type || 'dev-coder', prompt: 'task_id: T-001' + (level ? '\nlevel: ' + level : '') }, extra) }, S));
  assert.strictEqual(go(mk(), '', {}).status, 0);
  assert.match(go(mk(), 'hard', {}).stderr, /model: opus y effort: high/);
  assert.strictEqual(go(mk(), 'hard', { model: 'opus', effort: 'high' }).status, 0);
  assert.match(go(mk(), '', { model: 'fable', effort: 'max' }).stderr, /autorizo dev-coder fable max T-001/);
  const S = mk();
  hook('user-prompt', Object.assign({ prompt: 'autorizo dev-coder fable' }, S));
  assert.strictEqual(go(S, '', { model: 'fable', effort: 'max' }).status, 2, 'falta autorizar el effort');
  hook('user-prompt', Object.assign({ prompt: 'autorizo dev-coder fable max' }, S));
  assert.strictEqual(go(S, 'max', { model: 'fable', effort: 'max' }).status, 0);
  const st = hook('spawn-start', Object.assign({ agent_id: 'd', agent_type: 'dev-coder' }, S)).stdout;
  assert.match(st, /potencia de esta corrida: fable\/max/);
});

test('install: instala, actualiza, verifica y desinstala', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc home '));
  const cfg = path.join(home, '.claude');
  fs.mkdirSync(cfg);
  const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '', SUDO_USER: '' };
  const run = (...a) => sh(ROOT, process.execPath, [path.join(ROOT, 'install.js')].concat(a), env);
  const settings = path.join(cfg, 'settings.json');
  const original = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mio' }] }] } };
  const posix = process.platform !== 'win32';
  const target = posix ? path.join(home, 'dotfiles.json') : settings;
  fs.writeFileSync(target, JSON.stringify(original), { mode: 0o600 });
  if (posix) fs.symlinkSync(target, settings);
  let r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  if (posix) {
    assert.ok(fs.lstatSync(settings).isSymbolicLink(), 'no rompe el enlace de dotfiles');
    assert.strictEqual(fs.statSync(target).mode & 0o777, 0o600, 'conserva permisos');
    assert.ok(fs.statSync(path.join(cfg, 'hooks', 'run.sh')).mode & 0o100);
  }
  const once = fs.readFileSync(settings, 'utf8');
  for (const f of fs.readdirSync(path.join(cfg, 'agents'))) {
    const txt = fs.readFileSync(path.join(cfg, 'agents', f), 'utf8');
    assert.ok(!txt.includes('{{'), f + ': placeholder sin resolver');
    assert.match(txt, /^model: claude-(sonnet|haiku)-5-\d$/m, f);
  }
  r = run();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(settings, 'utf8'), once, 'reinstalar no duplica');
  r = run('--check');
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /los hooks corren y bloquean/);
  r = run('--uninstall');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), original);
  assert.ok(!fs.existsSync(path.join(cfg, 'hooks')));
});
