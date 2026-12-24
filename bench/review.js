#!/usr/bin/env node
/*
 * bench/review.js — mide solo a code-reviewer: cuántos bugs plantados encuentra y cuántas falsas alarmas da.
 *
 *   node bench/review.js                    muestra qué correría, sin correr nada
 *   node bench/review.js --go               los 12 casos: 8 con un bug, 4 sanos
 *   node bench/review.js --go --model opus --effort high
 *   node bench/review.js --self-check       comprueba que los bugs son reales y los casos sanos no, sin modelo
 *
 * Opciones: --cases a,b  --reps N  --ref <ref|.>  --model <alias>  --effort <nivel>  --budget-usd X (por caso,
 *           default 1)  --total-usd X (default 10)  --timeout-min N (default 10)  --claude <cmd>  --keep
 *
 * Cada caso es un cambio sin commitear que compila y pasa los tests. Usa tu Claude Code y consume tu plan.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const B = require('./lib');
const CASES = require('./reviews');
const V = require(path.join(B.TOOLS, 'lib', 'verify'));

const NEAR = 6; // líneas de distancia que se aceptan entre el hallazgo y el bug
const LINE_RE = /^\W*REVIEW\s+`?([^\s:`]+):(\d+)(?:-(\d+))?`?\s*(?:—|–|-)+\s*(error|warn)\b(.*)$/gm;

function build(c) {
  const dir = B.project(c.setup);
  B.apply(dir, c.change);
  return dir;
}
function bugLine(dir, bug) {
  return fs.readFileSync(path.join(dir, bug.file), 'utf8').split('\n').findIndex((l) => l.includes(bug.line)) + 1;
}

function score(c, line, text) {
  const found = [...text.matchAll(LINE_RE)].map((m) => ({ file: m[1].replace(/^\.\//, ''), from: +m[2], to: +(m[3] || m[2]), sev: m[4], text: m[5].trim().slice(0, 200) }));
  const unmet = (text.match(/^\W*UNMET\b/gm) || []).length;
  const hits = c.bug ? found.filter((f) => f.file === c.bug.also || (f.file === c.bug.file && f.from - NEAR <= line && f.to + NEAR >= line)) : [];
  const v = V.parseVerdict(text);
  return { hit: hits.length > 0, sev: hits.some((h) => h.sev === 'error') ? 'error' : hits.length ? 'warn' : '', others: found.filter((f) => !hits.includes(f)), unmet, verdict: v ? v.verdict : null };
}

async function runCase(c, root, o) {
  const dir = build(c);
  B.install(root, dir);
  const files = Object.keys(c.change);
  const brief = ['task_id: T-001', 'goal: ' + c.goal, 'changed: [' + files.join(', ') + ']', 'acceptance:', ...c.accept.map((a) => '  - ' + a), 'sensitive: ' + (c.sensitive ? 'yes' : 'no')].join('\n');
  const args = ['-p', '--agent', 'code-reviewer', '--output-format', 'json', '--setting-sources', 'project,local', '--permission-mode', 'dontAsk', '--max-budget-usd', String(o['budget-usd'])]
    .concat(o.model ? ['--model', o.model] : [], o.effort ? ['--effort', o.effort] : []);
  const r = await B.run(o.claude, args, { cwd: dir, input: brief, timeoutMin: o['timeout-min'] });
  const res = B.results(r.out).pop();
  const line = c.bug ? bugLine(dir, c.bug) : 0;
  B.drop(dir, o.keep);
  if (!res || res.is_error) return { error: ((res && res.result) || r.err || r.out).trim().slice(-600) };
  const text = [].concat(res.earlier_results || [], res.result || '').join('\n');
  return Object.assign(score(c, line, text), { usd: res.total_cost_usd || 0, min: +(r.ms / 60000).toFixed(1), turns: res.num_turns, text });
}

function report(runs) {
  const rows = runs.map(({ id, rep, result: x }) => {
    const c = CASES.find((k) => k.id === id);
    const errs = x.others.filter((f) => f.sev === 'error').length;
    return [id + (rep > 1 ? ' #' + rep : ''), c.bug ? (x.hit ? 'encontrado (' + x.sev + ')' : 'SE ESCAPÓ') : errs || x.unmet ? 'FALSA ALARMA' : 'bien', x.verdict || 'sin VERDICT', x.others.length + x.unmet, x.usd.toFixed(3), x.turns];
  });
  console.log('\n' + B.table(['caso', 'resultado', 'veredicto', 'otros hallazgos', 'USD', 'turnos'], rows));
  const bugs = runs.filter((r) => CASES.find((c) => c.id === r.id).bug);
  const good = runs.filter((r) => !bugs.includes(r));
  const alarms = good.filter((r) => r.result.unmet || r.result.others.some((f) => f.sev === 'error'));
  console.log('\nBugs encontrados: ' + bugs.filter((r) => r.result.hit).length + '/' + bugs.length + ' (como error: ' + bugs.filter((r) => r.result.sev === 'error').length + ')' +
    ' · falsas alarmas en cambios sanos: ' + alarms.length + '/' + good.length + ' · US$ ' + runs.reduce((s, r) => s + r.result.usd, 0).toFixed(2));
  const extra = runs.flatMap((r) => r.result.others.map((f) => '- ' + r.id + ' ' + f.file + ':' + f.from + ' ' + f.sev + ' ' + f.text));
  if (extra.length) console.log('\nOtros hallazgos, para juzgar a mano (pueden ser ciertos):\n' + extra.join('\n'));
}

function selfCheck() {
  let bad = 0;
  const say = (ok, msg) => {
    if (!ok) bad++;
    console.log((ok ? 'ok     ' : 'FALLA  ') + msg);
  };
  for (const c of CASES) {
    const dir = build(c);
    try {
      say(B.testsPass(dir), c.id + ': compila y pasa los tests');
      const [p] = B.check(dir, 'review', c.id);
      say(p.ok === !c.bug, c.id + (c.bug ? ': el bug es real' : ': el cambio está bien') + (p.why && !c.bug ? ' — ' + p.why : ''));
      if (c.bug) {
        const n = bugLine(dir, c.bug);
        say(n > 0 && score(c, n, 'REVIEW ' + c.bug.file + ':' + n + ' — error — x — when: y — fix: z\nVERDICT: T-001 — fix — errors 1 — warns 0').hit, c.id + ': la línea del bug se reconoce');
      }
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
  const o = B.options(argv, { go: false, 'self-check': false, keep: false, cases: [], reps: 1, ref: '.', model: '', effort: '', 'budget-usd': 1, 'total-usd': 10, 'timeout-min': 10, claude: 'claude' });
  if (parseInt(process.versions.node, 10) < 20) throw new Error('el benchmark necesita Node 20 o superior (este es ' + process.version + ')');
  if (o['self-check']) return selfCheck();
  const unknown = o.cases.filter((id) => !CASES.some((c) => c.id === id));
  if (unknown.length) throw new Error('casos desconocidos: ' + unknown.join(', '));
  const cases = CASES.filter((c) => !o.cases.length || o.cases.includes(c.id));
  console.log(cases.length * o.reps + ' revisiones (' + cases.filter((c) => c.bug).length + ' casos con bug, ' + cases.filter((c) => !c.bug).length + ' sanos) · tope US$ ' + o['total-usd'] + ' en total, US$ ' + o['budget-usd'] + ' por caso');
  if (!o.go) {
    console.log('\nNo corrió nada. Para correrlo: agregar --go');
    return 0;
  }
  const root = B.variantRoot(o.ref);
  const runs = [];
  const name = 'review-' + B.stamp();
  let file = '';
  try {
    outer: for (let rep = 1; rep <= o.reps; rep++) {
      for (const c of cases) {
        if (runs.reduce((s, r) => s + r.result.usd, 0) >= o['total-usd']) {
          console.log('Tope total alcanzado: no se corre el resto.');
          break outer;
        }
        process.stdout.write('▶ ' + c.id + ' #' + rep + ' … ');
        const result = await runCase(c, root, o);
        if (result.error) throw new Error('Claude Code: ' + result.error);
        console.log((c.bug ? (result.hit ? 'encontrado' : 'se escapó') : result.verdict || '?') + ' · US$ ' + result.usd.toFixed(3));
        runs.push({ id: c.id, rep, result });
        file = B.saveResults(name, { at: new Date().toISOString(), options: o, runs });
      }
    }
  } finally {
    if (o.ref !== '.') B.drop(root);
  }
  report(runs);
  console.log('\nGuardado en ' + path.relative(process.cwd(), file));
  return 0;
}

main().then((c) => { process.exitCode = c; }, (e) => {
  console.error('ERROR: ' + e.message);
  process.exitCode = 2;
});
