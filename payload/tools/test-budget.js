#!/usr/bin/env node
/*
 * test-budget.js — cuenta los casos de test agregados en el diff y los compara con el presupuesto.
 *
 *   node test-budget.js [--base HEAD] [--kind unit|e2e|all] [--budget N] [--task T-001]
 *
 * Presupuesto (si no se pasa --budget):
 *   unit: el de .gdc/changes/<task>.json (change-detect --task) o, si no hay, 3 por símbolo
 *         nuevo/modificado del diff, máximo 10 (test_budget_per_symbol / test_budget_max).
 *   e2e : e2e_budget_max (default 8).
 * Salida: tests: +5 (unit 5, e2e 0) — budget 6 — ok
 * Exit: 0 dentro del presupuesto · 1 lo supera · 2 error.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const C = require('./lib/changes');
const D = require('./change-detect');

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

function count(root, base, cfg) {
  const out = { unit: 0, e2e: 0, byFile: [] };
  for (const [file, d] of P.diffLines(root, base, [])) {
    const kind = P.classify(file, cfg);
    if (kind !== 'unit-test' && kind !== 'e2e-test') continue;
    const add = C.countTests(file, d.added.map((a) => a.text).join('\n'));
    const del = C.countTests(file, d.removed.join('\n'));
    const n = Math.max(0, add - del);
    if (!n) continue;
    out[kind === 'unit-test' ? 'unit' : 'e2e'] += n;
    out.byFile.push(file + ' +' + n);
  }
  return out;
}

function main() {
  const root = P.projectRoot(process.cwd());
  if (!P.git(root, ['rev-parse', '--git-dir'])) {
    process.stderr.write('test-budget: no es un repo git\n');
    process.exit(2);
  }
  const cfg = P.loadConfig(root);
  const base = opt('--base', 'HEAD');
  const kind = opt('--kind', 'all');
  const c = count(root, base, cfg);
  let budget = parseInt(opt('--budget', ''), 10);
  if (!Number.isFinite(budget)) {
    let unitB = null;
    const task = opt('--task', '');
    if (task) {
      try { unitB = JSON.parse(fs.readFileSync(path.join(root, '.gdc', 'changes', task + '.json'), 'utf8')).budget; } catch (e) { /* sin registro */ }
    }
    if (unitB == null) unitB = D.run(root, { base }).budget;
    budget = kind === 'unit' ? unitB : kind === 'e2e' ? cfg.e2e_budget_max : unitB + cfg.e2e_budget_max;
  }
  const n = kind === 'unit' ? c.unit : kind === 'e2e' ? c.e2e : c.unit + c.e2e;
  const over = n > budget;
  process.stdout.write('tests: +' + n + ' (unit ' + c.unit + ', e2e ' + c.e2e + ') — budget ' + budget + ' — ' + (over ? 'OVER' : 'ok') +
    (c.byFile.length ? ' — ' + c.byFile.slice(0, 8).join(', ') : '') + '\n');
  process.exit(over ? 1 : 0);
}

main();
