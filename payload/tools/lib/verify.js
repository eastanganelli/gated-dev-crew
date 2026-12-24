'use strict';
/*
 * verify.js (lib) — qué comandos corresponden a un task y evidencia de que pasaron.
 *
 * La evidencia es la huella del contenido verificado más los comandos usados. Vive en .git/ y la exige
 * commit.js: si un archivo del task cambia después, deja de valer.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./project');
const L = require('./plan');
const C = require('./commit');

const WEEK = 7 * 864e5;
const MAX_RELATED = 30;
const KEYS = ['build_cmd', 'test_cmd', 'lint_cmd', 'e2e_cmd', 'api_test_cmd'];

// ------------------------------------------------------------------ comandos
// cmd.exe expande %VAR% también entre comillas; sh con comillas simples no expande nada.
const WIN = process.platform === 'win32';
const UNSAFE_RE = WIN ? /["%\r\n]/ : /[\r\n]/;
const quote = (f) => {
  const s = f.startsWith('-') ? './' + f : f;
  return WIN ? '"' + s + '"' : "'" + s.replace(/'/g, "'\\''") + "'";
};
const HOLE_RE = /<[^<>"\s][^<>"]*>/; // <Clase>, <test_dir>: selección de tests en dotnet y PlatformIO
const HOLE_OPT_RE = /\s+--?[\w-]+[ =](?:"[^"]*<[^<>"]+>[^"]*"|<[^<>]+>)/g;

// "auth.test.ts", "test_auth.py", "AuthTests.cs" → "auth"
function testStem(f) {
  let s = path.posix.basename(f).replace(/\.[^.]+$/, '');
  const full = s;
  while (/[._-](tests?|spec|e2e|api|ui)$/i.test(s)) s = s.replace(/[._-](tests?|spec|e2e|api|ui)$/i, '');
  if (s === full) s = s.replace(/^tests?[._-]/i, '');
  if (s === full) s = s.replace(/(Tests?|Specs?)$/, '');
  return (s || full).toLowerCase();
}
const codeStem = (f) => path.posix.basename(f).replace(/\.[^.]+$/, '').toLowerCase();

// Comandos concretos para un comando del proyecto. files = null → sin selección (suite completa).
function expand(cmd, files) {
  let list;
  if (!files) list = [cmd.replace(HOLE_OPT_RE, '').replace(/\S*\{files\}/g, '').trim()];
  else {
    const all = cmd.replace(/(\S*)\{files\}/g, (m, pre) => files.map((f) => quote((pre && f.startsWith(pre) ? '' : pre) + f)).join(' '));
    list = HOLE_RE.test(all)
      ? [...new Set(files.map((f) => all.replace(new RegExp(HOLE_RE.source, 'g'), (h) => {
        const name = path.posix.basename(/dir|carpeta/i.test(h) ? path.posix.dirname(f) : f.replace(/\.[^./]+$/, ''));
        if (!/^[\w.-]+$/.test(name)) throw new Error('nombre de test que no se puede pasar a un comando: ' + f);
        return name;
      })))]
      : [all];
  }
  if (list.some((c) => HOLE_RE.test(c))) throw new Error('comando con un marcador sin completar en el CLAUDE.md del proyecto: ' + cmd);
  return list;
}

// Archivos de test de una clase (unit-test | e2e-test) que hay en el repo.
function testFiles(root, cfg, kind) {
  const ls = P.git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']) || '';
  return [...new Set(ls.split('\0').filter(Boolean))]
    .filter((f) => P.classify(f, cfg) === kind && !/\.(json|ya?ml|md|txt|snap|csproj|xml|ini|config\.\w+)$/i.test(f) && !/(^|\/)(conftest\.py|playwright\.config\.\w+)$/.test(f))
    .filter((f) => fs.existsSync(path.join(root, f)));
}

// Los que tocó el task más los que se llaman como el código que cambió.
function related(all, changed, cfg) {
  const stems = new Set(changed.filter((f) => !/-test$|^doc$/.test(P.classify(f, cfg))).map(codeStem));
  return all.filter((f) => changed.includes(f) || stems.has(testStem(f)) ||
    stems.has((/^tests?_(.+)$/i.exec(path.posix.basename(path.posix.dirname(f))) || [])[1]));
}

// Agrupa archivos por el comando que les toca (cada carpeta puede tener el suyo).
function groups(cfg, key, files, dirs) {
  const out = new Map();
  const add = (dir, file) => {
    const c = P.commandFor(cfg, key, dir);
    if (!c.cmd) return;
    const k = c.cwd + '\0' + c.cmd;
    if (!out.has(k)) out.set(k, { cmd: c.cmd, cwd: c.cwd, files: [] });
    if (file) out.get(k).files.push(c.cwd ? file.slice(c.cwd.length + 1) : file);
  };
  files.forEach((f) => add(P.moduleOf(cfg, f), f));
  (dirs || []).forEach((d) => add(d));
  return [...out.values()];
}
const API_RE = /(^|[/._-])api[/._-]/i;
const selects = (cmd) => cmd.includes('{files}') || HOLE_RE.test(cmd);
const at = (g, files) => expand(g.cmd, files).map((cmd) => ({ cmd, cwd: g.cwd }));
const anywhere = (cfg, key) => [''].concat(Object.keys(cfg.modules)).some((d) => P.commandFor(cfg, key, d).cmd);
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);

// Pasos a correr: [{ key, cmds: [{ cmd, cwd }], what }] y lo que se saltea con su motivo.
function steps(root, plan, task, cfg, full, batch) {
  const changed = L.taskPaths(task);
  const bad = changed.find((f) => UNSAFE_RE.test(f));
  if (bad) throw new Error('nombre de archivo que no se puede pasar a un comando: ' + bad);
  const code = changed.filter((f) => !/^doc$/.test(P.classify(f, cfg)) && fs.existsSync(path.join(root, f)));
  const run = [];
  const skip = [];
  const last = plan.tasks.every((t) => t === task || (batch || []).includes(t) || t.status === 'blocked');
  const dirOf = (l) => [...new Set(l.map((f) => P.moduleOf(cfg, f)))];
  // Carpetas a verificar: las del task; en el último, todas las que tocó el plan; con --full, todas.
  const dirs = full ? [''].concat(Object.keys(cfg.modules)) : dirOf(last ? changed.concat(plan.touched || [], ...(batch || []).map(L.taskPaths)) : changed);

  const ops = code.filter((f) => P.matchAny(f, cfg.ops_globs));
  if (ops.length) run.push({ key: 'pipeline', cmds: [{ cmd: 'node ' + quote(path.join(__dirname, '..', 'pipeline.js').replace(/\\/g, '/')) + ' --check ' + ops.map(quote).join(' '), cwd: '' }], what: count(ops.length, 'archivo', 'archivos') });

  const build = groups(cfg, 'build_cmd', code, dirs);
  if (build.length) run.push({ key: 'build', cmds: build.flatMap((g) => (selects(g.cmd) && !g.files.length ? [] : at(g, g.files.length ? g.files : null))) });
  else skip.push('build: sin build_cmd');

  if (!anywhere(cfg, 'test_cmd')) skip.push('tests: sin test_cmd');
  else {
    const all = testFiles(root, cfg, 'unit-test');
    const rel = related(all, changed, cfg).filter((f) => !UNSAFE_RE.test(f));
    const cmds = [];
    let picked = 0;
    let suite = false;
    for (const g of groups(cfg, 'test_cmd', rel, dirs)) {
      const has = groups(cfg, 'test_cmd', all).some((x) => x.cwd === g.cwd && x.cmd === g.cmd);
      if (selects(g.cmd) && !has) continue; // sin archivos de test, vitest y otros salen con error
      if (full || last || !g.files.length || g.files.length > MAX_RELATED || !selects(g.cmd)) {
        suite = true;
        cmds.push(...at(g, null));
      } else {
        picked += g.files.length;
        cmds.push(...at(g, g.files));
      }
    }
    if (cmds.length) run.push({ key: 'tests', cmds, what: [picked && count(picked, 'archivo', 'archivos'), suite && 'suite completa'].filter(Boolean).join(' + ') });
    else skip.push('tests: no hay archivos de test');
  }

  for (const [key, k, on] of [['e2e', 'e2e_cmd', /^(ui|both)$/], ['api', 'api_test_cmd', /^(api|both)$/]]) {
    if (!on.test(task.surface || '')) continue;
    if (!anywhere(cfg, k)) {
      skip.push(key + ': sin ' + k);
      continue;
    }
    // Con un comando para cada cosa, a cada uno sus specs: Playwright falla si ninguno es de su project.
    const both = anywhere(cfg, 'e2e_cmd') && anywhere(cfg, 'api_test_cmd');
    const rel = related(testFiles(root, cfg, 'e2e-test'), changed, cfg).filter((f) => !UNSAFE_RE.test(f) && (!both || API_RE.test(f) === (key === 'api')));
    const cmds = full ? groups(cfg, k, [], dirs).flatMap((g) => at(g, null)) : groups(cfg, k, rel).flatMap((g) => at(g, g.files));
    if (cmds.length) run.push({ key, cmds, what: full ? 'suite completa' : count(rel.length, 'spec', 'specs') });
    else skip.push(key + ': ningún spec relacionado');
  }

  const lint = groups(cfg, 'lint_cmd', code).flatMap((g) => at(g, g.files));
  if (lint.length) run.push({ key: 'lint', cmds: lint, soft: true });
  return { run: run.filter((s) => s.cmds.length), skip };
}

// ------------------------------------------------------------------ salida
const NOTABLE_RE = /\b(fail(ed|ure|ing)?|errors?|exception|panic|assert\w*|expected|actual|received|not ok|fatal|undefined reference|cannot|traceback)\b|[✗✘×●]|\.\w+[:(]\d+/i;
const PASS_RE = /^\s*([✓✔√]|ok \d|PASS\b|PASSED\b)/;

// Lo útil de un log en rojo: entero si es corto; si no, las líneas de error y el final.
function digest(txt, max) {
  const lines = String(txt).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/)
    .map((l) => l.split('\r').pop().trimEnd()).filter((l) => l.trim() && !PASS_RE.test(l)).map((l) => l.slice(0, 240));
  const n = max || 40;
  if (lines.length <= n) return lines.join('\n');
  const tail = lines.slice(-12);
  const hits = [...new Set(lines.slice(0, -12).filter((l) => NOTABLE_RE.test(l)))].slice(0, n - 13);
  return hits.concat('…', tail).join('\n');
}

// ------------------------------------------------------------------ evidencia
const evidenceFile = (root) => {
  const d = C.gitDir(root);
  return d && path.join(d, 'gdc-verify.json');
};
function load(root) {
  try {
    return JSON.parse(fs.readFileSync(evidenceFile(root), 'utf8')) || {};
  } catch (e) {
    return {};
  }
}
function save(root, all) {
  const f = evidenceFile(root);
  if (!f) return;
  for (const [k, v] of Object.entries(all)) if (!v || !(Date.now() - v.ts < WEEK)) delete all[k];
  if (Object.keys(all).length) fs.writeFileSync(f, JSON.stringify(all), { mode: 0o600 });
  else if (fs.existsSync(f)) fs.unlinkSync(f);
}
const keyOf = (plan, task) => plan.id + '/' + task.id;

// Sin el título: corregirlo no obliga a verificar de nuevo.
function hashOf(root, task, cfg) {
  return crypto.createHash('sha256')
    .update(C.fingerprint(root, Object.assign({}, task, { title: '' })))
    .update(JSON.stringify([KEYS.map((k) => cfg[k] || ''), cfg.modules])).digest('hex');
}
// Por task: { hash, ran, sec } de verify.js y { review: { hash, verdict, errors, warns } } de code-reviewer.
const entry = (root, plan, task) => load(root)[keyOf(plan, task)] || {};
function record(root, plan, task, data) {
  const all = load(root);
  all[keyOf(plan, task)] = Object.assign({}, all[keyOf(plan, task)], data, { ts: Date.now() });
  save(root, all);
}
// Borra lo de verify.js y conserva la revisión: se hace una sola vez por task.
const reset = (root, plan, task) => record(root, plan, task, { hash: undefined, ran: undefined, sec: undefined });
// Sin task: todo lo del plan.
function forget(root, plan, task) {
  const all = load(root);
  for (const k of Object.keys(all)) if (task ? k === keyOf(plan, task) : k.startsWith(plan.id + '/')) delete all[k];
  save(root, all);
}

const CLOSE = { id: 'CIERRE' }; // la revisión de cierre, sobre todo el plan
const hasCode = (files, cfg) => files.some((f) => /^(code|ui)$/.test(P.classify(f, cfg)));

// Última línea de code-reviewer: "VERDICT: T-001 — ship|fix — errors 1 — warns 2"
function parseVerdict(msg) {
  const m = /^\W*VERDICT:\s*(T-\d+|CIERRE)\b[^\n]*?\b(ship|fix)\b([^\n]*)$/m.exec(String(msg || ''));
  if (!m) return null;
  const n = (k) => parseInt((new RegExp(k + '\\D{0,3}(\\d+)', 'i').exec(m[3]) || [])[1], 10) || 0;
  return { task: m[1], verdict: m[2], errors: n('errors?'), warns: n('warns?') };
}
function reviewNote(root, plan, task, cfg) {
  const r = entry(root, plan, task).review;
  if (!r) return 'sin code-review';
  return 'code-review: ' + (r.verdict === 'ship' ? 'ok' : r.errors + (r.errors === 1 ? ' error' : ' errores')) + (r.warns ? ', ' + r.warns + (r.warns === 1 ? ' aviso' : ' avisos') : '') +
    (r.hash !== hashOf(root, task, cfg) ? ' (antes del último cambio)' : '');
}

// ok | docs (no hay nada que correr) | off | none | stale | empty (el proyecto no tiene comandos)
function state(root, plan, task, cfg, files) {
  if (cfg.verify === 'off') return 'off';
  if (files.every((f) => P.classify(f, cfg) === 'doc')) return 'docs';
  const e = entry(root, plan, task);
  if (!e.hash) return 'none';
  if (e.hash !== hashOf(root, task, cfg)) return 'stale';
  return e.ran.length ? 'ok' : 'empty';
}

module.exports = { steps, expand, testStem, related, digest, hashOf, entry, record, reset, forget, state, evidenceFile, CLOSE, hasCode, parseVerdict, reviewNote };
