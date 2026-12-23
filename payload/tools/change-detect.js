#!/usr/bin/env node
/*
 * change-detect.js — qué cambió en el working tree respecto de HEAD (cada task se commitea al
 * cerrarse, así que todo lo no commiteado es "el cambio"). Decide si hacen falta tests nuevos.
 *
 *   node change-detect.js [--base HEAD] [--files a.ts,b.ts] [--changed "src/a.ts:10-40,src/b.ts"]
 *                         [--task T-001] [--json]
 *
 * Salida (una línea):
 *   kind: code — new: parse,Foo — changed: run — unit: write+run (budget 9) — surface: api — files: 3
 * kind: none | format | docs | config | tests | ui | code
 * unit: write+run solo si hay símbolos nuevos o modificados; si no, run (o skip si no hay código).
 * Con --task guarda el resultado en .gdc/changes/<task>.json (lo leen los hooks).
 * Exit: 0 ok · 2 error.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const C = require('./lib/changes');

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

const API_RE = /(^|\/)(routes?|controllers?|api|endpoints?|handlers?|resolvers?|graphql|server|functions)(\/|\.|$)/i;

function run(root, o) {
  const cfg = P.loadConfig(root);
  const changed = o.changed ? P.parseChangedList('changed: ' + o.changed) : [];
  const files = o.files ? P.splitList(o.files) : [];
  const a = C.analyze(root, { base: o.base, changed, files, cfg });
  const budget = C.unitBudget(a, cfg);
  const hasCode = a.files.some((f) => (f.kind === 'code' || f.kind === 'ui') && !f.formatOnly);
  const unit = budget > 0 ? 'write+run' : hasCode ? 'run' : 'skip';
  const ui = a.files.some((f) => f.kind === 'ui' && !f.formatOnly);
  const api = a.files.some((f) => f.kind === 'code' && !f.formatOnly && API_RE.test(f.file));
  const surface = ui && api ? 'both' : ui ? 'ui' : api ? 'api' : 'none';
  return { ...a, unit, budget, surface, base: o.base || 'HEAD', at: new Date().toISOString() };
}

function main() {
  const root = P.projectRoot(process.cwd());
  if (!P.git(root, ['rev-parse', '--git-dir'])) {
    process.stderr.write('change-detect: no es un repo git\n');
    process.exit(2);
  }
  const r = run(root, { base: opt('--base', 'HEAD'), files: opt('--files', ''), changed: opt('--changed', '') });
  const task = opt('--task', '');
  if (task && /^T-\d+$/.test(task)) {
    const dir = path.join(root, '.gdc', 'changes');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, task + '.json'), JSON.stringify(r, null, 1));
  }
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(r) + '\n');
    return;
  }
  const list = (x) => (x.length ? x.slice(0, 12).join(',') + (x.length > 12 ? '…' : '') : '-');
  process.stdout.write(
    'kind: ' + r.kind + ' — new: ' + list(r.newSymbols) + ' — changed: ' + list(r.changedSymbols) +
    ' — unit: ' + r.unit + (r.budget ? ' (budget ' + r.budget + ')' : '') + ' — surface: ' + r.surface +
    ' — files: ' + r.files.length + '\n'
  );
}

if (require.main === module) main();
module.exports = { run };
