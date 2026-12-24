#!/usr/bin/env node
/*
 * bench/run.js — mide al equipo completo sobre tareas fijas: si lo hizo bien, cuánto costó y cuánto tardó.
 *
 *   node bench/run.js                            muestra qué correría y el tope de gasto, sin correr nada
 *   node bench/run.js --go                       corre todas las tareas con tu copia de trabajo
 *   node bench/run.js --go --ref HEAD --ref .    compara la última versión commiteada con la actual
 *   node bench/run.js --go --tasks cupones,refactor --reps 3
 *   node bench/run.js --self-check               comprueba el benchmark mismo, sin modelo ni gasto
 *   node bench/run.js --report <archivo.json>    vuelve a mostrar un resultado
 *
 * Opciones:
 *   --tasks a,b          solo esas (default: todas)
 *   --ref <ref>          versión a medir: rama, tag, commit o "." (tu copia). Repetible (default ".")
 *   --reps N             repeticiones de cada tarea (default 1). Con 1 hay mucho ruido; 3 ya sirve para comparar
 *   --budget-usd X       tope por sesión de Claude Code (default 3)
 *   --total-usd X        no empieza otra tarea si ya se gastó esto (default 25)
 *   --timeout-min N      tope por tarea (default 40)
 *   --claude <cmd>       ejecutable de Claude Code (default claude)
 *   --keep               no borra los proyectos de prueba
 *
 * Usa tu Claude Code y consume tu plan o tu API key. Cada tarea corre en una carpeta temporal con el equipo
 * instalado adentro: no toca tu ~/.claude ni tus proyectos. El benchmark hace de humano y aprueba los planes
 * y commits que lo pidan. Los resultados quedan en bench/results/.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const B = require('./lib');
const TASKS = require('./tasks');
const M = require(path.join(B.TOOLS, 'lib', 'commit-msg'));

const MAX_APPROVALS = 6;

function plan(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '.gdc', 'plan.json'), 'utf8'));
  } catch (e) {
    return null;
  }
}
const needsHuman = (p) => !!p && (p.wait || (p.tasks || []).some((t) => t.status === 'review'));

// Cuánto se solaparon los agentes: tiempo de trabajo sumado / tiempo con al menos uno trabajando, y el pico.
function overlap(log) {
  const iv = log.filter((e) => e.started && e.ts).map((e) => [Date.parse(e.started), Date.parse(e.ts)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  if (!iv.length) return null;
  let busy = 0;
  let end = 0;
  for (const [a, b] of iv) {
    busy += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  const ev = iv.flatMap(([a, b]) => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let n = 0;
  let peak = 0;
  for (const [, d] of ev) peak = Math.max(peak, (n += d));
  return { ratio: +(iv.reduce((s, [a, b]) => s + b - a, 0) / busy).toFixed(2), peak };
}

async function runTask(task, root, o) {
  const dir = B.project(task.setup);
  const target = B.install(root, dir);
  const base = B.git(dir, 'rev-parse', 'HEAD').trim();
  const testsBefore = B.countTests(dir);
  // Los comandos del proyecto de prueba, permitidos de antemano: en modo no interactivo nadie contesta.
  const settings = dir + '-settings.json';
  fs.writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Bash(node *)', 'Bash(npm test *)', 'Bash(cd *)'] }, env: { GDC_AGENT: '1' } }));
  const gdc = [path.join(target, 'tools', 'gdc-run.js')];
  const tail = ['--dir', dir, '--claude', o.claude, '--max-budget-usd', String(o['budget-usd']), '--max-phases', '6', '--', '--output-format', 'json', '--setting-sources', 'project,local', '--settings', settings];
  const t0 = Date.now();
  const left = () => Math.max(1, o['timeout-min'] - (Date.now() - t0) / 60000);
  const sessions = [];
  let approvals = 0;
  let r = await B.run(process.execPath, gdc.concat(task.prompt, tail), { cwd: dir, timeoutMin: left() });
  sessions.push(...B.results(r.out));
  while (needsHuman(plan(dir)) && approvals < MAX_APPROVALS && !/\ntimeout$/.test(r.err)) {
    approvals++;
    r = await B.run(process.execPath, gdc.concat('--approve', tail), { cwd: dir, timeoutMin: left() });
    sessions.push(...B.results(r.out));
  }
  const ms = Date.now() - t0;

  const logFile = path.join(target, 'tools', 'usage-log.jsonl');
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const usage = log.length ? JSON.parse(B.sh(dir, process.execPath, [path.join(B.TOOLS, 'usage-report.js'), '--log', logFile, '--json']).stdout || '{}').rows || [] : [];
  const agents = {};
  for (const e of log) agents[e.agent_type] = (agents[e.agent_type] || 0) + 1;
  const sum = (k) => usage.reduce((s, x) => s + (x[k] || 0), 0);

  const checks = B.check(dir, 'task', task.id);
  const files = B.git(dir, 'diff', '--name-only', base, '--').split('\n').filter(Boolean);
  const titles = B.git(dir, 'log', '--format=%s', base + '..HEAD').split('\n').filter(Boolean);
  const p = plan(dir);
  const dirty = B.git(dir, 'status', '--porcelain').split('\n').filter((l) => l && !/\.gdc\//.test(l)).map((l) => l.slice(3));
  const newTests = B.countTests(dir) - testsBefore;
  const out = {
    checks,
    green: B.testsPass(dir),
    closed: !p && !dirty.length,
    usd: sessions.length ? +sessions.reduce((s, x) => s + (x.total_cost_usd || 0), 0).toFixed(4) : null,
    min: +(ms / 60000).toFixed(1),
    turns: sessions.reduce((s, x) => s + (x.num_turns || 0), 0),
    output: sum('output'), cache_read: sum('cache_read'), input: sum('input') + sum('cache_write'),
    agents, debugger: agents.debugger || 0, approvals, overlap: overlap(log),
    commits: titles.length, badTitles: titles.filter((t) => M.lintTitle(t).length),
    newTests, extraTests: task.expect.newTests !== undefined ? Math.max(0, newTests - task.expect.newTests) : 0,
    strayFiles: files.concat(dirty).filter((f) => !task.expect.files.some((a) => (a.endsWith('/') ? f.startsWith(a) : f === a))),
    denied: sessions.reduce((s, x) => s + (x.permission_denials || []).length, 0),
    left: p ? (p.tasks || []).map((t) => t.id + ':' + t.status).join(' ') : '',
    dirty,
  };
  out.ok = checks.every((c) => c.ok) && out.green && out.closed;
  if (!out.ok || !sessions.length) out.log = (r.out.split('\n').filter((l) => !l.startsWith('{')).join('\n') + '\n' + r.err).trim().slice(-1500);
  if (o.keep) out.dir = dir;
  B.drop(dir, o.keep);
  fs.rmSync(settings, { force: true });
  return out;
}

function report(data) {
  const refs = [...new Set(data.runs.map((r) => r.ref))];
  const avg = (l, f) => l.reduce((s, x) => s + (f(x) || 0), 0) / (l.length || 1);
  const cells = (l, peakWanted) => [
    l.filter((x) => x.ok).length + '/' + l.length,
    l.reduce((s, x) => s + x.checks.filter((c) => c.ok).length, 0) + '/' + l.reduce((s, x) => s + x.checks.length, 0),
    l.some((x) => x.usd === null) ? '?' : avg(l, (x) => x.usd).toFixed(2),
    avg(l, (x) => x.min).toFixed(1),
    Math.round(avg(l, (x) => x.output) / 1000) + 'k',
    avg(l, (x) => Object.values(x.agents).reduce((a, b) => a + b, 0)).toFixed(1),
    avg(l, (x) => x.debugger).toFixed(1),
    l.some((x) => x.overlap) ? Math.max(...l.map((x) => (x.overlap ? x.overlap.peak : 0))) + (peakWanted ? '/' + peakWanted : '') : '—',
  ];
  const rows = [];
  for (const id of [...new Set(data.runs.map((r) => r.task))]) {
    for (const ref of refs) {
      const l = data.runs.filter((r) => r.task === id && r.ref === ref).map((r) => r.result);
      if (l.length) rows.push([id + (refs.length > 1 ? ' [' + ref + ']' : '')].concat(cells(l, TASKS.find((t) => t.id === id).expect.parallel)));
    }
  }
  for (const ref of refs) rows.push(['TOTAL' + (refs.length > 1 ? ' [' + ref + ']' : '')].concat(cells(data.runs.filter((r) => r.ref === ref).map((r) => r.result))));
  console.log('\n' + B.table(['tarea', 'bien', 'chequeos', 'USD', 'min', 'output', 'agentes', 'debugger', 'a la vez'], rows));
  console.log('\nUSD, min, output, agentes y debugger: promedio por corrida. "a la vez": pico de agentes / los que la tarea permite.');
  const notes = [];
  for (const r of data.runs) {
    const x = r.result;
    const n = [];
    for (const c of x.checks.filter((k) => !k.ok)) n.push('falla "' + c.name + '": ' + c.why);
    if (!x.green) n.push('quedó con build o tests en rojo');
    if (x.left) n.push('plan sin terminar: ' + x.left);
    if (x.dirty.length) n.push('sin commitear: ' + x.dirty.join(', '));
    if (x.strayFiles.length) n.push('tocó de más: ' + [...new Set(x.strayFiles)].join(', '));
    if (x.extraTests) n.push(x.extraTests + ' tests que no hacían falta');
    if (x.badTitles.length) n.push('títulos fuera del estándar: ' + x.badTitles.join(' | '));
    if (x.denied) n.push(x.denied + ' comandos sin permiso');
    if (n.length) notes.push('- ' + r.task + ' [' + r.ref + '] #' + r.rep + ': ' + n.join('; '));
  }
  if (notes.length) console.log('\nPara mirar:\n' + notes.join('\n'));
}

function selfCheck() {
  let bad = 0;
  const say = (ok, msg) => {
    if (!ok) bad++;
    console.log((ok ? 'ok     ' : 'FALLA  ') + msg);
  };
  for (const t of TASKS) {
    const dir = B.project(t.setup);
    try {
      say(B.testsPass(dir), t.id + ': el proyecto arranca en verde');
      say(B.check(dir, 'task', t.id).some((c) => !c.ok), t.id + ': sin hacer nada, los chequeos ocultos fallan');
      B.apply(dir, t.solution);
      const c = B.check(dir, 'task', t.id).filter((x) => !x.ok);
      say(!c.length, t.id + ': con la solución de referencia pasan todos' + c.map((x) => ' — ' + x.name + ': ' + x.why).join(''));
      say(B.testsPass(dir), t.id + ': la solución no rompe los tests');
    } finally {
      B.drop(dir);
    }
  }
  return bad ? 1 : 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(B.help(__filename));
    return 0;
  }
  const o = B.options(argv, { go: false, 'self-check': false, keep: false, tasks: [], ref: ['.'], reps: 1, 'budget-usd': 3, 'total-usd': 25, 'timeout-min': 40, claude: 'claude', report: '' });
  if (parseInt(process.versions.node, 10) < 20) throw new Error('el benchmark necesita Node 20 o superior (este es ' + process.version + ')');
  if (o['self-check']) return selfCheck();
  if (o.report) {
    report(JSON.parse(fs.readFileSync(o.report, 'utf8')));
    return 0;
  }
  const unknown = o.tasks.filter((id) => !TASKS.some((t) => t.id === id));
  if (unknown.length) throw new Error('tareas desconocidas: ' + unknown.join(', '));
  const tasks = TASKS.filter((t) => !o.tasks.length || o.tasks.includes(t.id));
  const n = tasks.length * o.ref.length * o.reps;
  console.log('Tareas: ' + tasks.map((t) => t.id + ' (' + t.what + ')').join(', '));
  console.log('Versiones: ' + o.ref.join(', ') + ' · repeticiones: ' + o.reps + ' · corridas: ' + n);
  console.log('Tope: US$ ' + o['total-usd'] + ' en total (se controla entre tareas), US$ ' + o['budget-usd'] + ' por sesión. En un plan de suscripción es consumo de tu límite, no un cobro.');
  if (!o.go) {
    console.log('\nNo corrió nada. Para correrlo: agregar --go');
    return 0;
  }
  const v = B.sh(process.cwd(), o.claude, ['--version']);
  if (v.error && process.platform !== 'win32') throw new Error('no encontré ' + o.claude);
  const roots = new Map(o.ref.map((r) => [r, B.variantRoot(r)]));
  const data = { at: new Date().toISOString(), claude: String(v.stdout || '').trim(), node: process.version, platform: process.platform, options: o, commits: Object.fromEntries(o.ref.map((r) => [r, B.git(B.ROOT, 'rev-parse', '--short', r === '.' ? 'HEAD' : r).trim() + (r === '.' ? '+cambios' : '')])), runs: [] };
  const name = 'run-' + B.stamp();
  let file = '';
  let spent = 0;
  try {
    // Versiones intercaladas: si algo cambia con el tiempo, afecta a todas por igual.
    outer: for (let rep = 1; rep <= o.reps; rep++) {
      for (const task of tasks) {
        for (const ref of o.ref) {
          if (spent >= o['total-usd']) {
            console.log('\nTope total alcanzado (US$ ' + spent.toFixed(2) + '): no se corre el resto.');
            break outer;
          }
          process.stdout.write('▶ ' + task.id + ' [' + ref + '] #' + rep + ' … ');
          const result = await runTask(task, roots.get(ref), o);
          spent += result.usd || 0;
          data.runs.push({ task: task.id, ref, rep, result });
          file = B.saveResults(name, data);
          console.log((result.ok ? 'bien' : 'MAL') + ' · US$ ' + (result.usd === null ? '?' : result.usd) + ' · ' + result.min + ' min' + (result.dir ? ' · ' + result.dir : ''));
          if (result.usd === null) {
            console.log(result.log);
            throw new Error('Claude Code no devolvió resultados: revisar el login y el mensaje de arriba');
          }
        }
      }
    }
  } finally {
    for (const [r, dir] of roots) if (r !== '.') B.drop(dir);
  }
  report(data);
  console.log('\nGuardado en ' + path.relative(process.cwd(), file));
  return data.runs.every((r) => r.result.ok) ? 0 : 1;
}

main().then((c) => { process.exitCode = c; }, (e) => {
  console.error('ERROR: ' + e.message);
  process.exitCode = 2;
});
