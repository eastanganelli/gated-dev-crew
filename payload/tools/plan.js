#!/usr/bin/env node
/*
 * plan.js — lee y actualiza .gdc/plan.json sin que el agente tenga que leer ni reescribir el archivo.
 *
 *   node plan.js check                       valida y normaliza un plan recién escrito
 *   node plan.js next                        lo que está en curso y lo que se puede lanzar ya, a la vez
 *                                            (o los datos del cierre). --all: con el detalle de lo que está en curso
 *   node plan.js status                      tablero: en curso, en review, listos, esperan, bloqueados
 *   node plan.js set T-001 <estado> [k=v…]   estado: todo|doing|done|blocked
 *                                            k: changed files deps (con coma) accept (con ;) title surface
 *                                               level phase api sensitive why
 *   node plan.js add "<título>" [k=v…]       agrega un task (crea el plan si no hay)
 *   node plan.js drop T-001                  descarta un task
 *   node plan.js note "<línea>"              decisión o contexto para la próxima sesión (quedan 5; máximo 600 caracteres).
 *                                            Si nombra solo tasks ya cerrados, next la marca [obsoleta]
 *   node plan.js human "<línea>"             pendiente para el humano (se informa en el chat)
 *   node plan.js wait | ok                   plan esperando / con OK del humano
 *   node plan.js close                       borra el plan (exige que no queden tasks)
 *   node plan.js clean                       borra restos del formato viejo (plan.md, archive/) — humano
 *   node plan.js migrate                     pasa un plan.md viejo a plan.json
 *
 * Exit: 0 ok · 1 no hay plan · 2 error.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const L = require('./lib/plan');
const C = require('./lib/commit');
const V = require('./lib/verify');

const [cmd, ...args] = process.argv.slice(2);
const root = P.projectRoot(process.cwd());
const print = (s) => process.stdout.write(s + '\n');
const yes = (v) => /^(yes|si|sí|true|1)$/i.test(String(v));

function kv(list, t) {
  for (const a of list) {
    const m = /^([a-z]+)=([\s\S]*)$/.exec(a);
    if (!m) throw new Error('se esperaba clave=valor: ' + a);
    const [, k, v] = m;
    if (['changed', 'files', 'accept', 'deps'].includes(k)) {
      const items = k === 'accept' ? v.split(';').map((x) => x.trim()).filter(Boolean) : P.splitList(v);
      // changed acumula entre agentes (código de dev-coder + tests de unit-tester)
      t[k] = k === 'changed' ? [...new Set((t.changed || []).concat(items))] : items;
    } else if (k === 'api' || k === 'sensitive') t[k] = yes(v);
    else if (k === 'phase') t.phase = parseInt(v, 10);
    else if (['title', 'surface', 'level', 'why'].includes(k)) t[k] = v;
    else throw new Error('clave desconocida: ' + k);
  }
}

function newId() {
  const d = new Date();
  const ymd = '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  let n = 1;
  try {
    const m = /^P-(\d+)-(\d+)$/.exec(JSON.parse(fs.readFileSync(L.lastFile(root), 'utf8')).id);
    if (m && m[1] === ymd) n = +m[2] + 1;
  } catch (e) { /* primer plan */ }
  return 'P-' + ymd + '-' + n;
}

// El plan es local: se excluye en .git/info/exclude, sin tocar el .gitignore del proyecto.
function exclude() {
  const common = (P.git(root, ['rev-parse', '--git-common-dir']) || '').trim();
  if (!common) return;
  const f = path.join(path.resolve(root, common), 'info', 'exclude');
  let cur = '';
  try { cur = fs.readFileSync(f, 'utf8'); } catch (e) { /* no existe */ }
  const add = ['.gdc/plan.json*', '.gdc/last.json', '.gdc/changes/'].filter((l) => !cur.split(/\r?\n/).includes(l));
  if (!add.length) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, (cur && !cur.endsWith('\n') ? cur + '\n' : cur) + add.join('\n') + '\n');
}

function normalize(p) {
  if (!p.id) p.id = newId();
  if (!p.base) p.base = C.head(root) || undefined;
  p.tasks.forEach((t) => {
    if (!t.status) t.status = 'todo';
  });
  p.phases = Math.max(p.phases || 1, ...p.tasks.map(L.phaseOf));
  p.phase = Math.max(p.phase || 1, L.openPhase(p));
}

function store(p) {
  normalize(p);
  const e = L.validate(p);
  if (e.length) throw new Error(e.join('\n       '));
  L.save(root, p);
}

function need() {
  const p = L.load(root);
  if (!p) {
    print('sin plan');
    process.exit(1);
  }
  return p;
}
const MAX_LINE = 600;
// Cortarla perdería instrucciones sin que nadie se entere: se rechaza.
function line() {
  const s = args.join(' ').trim();
  if (s.length > MAX_LINE) throw new Error('la línea tiene ' + s.length + ' caracteres y el máximo es ' + MAX_LINE + ': acortarla o partirla en dos. No se guardó');
  return s;
}
const maxNow = () => P.parallelMax(P.loadConfig(root));
const holds = (l) => l.map((h) => h.t.id + ' (' + h.why + ')').join(' · ');
const task = (p, id) => {
  const t = L.find(p, id);
  if (!t) throw new Error((id || '(sin id)') + (p.closed.includes(id) ? ' ya está cerrado' : ' no está en el plan'));
  return t;
};

