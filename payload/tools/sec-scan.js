#!/usr/bin/env node
/*
 * sec-scan.js — SAST, secretos y dependencias vulnerables que introdujo un cambio. Sin modelo, en paralelo.
 *
 *   node sec-scan.js --close          todo lo que tocó el plan, contra el commit donde empezó
 *   node sec-scan.js                  lo que cambió contra HEAD (con o sin plan)
 *   node sec-scan.js --base main      lo que cambió contra otra rama o commit
 *   node sec-scan.js --files a.ts,b.ts   solo esos archivos (así verifica debugger un fix)
 *   --only SAST,SECRET,SCA            solo esos chequeos
 *
 * verify.js ya busca secretos en cada task, y corre todo en los sensibles.
 * Usa sast_cmd, secrets_cmd y sca_cmd del CLAUDE.md del proyecto, o Opengrep, gitleaks y osv-scanner
 * (los instala ensure-tools.js si faltan). SCA solo si cambió un manifiesto o lockfile.
 *
 * Salida: una línea por hallazgo en líneas nuevas (máx. 15) y un resumen. Un chequeo que no pudo correr
 * figura como SALTADO, nunca como limpio.
 * Exit: 0 sin hallazgos · 1 hallazgos · 2 error.
 */
'use strict';
const fs = require('fs');
const P = require('./lib/project');
const L = require('./lib/plan');
const C = require('./lib/commit');
const S = require('./lib/scan');
const { killOnSignal } = require('./lib/proc');

const args = process.argv.slice(2);
const opt = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] || '' : undefined;
};
const print = (s) => process.stdout.write(s + '\n');

async function main() {
  if (args.includes('--help') || args.includes('-h')) {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const root = P.projectRoot(process.cwd());
  const cfg = P.loadConfig(root);
  let base = opt('--base') || 'HEAD';
  let files;
  if (args.includes('--close')) {
    const plan = L.load(root);
    if (!plan) throw new Error('no hay .gdc/plan.json');
    base = plan.base || 'HEAD';
    files = plan.touched;
  } else if (opt('--files') !== undefined) files = P.splitList(opt('--files')).map(L.stripRange);
  else {
    const diff = P.git(root, ['diff', '--name-only', '--no-renames', '-z', base, '--']);
    if (diff === null && C.head(root)) throw new Error('base inválida: ' + base);
    files = [...new Set((diff || '').split('\0').concat(C.dirty(root).map((d) => d.file)).filter(Boolean))];
  }
  const only = opt('--only');
  const tags = only ? P.splitList(only.toUpperCase()) : S.ORDER;
  const bad = tags.find((t) => !S.ORDER.includes(t));
  if (bad) throw new Error('chequeo desconocido: ' + bad + ' (' + S.ORDER.join(', ') + ')');
  if (!files.length) {
    print('OK — sin archivos que revisar');
    return 0;
  }
  const r = await S.scan(root, cfg, { files, base, tags, ensure: true, ms: cfg.verify_timeout * 1000 });
  r.lines.slice(0, 15).forEach(print);
  if (r.lines.length > 15) print('+' + (r.lines.length - 15) + ' más');
  print((r.lines.length ? 'HALLAZGOS ' + r.lines.length : r.clean.length ? 'OK' : 'NADA VERIFICADO') + ' — ' + files.length + (files.length === 1 ? ' archivo' : ' archivos') +
    (r.clean.length ? ' · limpio: ' + r.clean.join(', ') : '') + (r.skipped.length ? ' · SALTADO ' + r.skipped.join(' · ') : ''));
  return r.lines.length ? 1 : 0;
}

killOnSignal();
main().then((c) => {
  process.exitCode = c;
}, (e) => {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
});
