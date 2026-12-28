#!/usr/bin/env node
/*
 * gdc-run.js — ejecuta un plan del Tech Leader fase por fase, cada fase en una sesión nueva
 * de Claude Code (contexto limpio), sin intervención. Usa .gdc/plan.json del proyecto.
 *
 *   node gdc-run.js "<tarea>"      planifica y ejecuta
 *   node gdc-run.js                continúa el plan existente
 *   node gdc-run.js --approve      aprueba lo que esté esperando (el plan, o commits en review:
 *                                  los hace con tu nombre y correo) y continúa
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
 * Frena solo cuando: el plan queda completo, bloqueado, esperando OK o con un commit en review; una sesión no avanzó nada;
 * claude sale con error; o se alcanza --max-phases. Nunca usa bypassPermissions por su cuenta.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./lib/project');
const L = require('./lib/plan');
const C = require('./lib/commit');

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

const ROOT = optVal('--dir') ? path.resolve(optVal('--dir')) : P.projectRoot(process.cwd());

const readPlan = () => L.load(ROOT);
const readLast = () => {
  try {
    return JSON.parse(fs.readFileSync(L.lastFile(ROOT), 'utf8'));
  } catch (e) {
    return null;
  }
};
const fingerprint = (p) => (p ? JSON.stringify([L.state(p), p.phase, p.closed, p.tasks.map((t) => t.id + ':' + t.status)]) : 'sin-plan');
const line = (p) => (p ? L.summary(p) : 'sin plan');
function pending(p) {
  const l = [];
  for (const t of p.tasks) {
    if (t.status === 'review') l.push('REVIEW ' + t.id + ' ' + t.title + ' — ' + L.taskPaths(t).join(', '));
    if (t.status === 'blocked') l.push('BLOQUEADO ' + t.id + ' ' + t.title + (t.why ? ' — ' + t.why : ''));
  }
  l.push(...(p.commits || []).map((c) => 'commit sugerido: ' + c), ...(p.human || []));
  return l.length ? '\nPara vos:\n- ' + l.join('\n- ') : '';
}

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
    // Claude Code corta a los 10 min lo que siga en segundo plano: un task largo quedaría por la mitad.
    env: Object.assign({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '3600000' }, process.env, { GDC_UNATTENDED: '1' }),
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
    console.log(line(plan) + (plan ? pending(plan) : ''));
    return 0;
  }
  if (has('--approve')) {
    if (C.inAgent()) {
      console.error('--approve lo corre el humano en su terminal, no un agente.');
      return 2;
    }
    const review = plan ? plan.tasks.filter((t) => t.status === 'review') : [];
    if (!plan || !(plan.wait || review.length)) {
      console.error('No hay nada esperando aprobación en ' + ROOT);
      return 2;
    }
    if (plan.wait) {
      plan.wait = false;
      L.save(ROOT, plan);
      console.log('Plan aprobado.');
    }
    for (const t of review) {
      const r = spawnSync(process.execPath, [path.join(__dirname, 'commit.js'), t.id], { cwd: ROOT, stdio: 'inherit' });
      if (r.status !== 0) return 1;
    }
    plan = readPlan();
  }
  if (task && plan) {
    console.error('Ya hay un plan sin terminar: ' + line(plan) + '\nContinualo (sin tarea) o descartá sus tasks (plan.js drop) y cerralo antes de empezar otro.');
    return 2;
  }
  if (!task && !plan) {
    console.error('No hay plan en ' + ROOT + '. Uso: node gdc-run.js "<tarea>"');
    return 2;
  }

  const missing = P.unknown(P.loadConfig(ROOT));
  if (missing.length) {
    console.error('Falta contar qué es el proyecto (' + missing.join(', ') + ') y acá no hay a quién preguntarle. Primero, en Claude Code: /gdc-init');
    return 2;
  }

  const max = parseInt(optVal('--max-phases', '5'), 10) || 5;
  const lastBefore = JSON.stringify(readLast());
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
      // Un plan terminado se borra; last.json dice si se cerró en esta corrida.
      const last = readLast();
      if (last && JSON.stringify(last) !== lastBefore) {
        console.log('[gdc-run] listo: ' + last.id + ' "' + last.title + '", ' + last.tasks + ' tasks' + pending({ tasks: [], commits: last.commits, human: last.human }));
        return 0;
      }
      console.log('[gdc-run] frenado: la sesión terminó sin crear .gdc/plan.json.');
      return 1;
    }
    const st = L.state(plan);
    if (st === 'waiting' || st === 'review') {
      console.log('[gdc-run] necesita tu OK: ' + line(plan) + pending(plan) + '\nRevisá con git diff y corré:  node gdc-run.js --approve');
      return 0;
    }
    if (st === 'blocked') {
      console.log('[gdc-run] bloqueado: ' + line(plan) + pending(plan));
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
