#!/usr/bin/env node
/*
 * diff-findings.js — deja solo los hallazgos que caen en líneas agregadas o modificadas.
 * Así los agentes ven lo que introdujo el cambio, no la deuda técnica previa.
 *
 *   <herramienta> | node diff-findings.js [opciones]
 *   node diff-findings.js [opciones] --run <comando> [args…]     (recomendado para SAST/SCA/secretos)
 *
 * Con --run el script ejecuta la herramienta (sin shell) y controla su código de salida: si falló,
 * sale con 2 en vez de reportar "limpio". Con un pipe ese código se pierde (osv-scanner sin red
 * devuelve JSON vacío y exit 127).
 *
 * Entrada (stdin, detección automática):
 *   - SARIF: opengrep --sarif, gitleaks --report-format sarif, eslint con formatter SARIF, etc.
 *   - JSON de osv-scanner (--format json): vulnerabilidades de paquetes agregados/cambiados
 *     en lockfiles o manifiestos del diff.
 *   - Líneas de linters: ruta:línea[:col]: mensaje (clang-tidy, cppcheck, ruff, eslint -f unix,
 *     biome, tsc…), MSBuild/dotnet (ruta(l,c): warning CA1234: …), dart/flutter analyze
 *     (formato por defecto y --format=machine).
 *
 * Opciones:
 *   --base <ref>     contra qué comparar (default HEAD). Archivos sin seguimiento cuentan completos.
 *   --format <f>     auto | sarif | osv | lines (default auto)
 *   --tag <TAG>      prefijo de cada línea de salida (p. ej. SAST, SECRET, SCA, CQ)
 *   --max <n>        máximo de hallazgos a imprimir (default 25)
 *   --all            no filtrar por diff (útil para depurar)
 *   --require-json   la entrada tiene que ser SARIF o JSON de osv-scanner; si viene vacía o no es
 *                    JSON (la herramienta falló, sin red…) sale con 2 en vez de reportar "limpio".
 *   --ok-exit <l>    con --run: códigos de salida válidos de la herramienta (default 0,1)
 *   --clean-exit <l> con --run: códigos que significan "nada que revisar" (p. ej. 128 en osv-scanner)
 *   --run …          todo lo que sigue es el comando a ejecutar (va al final)
 *
 * Salida: una línea por hallazgo  `[TAG ]ruta:línea [regla] mensaje`, y al final un resumen.
 * Exit: 0 = nada nuevo · 1 = hay hallazgos nuevos · 2 = error (no es repo git, entrada ilegible).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const argvAll = process.argv.slice(2);
const runAt = argvAll.indexOf('--run');
const args = runAt >= 0 ? argvAll.slice(0, runAt) : argvAll;
const runCmd = runAt >= 0 ? argvAll.slice(runAt + 1).filter((a, i) => !(i === 0 && a === '--')) : null;
const has = (f) => args.includes(f);
const optVal = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};

function git(cwd, a) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off'].concat(a), { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}

// ------------------------------------------------------------------ líneas agregadas
// Map ruta-relativa-a-la-raíz → { lines: Set<number>, text: string[] }
function addedLines(root, base) {
  const added = new Map();
  const get = (f) => {
    if (!added.has(f)) added.set(f, { lines: new Set(), text: [], whole: false });
    return added.get(f);
  };
  const diff = git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', base, '--']);
  if (diff === null) {
    // sin commits (o base inválida): todo lo versionado cuenta como nuevo
    for (const f of (git(root, ['ls-files', '-z']) || '').split('\0').filter(Boolean)) get(f).whole = true;
  } else {
    let cur = null;
    let n = 0;
    for (const line of diff.split('\n')) {
      if (line.startsWith('+++ ')) {
        const p = line.slice(4).trim();
        cur = p === '/dev/null' ? null : get(p.replace(/^b\//, ''));
      } else if (line.startsWith('@@')) {
        const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        n = m ? parseInt(m[1], 10) : 0;
      } else if (cur && line.startsWith('+')) {
        cur.lines.add(n++);
        cur.text.push(line.slice(1));
      } else if (cur && line.startsWith(' ')) {
        n++;
      }
    }
  }
  for (const f of (git(root, ['ls-files', '--others', '--exclude-standard', '-z']) || '').split('\0').filter(Boolean)) {
    const e = get(f);
    e.whole = true;
    try {
      const st = fs.statSync(path.join(root, f));
      if (st.size < 5 * 1024 * 1024) e.text = fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/);
    } catch (err) { /* nada */ }
  }
  return added;
}

