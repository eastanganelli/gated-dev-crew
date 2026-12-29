'use strict';
/*
 * plan.js (lib) — estado del plan en .gdc/plan.json. Compacto, para Claude y las tools: un task por
 * línea, solo lo abierto. Un task commiteado se borra del plan (queda en el historial de git).
 */
const fs = require('fs');
const path = require('path');
const M = require('./commit-msg');
const { isManifest } = require('./scan');

const STATUS = ['todo', 'doing', 'done', 'review', 'blocked'];
const LEVELS = ['low', 'std', 'hard', 'max'];
const SURFACES = ['none', 'ui', 'api', 'both'];

const file = (root) => path.join(root, '.gdc', 'plan.json');
const lastFile = (root) => path.join(root, '.gdc', 'last.json');

// Raíz del proyecto con plan, subiendo desde `start`. null si no hay.
function findRoot(start) {
  let d = path.resolve(start || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(file(d))) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

function load(root) {
  let txt;
  try {
    txt = fs.readFileSync(file(root), 'utf8');
  } catch (e) {
    return null;
  }
  let p;
  try {
    p = JSON.parse(txt.replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Error('.gdc/plan.json: JSON inválido (' + e.message + ')');
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('.gdc/plan.json: se esperaba un objeto');
  for (const k of ['tasks', 'notes', 'human', 'closed', 'touched', 'api', 'commits', 'reviewed']) if (!Array.isArray(p[k])) p[k] = [];
  return p;
}

// Una línea por campo y por task; los campos vacíos no se escriben.
function stringify(p) {
  const keep = (v) => !(v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length));
  const slim = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => k === 'pre' || keep(v)));
  const rows = [];
  for (const [k, v] of Object.entries(p)) {
    if (k === 'tasks' || !keep(v)) continue;
    rows.push(JSON.stringify(k) + ':' + JSON.stringify(v));
  }
  rows.push('"tasks":[' + (p.tasks.length ? '\n' + p.tasks.map((t) => JSON.stringify(slim(t))).join(',\n') + '\n' : '') + ']');
  return '{' + rows.join(',\n') + '}\n';
}

function save(root, p) {
  const f = file(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, stringify(p));
  fs.renameSync(tmp, f);
}

// Errores de forma. Lista vacía = plan válido.
function validate(p) {
  const out = [];
  const ids = new Set();
  for (const t of p.tasks) {
    const id = t && t.id;
    if (!/^T-\d{3,}$/.test(String(id))) {
      out.push('id inválido: ' + id);
      continue;
    }
    if (ids.has(id) || p.closed.includes(id)) out.push(id + ': id repetido');
    ids.add(id);
    for (const e of M.lintTitle(t.title)) out.push(id + ' title: ' + e);
    if (t.status && !STATUS.includes(t.status)) out.push(id + ' status: ' + STATUS.join('|'));
    if (t.level && !LEVELS.includes(t.level)) out.push(id + ' level: ' + LEVELS.join('|'));
    if (t.surface && !SURFACES.includes(t.surface)) out.push(id + ' surface: ' + SURFACES.join('|'));
    if (t.phase !== undefined && !(Number.isInteger(t.phase) && t.phase > 0)) out.push(id + ' phase: entero ≥1');
    for (const k of ['files', 'accept', 'changed', 'deps']) if (t[k] !== undefined && !Array.isArray(t[k])) out.push(id + ' ' + k + ': tiene que ser una lista');
  }
  for (const t of p.tasks) {
    for (const d of Array.isArray(t.deps) ? t.deps : []) {
      const dep = p.tasks.find((x) => x.id === d);
      if (d === t.id) out.push(t.id + ' deps: se nombra a sí mismo');
      else if (!dep && !p.closed.includes(d)) out.push(t.id + ' deps: ' + d + ' no está en el plan');
      else if (dep && phaseOf(dep) > phaseOf(t)) out.push(t.id + ' deps: ' + d + ' es de una fase posterior');
    }
  }
  const loop = cycle(p);
  if (loop) out.push('deps en círculo: ' + loop.join(' → '));
  return out;
}

