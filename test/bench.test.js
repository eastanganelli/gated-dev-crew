'use strict';
// El benchmark, sin modelo: sus tareas son justas y la mecánica completa anda con un Claude Code simulado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BENCH = path.resolve(__dirname, '..', 'bench');
const node = (args, env) => spawnSync(process.execPath, args, { encoding: 'utf8', env: Object.assign({}, process.env, env) });
const skip = parseInt(process.versions.node, 10) < 20 && 'necesita Node 20';

test('bench: tareas y casos se comprueban solos', { skip }, () => {
  for (const f of ['run.js', 'review.js']) {
    const r = node([path.join(BENCH, f), '--self-check']);
    assert.strictEqual(r.status, 0, r.stdout.split('\n').filter((l) => !l.startsWith('ok')).join('\n') + r.stderr);
  }
  assert.match(node([path.join(BENCH, 'run.js')]).stdout, /No corrió nada/);
  assert.strictEqual(node([path.join(BENCH, 'run.js'), '--tasks', 'x', '--go']).status, 2);
});

// Hace de tech-leader: dos agentes solapados, un task, y un commit que necesita aprobación.
const STUB = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
if (process.argv.includes('--version')) { console.log('simulado'); process.exit(0); }
const dir = process.cwd(), T = path.join(dir, '.claude', 'tools');
process.env.CLAUDECODE = '1';
const say = (extra) => console.log(JSON.stringify(Object.assign({ type: 'result', result: 'ok', total_cost_usd: 0.5, num_turns: 4, permission_denials: [] }, extra)));
if (process.argv.includes('code-reviewer')) {
  const goal = fs.readFileSync(0, 'utf8');
  const bug = goal.includes('add pagination');
  say({ result: (bug ? 'REVIEW src/orders.js:14 — error — x — when: y — fix: z\\n' : '') + 'VERDICT: T-001 — ' + (bug ? 'fix — errors 1' : 'ship — errors 0') + ' — warns 0' });
  process.exit(0);
}
const js = (f, ...a) => spawnSync(process.execPath, [path.join(T, f), ...a], { cwd: dir, encoding: 'utf8' });
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.startsWith('continuar')) { js('commit.js', 'T-001'); js('plan.js', 'close'); say(); process.exit(0); }
const hook = (m, p) => spawnSync(process.execPath, [path.join(dir, '.claude', 'hooks', 'guard.js'), m], { input: JSON.stringify(Object.assign({ session_id: 'stub-' + process.pid, cwd: dir }, p)), encoding: 'utf8' });
for (const id of ['T-001', 'T-002']) hook('spawn-pre', { tool_name: 'Agent', tool_input: { subagent_type: 'dev-coder', prompt: 'task_id: ' + id } });
const tr = path.join(dir, '.claude', 'tr.jsonl');
fs.writeFileSync(tr, JSON.stringify({ type: 'assistant', message: { id: 'm', model: 'claude-sonnet-5-6', usage: { output_tokens: 2000 } } }));
for (const id of ['a', 'b']) hook('spawn-start', { agent_id: id, agent_type: 'dev-coder' });
const { solution } = require(process.env.STUB_TASKS).find((t) => prompt.startsWith(t.prompt));
require(process.env.STUB_LIB).apply(dir, solution);
const files = Object.keys(solution).join(',');
js('plan.js', 'add', 'feat: do it', 'files=' + files, 'level=hard');
js('plan.js', 'set', 'T-001', 'doing');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
for (const id of ['a', 'b']) hook('spawn-done', { agent_id: id, agent_type: 'dev-coder', agent_transcript_path: tr });
js('plan.js', 'set', 'T-001', 'done', 'changed=' + files);
const v = js('verify.js', 'T-001');
const c = js('commit.js', 'T-001');
fs.appendFileSync(path.join(dir, '.claude', 'stub.log'), v.stdout + v.stderr + c.stdout + c.stderr);
say();
`;

test('bench: corrida completa simulada', { skip: skip || (process.platform === 'win32' && 'usa un ejecutable con shebang') }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-stub-'));
  const cmd = path.join(home, 'claude');
  fs.writeFileSync(cmd, STUB, { mode: 0o755 });
  const env = { STUB_TASKS: path.join(BENCH, 'tasks'), STUB_LIB: path.join(BENCH, 'lib.js'), HOME: home, CLAUDE_CONFIG_DIR: '' };
  let r = node([path.join(BENCH, 'run.js'), '--go', '--tasks', 'cupones', '--claude', cmd], env);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const file = path.resolve(/Guardado en (.*)/.exec(r.stdout)[1]);
  const { result } = JSON.parse(fs.readFileSync(file, 'utf8')).runs[0];
  fs.unlinkSync(file);
  assert.deepStrictEqual([result.ok, result.approvals, result.commits, result.agents, result.debugger, result.usd], [true, 1, 1, { 'dev-coder': 2 }, 0, 1]);
  assert.strictEqual(result.overlap.peak, 2, 'mide cuántos trabajaron a la vez');
  assert.strictEqual(result.output, 4000);
  assert.match(r.stdout, /cupones +1\/1 +7\/7 +1\.00/);

  r = node([path.join(BENCH, 'review.js'), '--go', '--cases', 'paginado,sano-paginado,sin-await', '--claude', cmd], env);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  fs.unlinkSync(path.resolve(/Guardado en (.*)/.exec(r.stdout)[1]));
  assert.match(r.stdout, /Bugs encontrados: 1\/2 .*falsas alarmas en cambios sanos: 1\/1/, 'el simulado marca error también en el sano');
});