// ------------------------------------------------------------------ rutas
function normalizer(root, cwd) {
  const winLike = process.platform === 'win32';
  return (p) => {
    if (!p) return '';
    let s = String(p).trim();
    if (/^file:\/\//i.test(s)) {
      s = decodeURIComponent(s.replace(/^file:\/\//i, ''));
      if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
    }
    s = s.replace(/\\/g, '/');
    const abs = path.isAbsolute(s) || /^[A-Za-z]:\//.test(s) ? s : path.resolve(cwd, s);
    let rel = path.relative(root, abs);
    if (winLike && rel.startsWith('..')) rel = path.relative(root.toLowerCase(), abs.toLowerCase());
    return rel.replace(/\\/g, '/').replace(/^\.\//, '');
  };
}

// ------------------------------------------------------------------ parsers
function parseSarif(doc) {
  const out = [];
  for (const run of doc.runs || []) {
    for (const r of run.results || []) {
      const loc = ((r.locations || [])[0] || {}).physicalLocation || {};
      const uri = (loc.artifactLocation || {}).uri;
      if (!uri) continue;
      out.push({
        file: uri,
        line: (loc.region || {}).startLine || 1,
        rule: r.ruleId || '',
        msg: (r.message || {}).text || '',
      });
    }
  }
  return out;
}

function fixedVersion(v) {
  for (const a of v.affected || []) {
    for (const r of a.ranges || []) {
      for (const e of r.events || []) if (e.fixed) return e.fixed;
    }
  }
  return '';
}

function cmpVersion(a, b) {
  const pa = String(a).split(/[.+-]/);
  const pb = String(b).split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || '0';
    const y = pb[i] || '0';
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    const c = nx && ny ? parseInt(x, 10) - parseInt(y, 10) : x < y ? -1 : x > y ? 1 : 0;
    if (c) return c;
  }
  return 0;
}

// osv-scanner: no da líneas; se asocia el paquete a la línea agregada que contiene su versión.
function parseOsv(doc, added, norm) {
  const out = [];
  for (const res of doc.results || []) {
    const file = norm(((res.source || {}).path) || '');
    const a = added.get(file);
    for (const p of res.packages || []) {
      const vulns = p.vulnerabilities || [];
      if (!vulns.length) continue;
      const name = (p.package || {}).name || '?';
      const version = String((p.package || {}).version || '');
      let line = 0;
      if (a) {
        const txt = a.text;
        const hasName = txt.some((t) => t.includes(name));
        const vi = txt.findIndex((t) => version && t.includes(version));
        if (a.whole) line = vi >= 0 ? vi + 1 : 1;
        else if (hasName && vi >= 0) line = Array.from(a.lines)[vi] || 1;
      }
      const ids = vulns.map((v) => v.id);
      const sev = (p.groups || []).map((g) => parseFloat(g.max_severity)).filter((x) => !isNaN(x)).sort((x, y) => y - x)[0];
      const fix = vulns.map(fixedVersion).filter(Boolean).sort(cmpVersion).pop();
      out.push({
        file,
        line,
        rule: ids[0] + (ids.length > 1 ? ' +' + (ids.length - 1) : ''),
        msg: name + '@' + version + (sev ? ' — CVSS ' + sev : '') + (fix ? ' — fix: ' + fix : ' — sin versión corregida'),
        sca: true,
      });
    }
  }
  return out;
}

const LINE_RES = [
  // flutter/dart analyze --format=machine: SEV|TYPE|CODE|FILE|LINE|COL|LEN|MSG
  [/^(?:INFO|WARNING|ERROR)\|[^|]*\|([^|]*)\|([^|]+)\|(\d+)\|\d+\|\d+\|(.*)$/, (m) => ({ rule: m[1], file: m[2], line: m[3], msg: m[4] })],
  // MSBuild / dotnet: ruta(l,c): warning CA1234: msg [proyecto]
  [/^\s*(.+?)\((\d+)(?:,\d+){0,3}\)\s*:\s*(?:error|warning|info|message)\s+([A-Za-z]+\d+)?\s*:?\s*(.*?)(?:\s+\[[^\]]*\])?\s*$/, (m) => ({ file: m[1], line: m[2], rule: m[3] || '', msg: m[4] })],
  // dart analyze: "  error - lib/a.dart:3:5 - msg - code"
  [/^\s*(?:error|warning|info)\s+-\s+(.+?):(\d+):\d+\s+-\s+(.*?)(?:\s+-\s+([a-z0-9_]+))?\s*$/, (m) => ({ file: m[1], line: m[2], msg: m[3], rule: m[4] || '' })],
  // genérico: ruta:línea[:col][:] msg [regla]
  [/^(.+?):(\d+)(?::\d+)?:?\s+(.*)$/, (m) => {
    const rm = /\s\[([^\]]+)\]\s*$/.exec(m[3]);
    return { file: m[1], line: m[2], msg: rm ? m[3].slice(0, rm.index) : m[3], rule: rm ? rm[1] : '' };
  }],
];

