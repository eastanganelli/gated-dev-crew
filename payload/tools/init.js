#!/usr/bin/env node
/*
 * init.js — ayuda a armar los comandos del proyecto (compilar, probar, lint, e2e…) en su CLAUDE.md,
 * en cualquier lenguaje.
 *
 *   node init.js                          detecta el proyecto y muestra una propuesta, sin escribir nada
 *   node init.js --check                  corre de verdad el build y los tests, y dice qué falta instalar
 *   node init.js --set "test_cmd=make t"  agrega o corrige un valor (se puede repetir)
 *                                         por carpeta: --set "build_cmd[api]=dotnet build"
 *                                         qué es el proyecto: project_type, project_structure y project_context
 *   node init.js --e2e                    suma las pruebas e2e y de API con Playwright (app en cualquier lenguaje)
 *        --start "<cmd>" --url <url>      cómo se levanta la app, si no se pudo detectar
 *   node init.js --apply                  guarda la propuesta (en tu terminal). En el chat: aprobar comandos
 *   node init.js --drop                   descarta la propuesta
 *
 * Reconoce JS/TS, Deno, .NET, Python, Go, Rust, Java, Kotlin, Android, PHP, Ruby, Swift, Xcode, Dart/Flutter,
 * Elixir, C/C++ (CMake, Meson, PlatformIO, ESP-IDF, Arduino), Unity, Zig, Scala, Haskell, OCaml y Terraform.
 * Para el resto usa Makefile, justfile o Taskfile, muestra lo que corre la CI y pregunta lo que falte.
 * Un repo con varios proyectos queda con comandos por carpeta. Nunca cambia un valor que ya está, salvo --set.
 *
 * Exit: 0 ok · 1 algún comando falló en --check · 2 error.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('./lib/project');
const C = require('./lib/commit');
const U = require('./lib/setup');
const D = require('./lib/detect');
const V = require('./lib/verify');
const { run, killOnSignal } = require('./lib/proc');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const print = (s) => process.stdout.write(s + '\n');
const KNOWN = ['--check', '--set', '--e2e', '--start', '--url', '--apply', '--drop', '--help', '-h'];

// Primer programa de un comando, para avisar si no está instalado.
const program = (cmd) => (/^"([^"]+)"/.exec(cmd) || /^(\S+)/.exec(cmd) || [])[1] || '';

// Corre build y tests de verdad. Los demás solo se miran: el formateador escribe y los e2e levantan la app.
async function check(root, p, st) {
  const cfg = P.loadConfig(root);
  const all = Object.assign({}, p.have, p.add, Object.fromEntries(Object.entries(p.change).map(([k, v]) => [k, v[1]])));
  const agent = C.inAgent();
  const deadline = Date.now() + cfg.verify_timeout * 1000;
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-init-')), 'log');
  let bad = 0;
  for (const k of Object.keys(all).filter((x) => /_cmd(\[|$)/.test(x)).sort(U.byOrder)) {
    const cmd = all[k];
    if (/^none$/i.test(cmd)) continue;
    const dir = (/\[(.*)\]/.exec(k) || ['', ''])[1];
    const cwd = path.join(root, dir);
    const exe = program(cmd);
    const missing = /^\.\.?[\\/]/.test(exe) ? !fs.existsSync(path.join(cwd, exe)) : !/^(cd|set|export|\()/.test(exe) && !fs.existsSync(path.join(cwd, exe)) && !D.have(exe.replace(/^~(?=[\\/])/, os.homedir()));
    if (missing) {
      if (!/^(debug|release|start)_cmd/.test(k)) bad++; // no los necesita la verificación
      print('FALTA  ' + k + ': no está instalado ' + exe);
      continue;
    }
    if (!/^(build|test)_cmd/.test(k)) {
      print('—      ' + k + ': no se prueba acá');
      continue;
    }
    // Un agente no puede usar esto para correr cualquier cosa: lo que eligió él se prueba después del OK.
    if (agent && st.set[k] !== undefined && p.have[k] !== st.set[k]) {
      print('—      ' + k + ': se prueba después del OK del humano');
      continue;
    }
    const t0 = Date.now();
    const r = await run(V.expand(cmd, null)[0], { cwd, log, ms: deadline - Date.now() });
    if (r.code === 0) print('ok     ' + k + ' ' + Math.round((Date.now() - t0) / 1000) + 's');
    else {
      bad++;
      print('FALLA  ' + k + ' (exit ' + r.code + '): ' + cmd + '\n' + V.digest(r.out, 14).replace(/^/gm, '       '));
    }
  }
  fs.rmSync(path.dirname(log), { recursive: true, force: true });
  return bad;
}

async function main() {
  if (has('--help') || has('-h')) {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const odd = args.find((a) => a.startsWith('--') && !KNOWN.includes(a));
  if (odd) throw new Error('opción desconocida: ' + odd + ' (--help)');
  const root = P.projectRoot(process.cwd());
  const agent = C.inAgent();
  if (has('--drop')) {
    U.discard(root);
    print('ok propuesta descartada');
    return 0;
  }
  const st = Object.assign({ set: {}, e2e: null }, U.load(root));
  args.forEach((a, i) => {
    if (a !== '--set') return;
    const m = /^([a-z0-9_]+)(?:\[([^\]]+)\])?\s*=\s*([\s\S]+)$/.exec(args[i + 1] || '');
    if (!m || /[\r\n]/.test(m[3])) throw new Error('--set espera "clave=valor" en una línea');
    if (!U.isCmd(m[1]) && P.DEFAULTS[m[1]] === undefined && m[1] !== 'platform') throw new Error('clave desconocida: ' + m[1]);
    if (m[1] === 'project_type' && !P.TYPES.includes(m[3].trim().toLowerCase())) throw new Error('project_type: ' + P.TYPES.join(', '));
    if (/^project_/.test(m[1]) && / #/.test(m[3])) throw new Error(m[1] + ' no puede llevar " #": ahí empieza un comentario');
    const dir = (m[2] || '').replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
    if (dir && !fs.existsSync(path.join(root, dir))) throw new Error('no existe la carpeta ' + dir);
    st.set[m[1] + (dir ? '[' + dir + ']' : '')] = m[3].trim();
  });
  if (has('--e2e')) st.e2e = Object.assign({}, st.e2e, opt('--start') && { start: opt('--start'), dir: '' }, opt('--url') && { url: opt('--url') });

  const p = U.propose(root, st.set, st.e2e);
  const news = Object.keys(p.add).length + Object.keys(p.change).length + Object.keys(p.files).length;
  if (news) U.save(root, Object.assign(st, { add: p.add, change: p.change, files: p.files, notes: p.notes }));

  if (has('--apply')) {
    if (agent) {
      process.stderr.write('ERROR: los comandos deciden si un cambio está bien, así que los guarda el humano. Mostrarle la propuesta y pedirle que escriba en el chat: aprobar comandos\n');
      return 2;
    }
    if (!news) {
      print('Nada que guardar: el proyecto ya tiene todo.');
      return 0;
    }
    const r = U.apply(root);
    print('Guardado: ' + r.done.join(', '));
    r.notes.forEach((n) => print(n));
    return 0;
  }

  print('DETECTADO: ' + (p.modules.map((m) => (m.dir || 'raíz') + ' ' + m.stack).join(' · ') || 'ningún sistema de compilación conocido') + (p.languages.length ? ' — ' + p.languages.join(', ') : ''));
  const group = (title, rows) => rows.length && print(title + '\n' + rows.join('\n'));
  group('YA ESTÁ:', Object.keys(p.have).sort(U.byOrder).map((k) => '  ' + k + ': ' + p.have[k]));
  group('PROPUESTA:', Object.keys(p.add).sort(U.byOrder).map((k) => '  ' + k + ': ' + p.add[k]));
  group('CAMBIA:', Object.entries(p.change).map(([k, [a, b]]) => '  ' + k + ': ' + b + '   (antes: ' + a + ')'));
  group('ARCHIVOS NUEVOS:', Object.keys(p.files).map((f) => '  ' + f));
  group('FALTA SABER:', p.ask.map(([k, why]) => '  ' + k + ': ' + why));
  if (p.ask.length && p.hints.length) group('PISTAS (lo que corre la CI):', p.hints.map((h) => '  ' + h));
  group('NOTAS:', p.notes.map((n) => '  ' + n));
  let bad = 0;
  if (has('--check')) {
    print('PRUEBA:');
    bad = await check(root, p, st);
  }
  print('SIGUE: ' + (p.ask.length ? 'completar lo que falta con --set "clave=valor"' + (p.ask.some(([, w]) => /--e2e/.test(w)) ? ' o --e2e' : '') + '; ' : '') +
    (!has('--check') ? 'probar con --check; ' : bad ? 'corregir lo que falló; ' : '') +
    (news ? (agent ? 'mostrar la propuesta al humano, que la guarda escribiendo: aprobar comandos' : 'guardar con --apply') : 'nada que guardar'));
  return bad ? 1 : 0;
}

killOnSignal();
main().then((c) => {
  process.exitCode = c;
}, (e) => {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
});