const cmds = {
  check() {
    const p = need();
    store(p);
    exclude();
    print('ok ' + L.summary(p));
    L.oversized(root, p).forEach((x) => print('AVISO: ' + x));
    const max = maxNow();
    const w = L.waves(p, max);
    if (p.tasks.length > 1) {
      print('TANDAS (hasta ' + max + ' a la vez): ' + w.map((x) => x.join(' + ')).join(' → '));
      const { hold } = L.schedule(p, max);
      if (hold.length) print('ESPERAN: ' + holds(hold));
    }
  },
  next() {
    const p = need();
    print(L.summary(p));
    if (p.notes.length) print('notas: ' + p.notes.map((n) => {
      const old = L.staleRefs(p, n);
      return (old.length ? '[obsoleta: ' + old.join(', ') + (old.length > 1 ? ' ya no están abiertos] ' : ' ya no está abierto] ') : '') + n;
    }).join(' | '));
    if (p.wait) return print('ESPERA: falta el OK del humano al plan');
    const show = (t) => print(JSON.stringify(Object.assign({}, t, { pre: undefined })));
    const busy = p.tasks.filter(L.inFlight);
    const { now, hold } = L.schedule(p, maxNow());
    if (busy.length && args.includes('--all')) {
      print('EN CURSO:');
      busy.forEach(show);
    } else if (busy.length) print('EN CURSO: ' + busy.map((t) => t.id + ' ' + t.status).join(' · '));
    if (now.length) {
      print(now.length > 1 ? 'LISTOS, lanzar a la vez:' : 'LISTO:');
      now.forEach(show);
    }
    if (hold.length) print('ESPERAN: ' + holds(hold));
    if (busy.length || now.length) return undefined;
    const bl = p.tasks.filter((x) => x.status === 'blocked');
    if (bl.length) return print('BLOQUEADO: ' + bl.map((x) => x.id + ' ' + x.title + (x.why ? ' (' + x.why + ')' : '')).join(' · '));
    // Revisión de cierre: una vez, y solo si agrega algo a las que ya se hicieron por task.
    const seen = V.entry(root, p, V.CLOSE).review || (p.closed.length === 1 && p.reviewed.length === 1);
    print('CIERRE base=' + (p.base || 'HEAD') + ' touched=' + JSON.stringify(p.touched) + ' api=' + JSON.stringify(p.api) +
      ' review=' + (!seen && V.hasCode(p.touched, P.loadConfig(root)) ? 'si' : 'no'));
  },
  status() {
    const p = need();
    print(L.summary(p));
    const { now, hold } = L.schedule(p, maxNow());
    const why = new Map(hold.map((h) => [h.t.id, h.why]));
    const col = (name, list) => list.length && print(name + ':\n' + list.map((t) => '  ' + t.id + ' ' + t.title + (why.has(t.id) ? ' — ' + why.get(t.id) : t.status === 'blocked' && t.why ? ' — ' + t.why : '')).join('\n'));
    col('en curso', p.tasks.filter((t) => t.status === 'doing' || t.status === 'done'));
    col('en review (espera tu OK)', p.tasks.filter((t) => t.status === 'review'));
    col('listos', now);
    col('esperan', hold.map((h) => h.t));
    col('fases siguientes', p.tasks.filter((t) => t.status === 'todo' && !now.includes(t) && !why.has(t.id)));
    col('bloqueados', p.tasks.filter((t) => t.status === 'blocked'));
    if (p.commits.length) print('commits sugeridos:\n- ' + p.commits.join('\n- '));
    if (p.human.length) print('para vos:\n- ' + p.human.join('\n- '));
  },
  set() {
    const p = need();
    const t = task(p, args[0]);
    const st = args[1];
    if (!['todo', 'doing', 'done', 'blocked'].includes(st)) throw new Error('estado: todo|doing|done|blocked');
    kv(args.slice(2), t);
    if (st === 'doing' && t.status !== 'doing') {
      // Archivos que el humano ya tenía modificados: su commit va a pedir review.
      if (!t.pre) t.pre = C.dirty(root).map((d) => d.file);
      if (!p.base) p.base = C.head(root) || undefined;
    }
    if (st === 'done') {
      if (!t.pre) throw new Error('primero: set ' + t.id + ' doing (registra qué tenía modificado el humano)');
      if (!(t.changed || []).length) throw new Error('done necesita changed=<rutas>');
      if (t.pre) {
        const mine = L.taskPaths(t);
        t.pre = t.pre.filter((f) => mine.includes(f)); // solo importa lo que entra al commit
      }
    }
    t.status = st;
    store(p);
    print('ok ' + t.id + ' ' + st);
  },
  add() {
    const p = L.load(root) || { title: args[0], tasks: [], notes: [], human: [], closed: [], touched: [], api: [], commits: [], reviewed: [] };
    const n = Math.max(0, ...p.closed.concat(p.tasks.map((t) => t.id)).map((i) => parseInt(String(i).slice(2), 10) || 0)) + 1;
    const t = { id: 'T-' + String(n).padStart(3, '0'), title: args[0], status: 'todo', phase: p.phase || 1 };
    kv(args.slice(1), t);
    p.tasks.push(t);
    store(p);
    exclude();
    print('ok ' + t.id);
  },
  drop() {
    const p = need();
    const t = task(p, args[0]);
    p.tasks = p.tasks.filter((x) => x !== t);
    const free = p.tasks.filter((x) => (x.deps || []).includes(t.id));
    free.forEach((x) => { x.deps = x.deps.filter((d) => d !== t.id); });
    store(p);
    print('ok ' + t.id + ' descartado' + (free.length ? '; dependían de él: ' + free.map((x) => x.id).join(', ') : ''));
  },
  note() {
    const p = need();
    p.notes.push(line());
    while (p.notes.length > 5) p.notes.splice(Math.max(0, p.notes.slice(0, -1).findIndex((n) => L.staleRefs(p, n).length)), 1); // primero, las obsoletas
    store(p);
    print('ok');
  },
  human() {
    const p = need();
    const s = line();
    if (!p.human.includes(s)) p.human.push(s);
    store(p);
    print('ok');
  },
  wait() {
    const p = need();
    p.wait = true;
    store(p);
    print('ok');
  },
  ok() {
    const p = need();
    p.wait = false;
    store(p);
    print('ok');
  },
  close() {
    const p = need();
    if (p.tasks.length) throw new Error('quedan tasks: ' + p.tasks.map((t) => t.id + ':' + t.status).join(', '));
    if (p.commits.length) print('commits sugeridos:\n- ' + p.commits.join('\n- '));
    if (p.human.length) print('para vos:\n- ' + p.human.join('\n- '));
    fs.writeFileSync(L.lastFile(root), JSON.stringify({ id: p.id, title: p.title, tasks: p.closed.length, commits: p.commits, human: p.human, at: new Date().toISOString() }) + '\n');
    fs.unlinkSync(L.file(root));
    V.forget(root, p);
    fs.rmSync(path.join(root, '.gdc', 'changes'), { recursive: true, force: true });
    print('ok ' + p.id + ' cerrado');
  },
  clean() {
    if (C.inAgent()) throw new Error('clean lo corre el humano en su terminal');
    for (const n of ['plan.md', 'archive', 'changes']) {
      const f = path.join(root, '.gdc', n);
      if (!fs.existsSync(f)) continue;
      fs.rmSync(f, { recursive: true, force: true });
      print('borrado .gdc/' + n);
    }
  },
  migrate() {
    if (L.load(root)) throw new Error('ya hay un .gdc/plan.json');
    const txt = fs.readFileSync(path.join(root, '.gdc', 'plan.md'), 'utf8');
    if (!/^\|\s*id\s*\|\s*fase\s*\|/m.test(txt)) throw new Error('.gdc/plan.md no es un plan del Tech Leader');
    const type = { 'new-fn': 'feat', behavior: 'feat', fix: 'fix', refactor: 'refactor', config: 'chore', style: 'style', docs: 'docs' };
    const list = (s) => P.splitList(s);
    const p = { title: ((/^#\s*Plan\s+[^:]*:\s*(.+)$/m.exec(txt) || [])[1] || 'plan migrado').trim(), tasks: [], notes: [], human: [], closed: [], touched: [], api: [], commits: [], reviewed: [] };
    for (const line of txt.split(/\r?\n/)) {
      const c = line.split('|').map((x) => x.trim());
      if (c.length < 12 || !/^T-\d+$/.test(c[1])) continue;
      if (/^(done|skipped)$/.test(c[3])) {
        p.closed.push(c[1]);
        p.touched.push(...list(c[6]).map(L.stripRange));
        continue;
      }
      const goal = c[4].charAt(0).toLowerCase() + c[4].slice(1);
      p.tasks.push({
        id: c[1], title: ((type[c[7]] || 'chore') + ': ' + goal).slice(0, 72).replace(/[.\s]+$/, ''), phase: parseInt(c[2], 10) || 1,
        status: /blocked|escalated/.test(c[3]) ? 'blocked' : 'todo', files: list(c[5]), changed: list(c[6]),
        surface: L.SURFACES.includes(c[8]) ? c[8] : 'none', sensitive: yes(c[10]), why: c[11],
      });
    }
    store(p);
    exclude();
    print('ok ' + L.summary(p) + ' — revisá los títulos; plan.md se borra con: plan.js clean');
  },
};

try {
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
  } else if (!Object.prototype.hasOwnProperty.call(cmds, cmd)) throw new Error('comando desconocido: ' + cmd + ' (--help)');
  else cmds[cmd]();
} catch (e) {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
}
