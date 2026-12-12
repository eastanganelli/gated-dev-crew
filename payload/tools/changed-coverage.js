#!/usr/bin/env node
/*
 * changed-coverage.js — líneas cambiadas (diff contra HEAD) que ningún test ejecuta.
 * Le dice al unit-tester exactamente qué cubrir, sin leer archivos enteros.
 *
 *   node changed-coverage.js [--report <archivo>]… [--base HEAD] [--files a.ts,b.ts] [--max 20]
 *
 * --report: lcov.info, coverage-final.json (Istanbul), coverage.json (coverage.py) o Cobertura XML.
 *           Sin --report busca en coverage/, TestResults/ y la raíz. Generarlo antes con cov_cmd.
 * Salida: una línea por archivo  `src/a.ts: sin cubrir 12-14,20 (7/10 cubiertas)`  y un total.
 * Solo cuenta líneas que el reporte considera ejecutables (comentarios y llaves no cuentan).
 * Exit: 0 todo cubierto · 1 hay líneas cambiadas sin cubrir · 2 error (sin repo, sin reporte).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const COV = require('./lib/coverage');

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
  process.exit(0);
}

function main() {
  const root = P.projectRoot(process.cwd());
  if (!P.git(root, ['rev-parse', '--git-dir'])) {
    process.stderr.write('changed-coverage: no es un repo git\n');
    process.exit(2);
  }
  const cfg = P.loadConfig(root);
  const reports = [];
  args.forEach((a, i) => { if (a === '--report' && args[i + 1]) reports.push(path.resolve(args[i + 1])); });
  const list = reports.length ? reports : COV.findReports(root);
  if (!list.length) {
    process.stderr.write('changed-coverage: no encontré reporte de cobertura. Correr cov_cmd antes o pasar --report.\n');
    process.exit(2);
  }
  let cov;
  try {
    cov = COV.readCoverage(list);
  } catch (e) {
    process.stderr.write('changed-coverage: reporte ilegible (' + e.message + ')\n');
    process.exit(2);
  }
  const byRel = new Map();
  for (const [f, v] of cov) byRel.set(P.toRel(root, f), v);

  const files = P.splitList(opt('--files', ''));
  const max = parseInt(opt('--max', '20'), 10) || 20;
  let total = 0;
  let uncov = 0;
  const out = [];
  for (const [file, d] of P.diffLines(root, opt('--base', 'HEAD'), files)) {
    const kind = P.classify(file, cfg);
    if (kind !== 'code' && kind !== 'ui') continue;
    const c = byRel.get(file);
    if (!c) {
      if (d.added.some((a) => a.text.trim())) out.push(file + ': sin datos de cobertura (¿ningún test lo carga?)');
      continue;
    }
    const exec = d.added.map((a) => a.n).filter((n) => c.covered.has(n) || c.uncovered.has(n));
    const miss = exec.filter((n) => !c.covered.has(n));
    total += exec.length;
    uncov += miss.length;
    if (miss.length) out.push(file + ': sin cubrir ' + COV.ranges(miss) + ' (' + (exec.length - miss.length) + '/' + exec.length + ' cubiertas)');
  }
  for (const l of out.slice(0, max)) process.stdout.write(l + '\n');
  if (out.length > max) process.stdout.write('… ' + (out.length - max) + ' archivos más\n');
  process.stdout.write('changed-coverage: ' + (total - uncov) + '/' + total + ' líneas cambiadas cubiertas\n');
  process.exit(out.length ? 1 : 0);
}

main();
