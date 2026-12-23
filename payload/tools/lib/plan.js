'use strict';
/*
 * plan.js (lib) — estado del plan en .gdc/plan.json. Compacto, para Claude y las tools: un task por
 * línea, solo lo abierto. Un task commiteado se borra del plan (queda en el historial de git).
 */
const fs = require('fs');
const path = require('path');
const M = require('./commit-msg');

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
  for (const k of ['tasks', 'notes', 'human', 'closed', 'touched', 'api', 'commits']) if (!Array.isArray(p[k])) p[k] = [];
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
    for (const k of ['files', 'accept', 'changed']) if (t[k] !== undefined && !Array.isArray(t[k])) out.push(id + ' ' + k + ': tiene que ser una lista');
  }
  return out;
}

const stripRange = (s) => String(s).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(?:-\d+)?$/, '');
// Archivos del task: lo que se tocó de verdad; sin eso, lo planeado.
const taskPaths = (t) => [...new Set((t.changed && t.changed.length ? t.changed : t.files || []).map(stripRange).filter(Boolean))];

const find = (p, id) => p.tasks.find((t) => t.id === id);
const isOpen = (t) => t.status !== 'blocked';
const nextTask = (p) => p.tasks.find((t) => t.status === 'doing' || t.status === 'done' || t.status === 'review') || p.tasks.find((t) => !t.status || t.status === 'todo');
const phaseOf = (t) => t.phase || 1;

// running | waiting | review | blocked | closing
function state(p) {
  if (p.wait) return 'waiting';
  if (!p.tasks.length) return 'closing';
  if (p.tasks.some((t) => t.status === 'review')) return 'review';
  return p.tasks.some(isOpen) ? 'running' : 'blocked';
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
  const nx = nextTask(p);
  const cur = p.phase || 1;
  if (nx && phaseOf(nx) > cur) {
    p.phase = phaseOf(nx);
    return 'FASE ' + cur + '/' + (p.phases || cur) + ' CERRADA';
  }
  return p.tasks.length ? '' : 'SIN TASKS: hacer el cierre del plan';
}

module.exports = { STATUS, LEVELS, SURFACES, file, lastFile, findRoot, load, save, stringify, validate, stripRange, taskPaths, find, nextTask, phaseOf, state, summary, fold };
