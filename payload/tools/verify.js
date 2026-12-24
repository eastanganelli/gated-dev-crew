#!/usr/bin/env node
/*
 * verify.js — corre build, tests, lint y seguridad de un task sin gastar tokens, y deja la evidencia que
 * exige commit.js.
 *
 *   node verify.js T-001            build + tests relacionados + e2e/API relacionados (según surface) + lint
 *   node verify.js T-001 T-002      una tanda: el build y los comandos repetidos corren una sola vez
 *   node verify.js T-001 --full     suites completas, también e2e/API
 *   node verify.js T-001 --dry-run  muestra los comandos sin correrlos
 *
 * Los comandos salen del CLAUDE.md del proyecto (build_cmd, test_cmd, lint_cmd, e2e_cmd, api_test_cmd).
 * Tests relacionados: los que tocó el task y los que se llaman como el código que cambió. Si no hay
 * ninguno, o no queda otro task abierto en el plan, corre la suite unitaria completa.
 * Frena en la primera falla. El lint informa hallazgos en líneas nuevas, no bloquea.
 * Seguridad: secretos en todos los tasks; SAST en los sensibles; dependencias si cambió un manifiesto. Un
 * hallazgo no falla la verificación, pero el commit va a pedir review del humano.
 * verify_timeout (segundos, default 540) es el tope de toda la corrida.
 *
 * Salida: en verde una línea, los hallazgos y SIGUE con el próximo paso; en rojo un bloque FAIL para debugger. Log completo: .gdc/changes/T-001.log
 * Exit: 0 verificado · 1 falló · 2 error (sin plan, comando mal configurado).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./lib/project');
const L = require('./lib/plan');
const C = require('./lib/commit');
const V = require('./lib/verify');
const S = require('./lib/scan');
const { run: exec, killOnSignal } = require('./lib/proc');

const args = process.argv.slice(2);
const print = (s) => process.stdout.write(s + '\n');

function lintFindings(cwd, out) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'diff-findings.js'), '--tag', 'CQ', '--max', '10'], { cwd, input: out, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return String(r.stdout || '').split(/\r?\n/).filter((l) => l.startsWith('CQ '));
}

// Tasks cuyos archivos aparecen en la salida de una falla compartida.
function blamed(tasks, out, cwd) {
  const inside = cwd ? tasks.filter((t) => L.taskPaths(t).some((f) => f.startsWith(cwd + '/'))) : [];
  if (inside.length === 1) return inside;
  const txt = out.replace(/\\/g, '/');
  return tasks.filter((t) => L.taskPaths(t).some((f) => txt.includes(f) || new RegExp('(^|[^\\w.-])' + path.posix.basename(f).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(txt)));
}

// Verifica un task. ctx se comparte en la tanda: el mismo comando no corre dos veces.
async function verifyTask(ctx, t) {
  const { root, plan, cfg, batch, outs, deadline } = ctx;
  const { run, skip } = ctx.steps.get(t);
  const id = t.id;
  V.reset(root, plan, t);
  const before = V.hashOf(root, t, cfg);
  const logRel = '.gdc/changes/' + id + '.log';
  const logFile = path.join(root, logRel);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, '');
  const good = [];
  const ran = [];
  const cq = [];
  for (const s of run) {
    const t0 = Date.now();
    let found = 0;
    let odd = '';
    for (const { cmd, cwd } of s.cmds) {
      const key = cwd + '\0' + cmd;
      const dir = path.join(root, cwd);
      let r = outs.get(key);
      if (!r) {
        fs.appendFileSync(logFile, '\n' + (cwd ? cwd + ' ' : '') + '$ ' + cmd + '\n');
        r = await exec(cmd, { cwd: dir, log: logFile, ms: deadline - Date.now() });
        r.log = logRel;
        outs.set(key, r);
      }
      if (s.soft) {
        const f = lintFindings(dir, r.out);
        found += f.length;
        cq.push(...f);
        if (!f.length && r.code !== 0 && r.code !== 1) odd = 'no corrió bien (exit ' + r.code + ')';
        continue;
      }
      if (r.code !== 0) {
        if (r.told) return false; // la misma falla ya se informó con otro task de la tanda
        r.told = true;
        const shared = batch.filter((x) => ctx.steps.get(x).run.some((y) => !y.soft && y.cmds.some((c) => c.cmd === cmd && c.cwd === cwd)));
        const who = shared.length > 1 ? blamed(shared, r.out, cwd) : [t];
        print('FAIL: ' + (who.length ? who : shared).map((x) => x.id).join(' ') + ' ' + s.key + '\nkind: ' + ({ build: 'build-fail', pipeline: 'pipeline-fail' }[s.key] || 'test-fail') +
          '\nrepro: ' + cmd + (cwd ? '\ncwd: ' + cwd : '') + '\nexit: ' + (r.code === 'timeout' ? 'timeout (verify_timeout ' + cfg.verify_timeout + ' s)' : r.code) +
          '\nlog: ' + r.log + '\n' + V.digest(r.out));
        return false;
      }
    }
    if (s.soft) good.push('lint ' + (found ? found + ' en líneas nuevas' : odd || 'limpio'));
    else {
      ran.push(s.key);
      good.push(s.key + ' ok' + (s.what ? ' (' + s.what + ')' : '') + ' ' + Math.round((Date.now() - t0) / 1000) + 's');
    }
  }
  const files = L.taskPaths(t);
  const deps = files.some(S.isManifest);
  const tags = ['SECRET'].concat(t.sensitive ? ['SAST'] : [], deps ? ['SCA'] : []);
  const sec = await S.scan(root, cfg, { files, tags, ensure: !!t.sensitive || deps, ms: deadline - Date.now() });
  if (sec.lines.length) good.push('seguridad ' + sec.lines.length);
  else if (sec.clean.length) good.push('seguridad limpia (' + sec.clean.join(', ') + ')');
  const notes = skip.concat(sec.skipped);
  if (V.hashOf(root, t, cfg) !== before) {
    print('FAIL: ' + id + '\nkind: archivos modificados\nLos comandos (o alguien) cambiaron archivos del task durante la verificación. Revisar git diff y correr de nuevo.');
    return false;
  }
  V.record(root, plan, t, { hash: before, ran, sec: sec.lines.map((l) => l.replace(/^(\S+ .+?:\d+) .*$/, '$1')) });
  print((ran.length ? 'OK ' : 'SIN COMANDOS ') + id + ' — ' + good.concat(notes).join(' · ') + (ran.length ? '' : ' — nada se verificó: el commit va a pedir review'));
  if (cq.length) print(cq.slice(0, 10).join('\n'));
  if (sec.lines.length) print(sec.lines.slice(0, 15).join('\n') + (sec.lines.length > 15 ? '\n+' + (sec.lines.length - 15) + ' más' : ''));
  // El próximo paso lo decide el script: menos reglas que recordar para el orquestador.
  const big = C.assess(root, t, cfg).reasons.length > 0 && V.hasCode(files, cfg);
  const then = big && !V.entry(root, plan, t).review ? 'code-reviewer' : 'commit';
  print('SIGUE: ' + (batch.length > 1 ? id + ' ' : '') + (sec.lines.some((l) => !l.startsWith('SCA ')) ? 'debugger con las líneas SECRET/SAST; si escala falso positivo, ' : '') + then);
  return true;
}

async function main() {
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const ids = [...new Set(args.filter((a) => /^T-\d+$/.test(a)))];
  if (!ids.length) throw new Error('falta el task (T-00N)');
  const root = P.projectRoot(process.cwd());
  const plan = L.load(root);
  if (!plan) throw new Error('no hay .gdc/plan.json');
  if (!plan.id) throw new Error('plan sin normalizar; primero: plan.js check');
  const batch = ids.map((id) => {
    const t = L.find(plan, id);
    if (!t) throw new Error(id + ' no está en el plan');
    if (!(t.changed || []).length) throw new Error('primero: plan.js set ' + id + ' doing changed=<código y tests>');
    return t;
  });
  const cfg = P.loadConfig(root);
  const steps = new Map(batch.map((t) => [t, V.steps(root, plan, t, cfg, args.includes('--full'), batch)]));
  if (args.includes('--dry-run')) {
    for (const [t, { run, skip }] of steps) {
      if (batch.length > 1) print(t.id);
      for (const s of run) for (const c of s.cmds) print(s.key + ': ' + (c.cwd ? '(' + c.cwd + ') ' : '') + c.cmd);
      if (skip.length) print('no corre — ' + skip.join(' · '));
    }
    return 0;
  }
  const ctx = { root, plan, cfg, batch, steps, outs: new Map(), deadline: Date.now() + cfg.verify_timeout * 1000 };
  const bad = [];
  for (const t of batch) if (!(await verifyTask(ctx, t))) bad.push(t.id);
  if (bad.length && batch.length > 1) print('SIN VERIFICAR: ' + bad.join(' ') + ' — corregir la falla y correr verify.js ' + bad.join(' '));
  return bad.length ? 1 : 0;
}

killOnSignal();
main().then((c) => {
  process.exitCode = c;
}, (e) => {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
});
