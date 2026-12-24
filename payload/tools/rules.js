#!/usr/bin/env node
/*
 * rules.js — reglas por agente: las globales valen en todos los proyectos y las del proyecto las pisan.
 *
 *   node rules.js                                  qué vale en este proyecto y de dónde sale
 *   node rules.js --test dev-coder src/a.js        ¿puede escribir ese archivo? ¿por qué regla?
 *   node rules.js --test dev-coder --cmd "npm i"   ¿puede correr ese comando?
 *   node rules.js --deny dev-coder "src/legacy/**"       no puede escribir ahí
 *   node rules.js --allow dev-coder "docs/api/**"        puede, aunque su zona no lo incluya
 *   node rules.js --deny-cmd "*" "npm install"           ningún agente puede correrlo
 *   node rules.js --allow-cmd devops "docker push localhost:5000/*"
 *   node rules.js --rule dev-coder "Sin LINQ en este proyecto"
 *   node rules.js --off qa | --on qa                     apagar o prender un agente
 *   node rules.js --remove dev-coder "src/legacy/**"     quitar una regla (en tu terminal)
 *   node rules.js --global …                       lo mismo, para todos los proyectos (en tu terminal)
 *   node rules.js --trust                          aprobar lo que afloja límites (en tu terminal)
 *
 * Se guardan en .gdc/config.json (proyecto) o ~/.claude/gdc.json (global), clave "agents".
 * Prohibir vale enseguida. Permitir de más desde el proyecto, y el hook propio (.gdc/hook.js), valen cuando los
 * aprobás: en el chat, "aprobar reglas". Nada de esto habilita git de escritura, push ni las autorizaciones del equipo.
 *
 * Exit: 0 ok (o permitido) · 1 no permitido en --test · 2 error.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const C = require('./lib/commit');
const R = require('./lib/rules');

const AGENTS = ['tech-leader', 'dev-coder', 'unit-tester', 'qa', 'ui-designer', 'debugger', 'code-reviewer', 'documenter', 'devops', '*'];
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const print = (s) => process.stdout.write(s + '\n');
const EDIT = { '--deny': 'deny', '--allow': 'allow', '--deny-cmd': 'deny_cmd', '--allow-cmd': 'allow_cmd', '--rule': 'rules' };
const KNOWN = Object.keys(EDIT).concat('--test', '--cmd', '--off', '--on', '--remove', '--global', '--trust', '--help', '-h');

const after = (f, n) => {
  const v = args[args.indexOf(f) + n];
  if (v === undefined || v.startsWith('--')) throw new Error(f + ': falta un valor (--help)');
  return v;
};
const agentOf = (f) => {
  const a = after(f, 1);
  if (!AGENTS.includes(a)) throw new Error('agente desconocido: ' + a + '. Hay: ' + AGENTS.join(' '));
  return a;
};
const human = (what) => {
  if (C.inAgent()) throw new Error(what + ' lo hace el humano en su terminal');
};

function show(root) {
  const r = R.load(root);
  const words = { deny: 'no escribe', allow: 'puede escribir', deny_cmd: 'no corre', allow_cmd: 'puede correr', rules: 'regla' };
  const rows = (set) => Object.entries(set).flatMap(([a, x]) => (typeof x.off === 'boolean' ? [a + (x.off ? ': apagado' : ': prendido')] : []).concat(R.LISTS.flatMap((k) => (x[k] || []).map((v) => a + ' ' + words[k] + ': ' + v))));
  const put = (title, l) => print(title + (l.length ? '\n' + l.map((x) => '  ' + x).join('\n') : ' ninguna'));
  put('DEL PROYECTO (mandan):', rows(r.local).concat(r.hook ? [R.HOOK + ': hook propio'] : []));
  put('GLOBALES:', rows(r.global));
  const p = R.pending(r);
  if (p) print('SIN APROBAR, todavía no vale: ' + p + '\nSIGUE: ' + (C.inAgent() ? 'mostrárselo al humano y pedirle que escriba: aprobar reglas' : 'rules.js --trust'));
}

function test(root) {
  const agent = agentOf('--test');
  const r = R.load(root);
  const o = R.off(r, agent);
  if (o.off) {
    print('NO — ' + agent + ' está apagado (' + o.by + ')');
    return 1;
  }
  if (has('--cmd')) {
    const bad = R.pieces(after('--cmd', 1)).map((p) => [p, R.command(r, agent, p)]).find(([, d]) => d);
    print(bad ? (bad[1].ok ? 'SÍ' : 'NO') + ' — regla del nivel ' + bad[1].by + ': ' + bad[1].rule : 'SIN REGLA — vale lo que trae el equipo');
    return bad && !bad[1].ok ? 1 : 0;
  }
  const rel = P.toRel(root, path.resolve(after('--test', 2)));
  const d = R.path(r, agent, rel);
  print(d ? (d.ok ? 'SÍ' : 'NO') + ' — regla del nivel ' + d.by + ': ' + d.rule : 'SIN REGLA — vale la zona de ' + agent + ' (archivo de tipo ' + P.classify(rel, P.loadConfig(root)) + ')');
  return d && !d.ok ? 1 : 0;
}

function edit(root) {
  const global = has('--global');
  if (global) human('cambiar las reglas globales');
  const file = global ? P.GLOBAL_FILE : R.localFile(root);
  if (fs.existsSync(file) && !R.readJson(file)) throw new Error(file + ' no es JSON válido: corregirlo antes');
  const json = R.readJson(file) || {};
  const all = (json.agents = json.agents || {});
  const at = (a) => (all[a] = all[a] || {});
  for (const [flag, key] of Object.entries(EDIT)) {
    if (!has(flag)) continue;
    const x = at(agentOf(flag));
    const v = after(flag, 2).trim();
    if (!v || /[\r\n]/.test(v)) throw new Error(flag + ': el valor va en una línea');
    x[key] = [...new Set([].concat(x[key] || [], v))];
  }
  if (has('--off')) at(agentOf('--off')).off = true;
  if (has('--on')) {
    // Prender lo que apagó el humano es aflojar: en el proyecto queda pendiente de su OK.
    at(agentOf('--on')).off = false;
  }
  if (has('--remove')) {
    human('quitar una regla');
    const a = agentOf('--remove');
    const v = after('--remove', 2);
    const hit = R.LISTS.filter((k) => [].concat((all[a] || {})[k] || []).includes(v));
    if (!hit.length) throw new Error(a + ' no tiene la regla ' + v);
    for (const k of hit) {
      all[a][k] = [].concat(all[a][k]).filter((x) => x !== v);
      if (!all[a][k].length) delete all[a][k];
    }
    if (!Object.keys(all[a]).length) delete all[a];
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n');
}

function main() {
  if (has('--help') || has('-h')) {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const odd = args.find((a) => a.startsWith('--') && !KNOWN.includes(a));
  if (odd) throw new Error('opción desconocida: ' + odd + ' (--help)');
  const root = P.projectRoot(process.cwd());
  if (has('--test')) return test(root);
  if (has('--trust')) {
    human('aprobar reglas');
    const l = R.trust(root);
    print(l ? 'Aprobado en esta máquina:\n' + l.map((x) => '  ' + x).join('\n') : 'No hay nada que aprobar.');
    return 0;
  }
  if (Object.keys(EDIT).concat('--off', '--on', '--remove').some(has)) edit(root);
  show(root);
  return 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
}