function parseLines(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    if (!line.trim()) continue;
    for (const [re, f] of LINE_RES) {
      const m = re.exec(line);
      if (m) {
        const r = f(m);
        if (/^\s*$/.test(r.file) || /^https?$/i.test(r.file)) break;
        out.push({ file: r.file, line: parseInt(r.line, 10), rule: r.rule || '', msg: r.msg || '' });
        break;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ --run
// En Windows, bin/<tool> es un lanzador de sh que CreateProcess no ejecuta: se resuelve el .exe real
// con el state.json de ensure-tools.
function resolveExe(p) {
  if (process.platform !== 'win32' || path.extname(p)) return p;
  try {
    const dir = path.dirname(p);
    const st = JSON.parse(fs.readFileSync(path.join(dir, '..', 'state.json'), 'utf8'));
    for (const [name, e] of Object.entries(st)) {
      if (e && e.exe && path.basename(e.exe).replace(/\.exe$/i, '') === path.basename(p)) return path.join(dir, '..', name, e.exe);
    }
  } catch (e) { /* sigue */ }
  return fs.existsSync(p + '.exe') ? p + '.exe' : p;
}

const codeList = (v, d) => (v === undefined ? d : String(v).split(',').map((x) => parseInt(x, 10)).filter((x) => !isNaN(x)));

// Devuelve { input } o { exit, message }.
function runTool(cmd, tag) {
  const exe = resolveExe(cmd[0]);
  const r = spawnSync(exe, cmd.slice(1), { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, timeout: 15 * 60 * 1000 });
  const pre = tag ? tag + ': ' : '';
  if (r.error) return { exit: 2, message: pre + 'no se pudo ejecutar ' + path.basename(cmd[0]) + ' (' + r.error.code + ')' };
  if (codeList(optVal('--clean-exit'), []).includes(r.status)) return { exit: 0, message: pre + 'limpio (nada que revisar, exit ' + r.status + ')', stdout: true };
  if (!codeList(optVal('--ok-exit'), [0, 1]).includes(r.status)) {
    const why = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
    return { exit: 2, message: pre + path.basename(cmd[0]) + ' falló (exit ' + r.status + ')' + (why ? ': ' + why.slice(0, 200) : '') + ' — no se puede afirmar que esté limpio' };
  }
  return { input: r.stdout || '' };
}

// ------------------------------------------------------------------ main
function main() {
  if (has('--help') || has('-h')) {
    process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const cwd = process.cwd();
  const rootRaw = git(cwd, ['rev-parse', '--show-toplevel']);
  if (rootRaw === null) {
    console.error('diff-findings: no es un repositorio git (' + cwd + ')');
    return 2;
  }
  const root = path.resolve(rootRaw.trim());
  const base = optVal('--base', 'HEAD');
  const tag = optVal('--tag', '');
  const max = parseInt(optVal('--max', '25'), 10) || 25;
  const all = has('--all');
  const norm = normalizer(root, cwd);
  const added = addedLines(root, base);

  let input;
  if (runCmd) {
    if (!runCmd.length) {
      console.error('diff-findings: --run sin comando');
      return 2;
    }
    const r = runTool(runCmd, tag);
    if (r.exit !== undefined) {
      (r.stdout ? console.log : console.error)(r.message);
      return r.exit;
    }
    input = r.input;
  } else {
    input = fs.readFileSync(0, 'utf8');
  }
  let fmt = optVal('--format', 'auto');
  let doc = null;
  if (fmt === 'auto' || fmt === 'sarif' || fmt === 'osv') {
    const t = input.trim();
    if (t.startsWith('{')) {
      try {
        doc = JSON.parse(t);
      } catch (e) {
        if (fmt !== 'auto') {
          console.error('diff-findings: JSON inválido');
          return 2;
        }
      }
    }
    if (fmt === 'auto') fmt = doc && doc.runs ? 'sarif' : doc && doc.results ? 'osv' : 'lines';
  }
  if (has('--require-json') && !(doc && (doc.runs || doc.results))) {
    console.error((tag ? tag + ': ' : '') + 'la herramienta no devolvió SARIF/JSON (falló, sin red o sin reglas): no se puede afirmar que esté limpio');
    return 2;
  }

  let found;
  if (fmt === 'sarif') found = parseSarif(doc || {});
  else if (fmt === 'osv') found = parseOsv(doc || {}, added, norm);
  else found = parseLines(input);

  const total = found.length;
  const seen = new Set();
  const keep = [];
  for (const f of found) {
    const file = f.sca ? f.file : norm(f.file);
    const a = added.get(file);
    const isNew = all || (f.sca ? f.line > 0 : a && (a.whole || a.lines.has(f.line)));
    if (!isNew) continue;
    const key = file + ':' + f.line + ':' + f.rule;
    if (seen.has(key)) continue;
    seen.add(key);
    keep.push({ file, line: f.line || 1, rule: f.rule, msg: String(f.msg).replace(/\s+/g, ' ').trim().slice(0, 200) });
  }
  keep.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.line - y.line));
  for (const k of keep.slice(0, max)) {
    console.log((tag ? tag + ' ' : '') + k.file + ':' + k.line + (k.rule ? ' [' + k.rule + ']' : '') + ' ' + k.msg);
  }
  if (keep.length > max) console.log('… +' + (keep.length - max) + ' más (--max para ver)');
  console.log(keep.length ? (tag ? tag + ': ' : '') + keep.length + ' nuevos (de ' + total + ' totales)' : (tag ? tag + ': ' : '') + 'limpio (' + total + ' preexistentes ignorados)');
  return keep.length ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error('diff-findings: ' + e.message);
    process.exitCode = 2;
  }
} else {
  module.exports = { parseLines, parseSarif, parseOsv, cmpVersion };
}