function cycle(p) {
  const seen = new Map(); // 1 en curso, 2 listo
  const walk = (id, trail) => {
    if (seen.get(id) === 2) return null;
    if (seen.get(id) === 1) return trail.slice(trail.indexOf(id)).concat(id);
    seen.set(id, 1);
    const t = p.tasks.find((x) => x.id === id);
    for (const d of (t && Array.isArray(t.deps) && t.deps) || []) {
      const c = walk(d, trail.concat(id));
      if (c) return c;
    }
    seen.set(id, 2);
    return null;
  };
  for (const t of p.tasks) {
    const c = walk(t.id, []);
    if (c) return c;
  }
  return null;
}

const stripRange = (s) => String(s).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(?:-\d+)?$/, '');
// Archivos del task: lo que se tocó de verdad; sin eso, lo planeado.
const taskPaths = (t) => [...new Set((t.changed && t.changed.length ? t.changed : t.files || []).map(stripRange).filter(Boolean))];

const find = (p, id) => p.tasks.find((t) => t.id === id);
const isOpen = (t) => t.status !== 'blocked';
const isTodo = (t) => !t.status || t.status === 'todo';
const inFlight = (t) => t.status === 'doing' || t.status === 'done' || t.status === 'review';
const phaseOf = (t) => t.phase || 1;

// ------------------------------------------------------------------ trabajo en paralelo
const pendingDeps = (p, t) => (t.deps || []).filter((d) => !p.closed.includes(d));
// Todo lo que el task toca o va a tocar.
const claimed = (t) => new Set((t.files || []).concat(t.changed || []).map(stripRange).filter(Boolean));
// 'src/x/' y 'src/x/**' son la carpeta src/x; '.' es todo el repo ('').
const area = (f) => f.replace(/(^|\/)[^/]*\*.*$/, '').replace(/\/+$/, '').replace(/^\.$/, '');
const inside = (f, dir) => dir === '' || f === dir || f.startsWith(dir + '/');
const overlap = (a, b) => inside(area(a), area(b)) || inside(area(b), area(a));
// El task tiene ese archivo, o una carpeta que lo contiene.
const covers = (t, rel) => [...claimed(t)].some((f) => inside(rel, area(f)));
// Por qué el task `a` no puede ir a la vez que `b`. '' = puede.
function conflict(a, b) {
  const fa = claimed(a);
  const fb = claimed(b);
  for (const f of fa) {
    const g = [...fb].find((x) => overlap(f, x));
    if (g) return 'comparte ' + f + (g === f ? '' : ' (' + g + ')') + ' con ' + b.id;
  }
  if (!fa.size || !fb.size) return 'sin files: no se sabe si choca con ' + b.id;
  // Cambiar dependencias reinstala paquetes: afecta a todos los que estén trabajando.
  const ma = [...fa].find(isManifest);
  const mb = [...fb].find(isManifest);
  return ma ? 'cambia dependencias (' + ma + '): va solo' : mb ? b.id + ' cambia dependencias (' + mb + ')' : '';
}
// Qué se puede lanzar ahora en la fase actual y qué espera, con su motivo.
function schedule(p, max) {
  const cur = openPhase(p);
  const busy = p.tasks.filter(inFlight);
  const now = [];
  const hold = [];
  for (const t of p.tasks.filter(isTodo)) {
    if (phaseOf(t) > cur) continue;
    const deps = pendingDeps(p, t);
    const other = busy.concat(now).map((o) => [o, conflict(t, o)]).find(([, why]) => why);
    if (deps.length) hold.push({ t, why: 'depende de ' + deps.join(', ') });
    else if (other) hold.push({ t, why: other[1] });
    else if (busy.filter((x) => x.status !== 'review').length + now.length >= max) hold.push({ t, why: 'sin lugar (parallel_max ' + max + ')' });
    else now.push(t);
  }
  return { now, hold };
}
// Tandas previstas si todo sale bien: para mostrar el plan.
function waves(p, max) {
  const sim = { tasks: p.tasks.filter((t) => t.status !== 'blocked').map((t) => Object.assign({}, t, { status: 'todo' })), closed: p.closed.slice() };
  const out = [];
  while (sim.tasks.length && out.length < 200) {
    const { now } = schedule(sim, max);
    if (!now.length) break;
    out.push(now.map((t) => t.id));
    sim.closed.push(...now.map((t) => t.id));
    sim.tasks = sim.tasks.filter((t) => !now.includes(t));
  }
  return out;
}

