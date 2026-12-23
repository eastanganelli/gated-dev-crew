#!/usr/bin/env node
// gdc — harness de gated-dev-crew.
//
//   gdc "<tarea>"               planifica y ejecuta (pide OK si el plan es grande o ambiguo)
//   gdc continue                sigue el plan actual
//   gdc approve ["respuestas"]  aprueba un plan en espera (las respuestas van a Decisiones) y sigue
//   gdc retry T-00N ["info"]    reabre un task bloqueado/escalado con info para el dev y sigue
//   gdc status                  estado del plan y lo que necesita el humano
//   gdc archive                 archiva el plan actual (para empezar otro)
//
// Opciones:
//   --backend auto|sdk|cli   sdk = Agent SDK con API key; cli = claude -p con tu login (suscripción). Default auto.
//   --budget-usd N           tope de gasto estimado de esta corrida (default 15; en suscripción es referencia)
//   --yes                    no frenar en el checkpoint del plan (salvo preguntas abiertas del planner)
//   --plan-only              solo planificar
//   --dir <carpeta>          raíz del proyecto (default: repo git de la carpeta actual)
//   --claude <ruta>          ejecutable de Claude Code para el backend cli
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, gitRoot } from '../src/config.mjs';
import { pickBackend } from '../src/backends.mjs';
import { Pipeline, BudgetExceeded } from '../src/pipeline.mjs';
import * as S from '../src/state.mjs';

const argv = process.argv.slice(2);
const VAL = new Set(['--backend', '--budget-usd', '--dir', '--claude']);
const opts = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VAL.has(a)) opts[a.slice(2)] = argv[++i];
  else if (a.startsWith('--')) opts[a.slice(2)] = true;
  else pos.push(a);
}

function help() {
  const src = fs.readFileSync(new URL(import.meta.url), 'utf8');
  console.log(src.split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
}

function statusLine(st) {
  const n = st.tasks.filter((t) => t.status === 'done').length;
  return st.id + ' "' + st.title + '" — ' + st.status + ', ' + n + '/' + st.tasks.length + ' tasks, US$ ' + (st.usage ? st.usage.costUsd.toFixed(2) : '0.00');
}

function report(st) {
  console.log('\n' + statusLine(st));
  for (const t of st.tasks) console.log('  ' + t.id + ' ' + t.status.padEnd(11) + ' ' + t.goal);
  if (st.questions && st.questions.length && st.status === 'awaiting-approval') console.log('Preguntas:\n' + st.questions.map((q) => '  - ' + q).join('\n'));
  if (st.human && st.human.length) console.log('Para el humano:\n' + st.human.map((h) => '  - ' + h).join('\n'));
  if (st.status === 'awaiting-approval') console.log('Para seguir: gdc approve ["respuestas"]');
  for (const t of st.tasks) for (const n of (t.notes || []).slice(-2)) console.log('  nota ' + t.id + ': ' + n);
  if (st.decisions && st.decisions.length) console.log('Decisiones:\n' + st.decisions.map((d) => '  - ' + d).join('\n'));
  if (st.final) console.log('Cierre: seguridad ' + (st.final.scan || '-') + ' · suite ' + (st.final.fullSuite || '-') + ' · docs ' + (st.final.docs || '-'));
}

async function main() {
  if (opts.help || opts.h || (!pos.length && !argv.length)) return help(), 0;
  const root = opts.dir ? path.resolve(opts.dir) : gitRoot(process.cwd());
  if (!root) {
    console.error('gdc: no es un repo git (el harness usa git para controlar qué toca cada agente). Usá --dir o git init.');
    return 2;
  }
  const cfg = loadConfig(root, { backend: opts.backend, claudePath: opts.claude, budgetUsd: opts['budget-usd'] !== undefined ? Number(opts['budget-usd']) : undefined });
  const cmd = pos[0];
  let st = S.load(root);

  if (cmd === 'status') {
    if (!st) return console.log('sin plan'), 0;
    report(st);
    return 0;
  }
  if (cmd === 'archive') {
    if (!st) return console.log('sin plan'), 0;
    S.archive(root, st);
    fs.rmSync(S.paths(root).state);
    console.log('archivado: ' + st.id + ' (.gdc/history.jsonl)');
    return 0;
  }

  const backend = await pickBackend(cfg);
  let request = null;
  if (cmd === 'approve') {
    if (!st || st.status !== 'awaiting-approval') return console.error('gdc: no hay plan esperando aprobación'), 2;
    if (pos[1]) st.decisions.push('humano: ' + pos.slice(1).join(' '));
    st.questions = [];
    st.status = 'running';
  } else if (cmd === 'retry') {
    const t = st && st.tasks.find((x) => x.id === pos[1]);
    if (!t) return console.error('gdc: task no encontrado: ' + pos[1]), 2;
    t.status = 'pending';
    t.cycles = 0;
    t.retryInfo = pos.slice(2).join(' ') || undefined;
    st.human = (st.human || []).filter((h) => !h.startsWith(t.id + ' '));
    st.status = 'running';
    st.final = null;
  } else if (cmd === 'continue') {
    if (!st) return console.error('gdc: no hay plan. Uso: gdc "<tarea>"'), 2;
    if (st.status === 'awaiting-approval') return report(st), 0;
    if (st.status === 'complete') return console.log('plan completo. gdc archive para empezar otro.'), 0;
    if (st.status === 'blocked') return report(st), console.log('Usá gdc retry T-00N "info".'), 1;
  } else {
    request = pos.join(' ').trim();
    if (st && st.status !== 'complete') return console.error('gdc: ya hay un plan sin terminar (' + statusLine(st) + '). gdc continue, o gdc archive.'), 2;
    if (st) S.archive(root, st);
    st = { id: S.newId(root), title: request.slice(0, 60), objective: '', request, status: 'planning', tasks: [], human: [], decisions: [], questions: [], created: new Date().toISOString() };
  }
  st.backend = backend;
  S.save(root, st);

  console.log('[gdc] ' + root + ' · backend ' + backend + ' · tope US$ ' + cfg.budgetUsd);
  const p = new Pipeline(cfg, st, backend);
  p.autoApprove = !!opts.yes;
  try {
    if (request) {
      console.log('▶ planificando');
      await p.plan(request);
    }
    if (!opts['plan-only']) await p.run();
  } catch (e) {
    if (e instanceof BudgetExceeded) {
      console.log('[gdc] ' + e.message + '. Para seguir: gdc continue --budget-usd <N>');
      report(st);
      return 1;
    }
    throw e;
  }
  report(st);
  return st.status === 'complete' || st.status === 'awaiting-approval' ? 0 : 1;
}

main().then((c) => (process.exitCode = c), (e) => {
  console.error('gdc: ' + (e && e.stack ? e.stack : e));
  process.exitCode = 2;
});
