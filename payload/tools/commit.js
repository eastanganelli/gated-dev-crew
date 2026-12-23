#!/usr/bin/env node
/*
 * commit.js — único camino para que el equipo commitee. Un task del plan = un commit.
 *
 *   node commit.js T-001 [--why "<por qué, 1-3 líneas>"]
 *   node commit.js T-001 --check      muestra qué pasaría, sin commitear
 *   node commit.js --lint "<título>"  valida un título (Conventional Commits)
 *
 * Con commit_policy: gated (default)
 *   cambio chico              → commitea con la identidad del agente (agent_name / agent_email)
 *   cambio grande o crítico   → REVIEW: frena hasta que el humano apruebe en el chat ("aprobar T-001");
 *                               recién ahí commitea con el nombre y correo del humano (git config)
 * Con commit_policy: human-only → no commitea: imprime el mensaje sugerido.
 * Desde la terminal del humano (sin GDC_AGENT) commitea directo con su identidad.
 *
 * "Grande" lo decide el código, no el modelo: review_max_lines, review_max_files, review_globs, task
 * sensible/difícil, API pública, breaking change, archivos borrados o con cambios previos del humano.
 * Nunca hace push. El task commiteado se borra de .gdc/plan.json.
 *
 * Salida: una línea (OK | REVIEW | SUGERIDO | ERROR). Exit: 0 ok · 3 espera al humano · 2 error.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const L = require('./lib/plan');
const C = require('./lib/commit');
const M = require('./lib/commit-msg');

const args = process.argv.slice(2);
const opt = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};

function out(code, msg) {
  (code === 2 ? process.stderr : process.stdout).write(msg + '\n');
  return code;
}

function main() {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    return out(0, fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
  }
  if (args.includes('--lint')) {
    const e = M.lintTitle(opt('--lint'));
    return e.length ? out(2, 'ERROR: ' + e.join('; ')) : out(0, 'ok');
  }
  const id = args.find((a) => /^T-\d+$/.test(a));
  if (!id) return out(2, 'ERROR: falta el task (T-00N)');
  const root = P.projectRoot(process.cwd());
  const plan = L.load(root);
  if (!plan) return out(2, 'ERROR: no hay .gdc/plan.json');
  const t = L.find(plan, id);
  if (!t) return out(2, 'ERROR: ' + id + (plan.closed.includes(id) ? ' ya está cerrado' : ' no está en el plan'));
  if (t.status !== 'done' && t.status !== 'review') return out(2, 'ERROR: ' + id + ' está en ' + (t.status || 'todo') + '; primero: plan.js set ' + id + ' done changed=<rutas>');

  const cfg = P.loadConfig(root);
  const why = opt('--why') || t.why || '';
  const bad = M.lintTitle(t.title);
  if (/^[^:]*!:/.test(t.title) && !why) bad.push('breaking change: agregar --why "<qué se rompe>"');
  if (bad.length) return out(2, 'ERROR: título de ' + id + ': ' + bad.join('; '));
  for (const p of L.taskPaths(t)) {
    const abs = path.resolve(root, p);
    if (P.toRel(root, abs).startsWith('..') || path.isAbsolute(p)) return out(2, 'ERROR: ruta fuera del proyecto: ' + p);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return out(2, 'ERROR: ' + p + ' es una carpeta; listar archivos');
  }
  const a = C.assess(root, t, cfg);
  const stat = '+' + a.added + '/-' + a.removed + ' en ' + a.files.length + ': ' + a.files.slice(0, 8).join(', ') + (a.files.length > 8 ? '…' : '');
  const refs = plan.id + '/' + id;
  const save = (msg) => {
    const phase = L.fold(plan, t);
    try { fs.unlinkSync(path.join(root, '.gdc', 'changes', id + '.json')); } catch (e) { /* no había */ }
    L.save(root, plan);
    return out(0, msg + (phase ? '\n' + phase : ''));
  };
  if (!a.files.length) {
    if (args.includes('--check')) return out(0, 'VACIO ' + id);
    return save('OK ' + id + ' sin cambios que commitear');
  }

  const human = !C.inAgent();
  if (cfg.commit_policy === 'human-only' && !human) {
    if (args.includes('--check')) return out(0, 'SUGERIDO ' + id + ' — ' + stat);
    plan.commits.push(t.title + ' — ' + a.files.join(', '));
    return save('SUGERIDO ' + id + ': ' + t.title + ' — ' + stat);
  }
  const appr = human ? 'ok' : C.approval(root, plan, t);
  if (args.includes('--check')) return out(0, (a.reasons.length ? 'REVIEW ' : 'CHICO ') + id + ' — ' + stat + (a.reasons.length ? ' — ' + a.reasons.join('; ') : ''));
  if (a.reasons.length && appr !== 'ok') {
    if (t.status !== 'review' || (why && why !== t.why)) {
      t.status = 'review';
      if (why) t.why = why;
      L.save(root, plan);
    }
    return out(3, 'REVIEW ' + id + ' ' + t.title + ' — ' + a.reasons.join('; ') + ' — ' + stat +
      (appr === 'stale' ? ' — cambió después del OK: pedirlo de nuevo' : '') +
      '\nFrenar y mostrar esto al humano. Aprueba escribiendo en el chat: aprobar ' + id);
  }
  // Aprobado (o desde su terminal) → el commit es del humano. Chico → del agente.
  const asHuman = appr === 'ok';
  const who = asHuman ? C.humanIdentity(root) : C.agentIdentity(cfg);
  if (!who) return out(2, 'ERROR: falta user.name / user.email en git config; lo configura el humano');
  const r = C.commit(root, a.files, M.build({ title: t.title, why, refs }), who);
  if (!r.ok) return out(2, 'ERROR: git: ' + r.why);
  C.consume(root, plan, t);
  return save('OK ' + id + ' ' + r.sha + ' ' + t.title + ' — ' + who.name + ' <' + who.email + '>');
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
}