// Tasks más grandes de lo que un agente puede cerrar en una corrida.
const MAX_FILES = 5;
function oversized(root, p) {
  const isDir = (f) => {
    if (/\/$|\*/.test(f) || area(f) === '') return true;
    try { return fs.statSync(path.join(root, f)).isDirectory(); } catch (e) { return false; }
  };
  return p.tasks.filter(isTodo).map((t) => {
    const l = [...new Set((t.files || []).map(stripRange).filter(Boolean))];
    const dirs = l.filter(isDir);
    const why = [dirs.length ? 'declara carpetas (' + dirs.join(', ') + ')' : '', l.length > MAX_FILES ? 'declara ' + l.length + ' archivos' : ''].filter(Boolean);
    return why.length ? t.id + ' ' + why.join(' y ') + ': partirlo en tasks de hasta ' + MAX_FILES + ' archivos, nombrados uno por uno' : '';
  }).filter(Boolean);
}

// Tasks que una nota nombra, si ya no queda ninguno abierto. [] = la nota sigue vigente.
function staleRefs(p, note) {
  const ids = [...new Set(String(note).match(/\bT-\d{3,}\b/g) || [])];
  return ids.some((id) => find(p, id)) ? [] : ids;
}

// Fase del trabajo que queda (los bloqueados no cuentan).
const openPhase = (p) => {
  const l = p.tasks.filter(isOpen).map(phaseOf);
  return l.length ? Math.min(...l) : Math.max(1, ...p.tasks.map(phaseOf));
};
const canAdvance = (p) => p.tasks.some((t) => t.status === 'doing' || t.status === 'done') || schedule(p, 1).now.length > 0;

// running | waiting | review | blocked | closing
function state(p) {
  if (p.wait) return 'waiting';
  if (!p.tasks.length) return 'closing';
  if (canAdvance(p)) return 'running'; // un commit en review o un bloqueo no frenan a los que no dependen de él
  return p.tasks.some((t) => t.status === 'review') ? 'review' : 'blocked';
}

function summary(p) {
  const total = p.closed.length + p.tasks.length;
  return p.id + ' "' + (p.title || '') + '" ' + state(p) + ' fase ' + (p.phase || 1) + '/' + (p.phases || 1) + ' · ' + p.closed.length + '/' + total;
}

// Saca del plan un task terminado y avanza la fase. Devuelve la línea de fase o ''.
function fold(p, t) {
  p.closed.push(t.id);
  p.touched = [...new Set(p.touched.concat(taskPaths(t)))];
  if (t.api) p.api.push(t.title);
  p.tasks = p.tasks.filter((x) => x !== t);
  const cur = p.phase || 1;
  if (p.tasks.some(isOpen) && openPhase(p) > cur) {
    p.phase = openPhase(p);
    return 'FASE ' + cur + '/' + (p.phases || cur) + ' CERRADA';
  }
  return p.tasks.length ? '' : 'SIN TASKS: hacer el cierre del plan';
}

module.exports = { STATUS, LEVELS, SURFACES, file, lastFile, findRoot, load, save, stringify, validate, stripRange, taskPaths, find, inFlight, claimed, covers, oversized, staleRefs, pendingDeps, conflict, schedule, waves, openPhase, phaseOf, state, summary, fold };
