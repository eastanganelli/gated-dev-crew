#!/usr/bin/env node
/*
 * gdc-run.js — ejecuta un plan del Tech Leader fase por fase, cada fase en una sesión nueva
 * de Claude Code (contexto limpio), sin intervención. Usa .gdc/plan.md del proyecto.
 *
 *   node gdc-run.js "<tarea>"      planifica y ejecuta
 *   node gdc-run.js                continúa el plan existente
 *   node gdc-run.js --approve      aprueba un plan en "esperando-ok" y continúa
 *   node gdc-run.js --status       muestra el estado y sale
 *
 * Opciones:
 *   --max-phases N          sesiones como máximo en esta corrida (default 5)
 *   --max-budget-usd X      tope de gasto por sesión, lo controla Claude Code (default 5)
 *   --permission-mode M     default acceptEdits. Los comandos que corren los agentes (tests, build,
 *                           herramientas) tienen que estar permitidos en settings.json
 *                           (permissions.allow) o en el modo elegido: en modo no interactivo
 *                           nadie puede aprobarlos y el agente reporta BLOCKED.
 *   --claude <cmd>          ejecutable de Claude Code (default: claude)
 *   --dir <carpeta>         raíz del proyecto (default: carpeta actual o la que tenga .gdc/)
 *   -- <args…>              argumentos extra para claude
 *
 * Frena solo cuando: el plan queda completo, bloqueado o esperando-ok; una sesión no avanzó nada;
 * claude sale con error; o se alcanza --max-phases. Nunca usa bypassPermissions por su cuenta.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const argv = process.argv.slice(2);
const dd = argv.indexOf('--');
const args = dd >= 0 ? argv.slice(0, dd) : argv;
const extra = dd >= 0 ? argv.slice(dd + 1) : [];
const has = (f) => args.includes(f);
const optVal = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};
const WITH_VALUE = new Set(['--max-phases', '--max-budget-usd', '--permission-mode', '--claude', '--dir']);
const task = args.filter((a, i) => !a.startsWith('--') && !WITH_VALUE.has(args[i - 1])).join(' ').trim();

function findRoot(start) {
  let d = path.resolve(start);
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(path.join(d, '.gdc', 'plan.md'))) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return path.resolve(start);
}
const ROOT = optVal('--dir') ? path.resolve(optVal('--dir')) : findRoot(process.cwd());
const PLAN = path.join(ROOT, '.gdc', 'plan.md');

function readPlan() {
  if (!fs.existsSync(PLAN)) return null;
  const txt = fs.readFileSync(PLAN, 'utf8');
  const field = (k) => ((new RegExp('^' + k + ':\\s*([^#\\n]*)', 'm').exec(txt) || [])[1] || '').trim();
  const tasks = [];
  for (const line of txt.split(/\r?\n/)) {
    const c = line.split('|').map((x) => x.trim());
    if (c.length > 4 && /^T-\d+/.test(c[1])) tasks.push({ id: c[1], fase: c[2], estado: c[3] });
  }
  const hi = txt.search(/^## Para el humano\s*$/m);
  const rest = hi >= 0 ? txt.slice(hi).split(/\r?\n/).slice(1).join('\n') : '';
  const human = (rest.split(/^## /m)[0] || '').trim();
  return {
    txt,
    title: ((/^#\s*Plan\s+(.+)$/m.exec(txt) || [])[1] || '').trim(),
    estado: field('estado'),
    fase: field('fase'),
    tasks,
    done: tasks.filter((t) => t.estado === 'done' || t.estado === 'skipped').length,
    human,
  };
}

const fingerprint = (p) => (p ? [p.estado, p.fase, p.tasks.map((t) => t.id + ':' + t.estado).join(',')].join('|') : 'sin-plan');
const line = (p) => (p ? p.title + ' — ' + p.estado + (p.fase ? ', fase ' + p.fase : '') + ', ' + p.done + '/' + p.tasks.length + ' tasks' : 'sin plan');

function runClaude(prompt) {
  const cmd = optVal('--claude', 'claude');
  const cargs = ['-p', '--agent', 'tech-leader',
    '--permission-mode', optVal('--permission-mode', 'acceptEdits'),
    '--max-budget-usd', String(optVal('--max-budget-usd', '5'))].concat(extra);
  // El pedido va por stdin: evita problemas de comillas con el shell de Windows (.cmd de npm).
  const r = spawnSync(cmd, cargs, {
    cwd: ROOT,
    input: prompt,
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
    encoding: 'utf8',
  });
  if (r.error) return { ok: false, why: 'no se pudo ejecutar ' + cmd + ' (' + r.error.code + ')' };
  return { ok: r.status === 0, why: 'claude salió con código ' + r.status };
}

function main() {
  if (has('--help') || has('-h')) {
    process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  let plan = readPlan();
  if (has('--status')) {
    console.log(line(plan));
    if (plan && plan.human) console.log('Para el humano:\n' + plan.human);
    return 0;
  }
  if (has('--approve')) {
    if (!plan || !/esperando-ok/.test(plan.estado)) {
      console.error('No hay un plan esperando aprobación en ' + PLAN);
      return 2;
    }
    fs.writeFileSync(PLAN, plan.txt.replace(/^estado:\s*esperando-ok/m, 'estado: en-curso'));
    console.log('Plan aprobado.');
    plan = readPlan();
  }
  if (task && plan && !/completo/.test(plan.estado)) {
    console.error('Ya hay un plan sin terminar: ' + line(plan) + '\nContinualo (sin tarea) o archivá .gdc/plan.md antes de empezar otro.');
    return 2;
  }
  if (!task && !plan) {
    console.error('No hay plan en ' + PLAN + '. Uso: node gdc-run.js "<tarea>"');
    return 2;
  }

  const max = parseInt(optVal('--max-phases', '5'), 10) || 5;
  let prompt = task ? task + '\n\n(modo desatendido)' : 'continuar (modo desatendido)';
  for (let i = 1; i <= max; i++) {
    const before = fingerprint(plan);
    console.log('\n[gdc-run] sesión ' + i + '/' + max + ' — ' + (task && i === 1 ? 'planificar: ' + task : line(plan)));
    const r = runClaude(prompt);
    plan = readPlan();
    if (!r.ok) {
      console.log('[gdc-run] frenado: ' + r.why + '. Estado: ' + line(plan));
      return 1;
    }
    if (!plan) {
      console.log('[gdc-run] frenado: la sesión terminó sin crear .gdc/plan.md.');
      return 1;
    }
    if (/completo/.test(plan.estado)) {
      console.log('[gdc-run] listo: ' + line(plan));
      return 0;
    }
    if (/esperando-ok/.test(plan.estado)) {
      console.log('[gdc-run] el plan necesita tu OK: revisá .gdc/plan.md y corré  node gdc-run.js --approve');
      return 0;
    }
    if (/bloqueado/.test(plan.estado)) {
      console.log('[gdc-run] bloqueado: ' + line(plan) + (plan.human ? '\nPara el humano:\n' + plan.human : ''));
      return 1;
    }
    if (fingerprint(plan) === before) {
      console.log('[gdc-run] frenado: la sesión no avanzó el plan (¿permisos denegados?). ' + line(plan));
      return 1;
    }
    prompt = 'continuar (modo desatendido)';
  }
  console.log('[gdc-run] alcanzado --max-phases ' + max + '. Para seguir, corré de nuevo. ' + line(plan));
  return 0;
}

process.exitCode = main();
