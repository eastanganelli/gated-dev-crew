#!/usr/bin/env node
/*
 * git-hooks.js — tercera capa contra commits/push de los agentes, a nivel git del proyecto.
 *
 *   node git-hooks.js install   [--project <dir>]   instala pre-commit y pre-push en .git/hooks
 *   node git-hooks.js uninstall [--project <dir>]   los quita (restaura los hooks previos)
 *   node git-hooks.js status    [--project <dir>]
 *   node git-hooks.js check pre-commit|pre-push     (lo llaman los hooks; no usar a mano)
 *
 * Cómo distingue al agente: Claude Code exporta GDC_AGENT=1 (env de settings.json, lo agrega el
 * instalador). Tu terminal no la tiene, así que vos commiteás y pusheás normal.
 *   pre-push   con GDC_AGENT=1 → siempre rechaza.
 *   pre-commit con GDC_AGENT=1 → rechaza salvo commit_policy: agent-as-dev, y aun así exige
 *              que autor y committer sean los del git config (tu nombre y mail).
 * Un hook previo (que no sea nuestro) se renombra a <hook>.local y se sigue ejecutando después.
 * Con core.hooksPath (husky, lefthook…) no escribe nada: imprime la línea a agregar.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');

const MARK = '# gated-dev-crew git-hook';
const HOOKS = ['pre-commit', 'pre-push'];
const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};

function script(hook) {
  return [
    '#!/bin/sh',
    MARK + ' (node "$GDC_TOOLS/git-hooks.js" uninstall para quitarlo)',
    'GDC_TOOLS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools"',
    'if [ -n "$GDC_AGENT" ] && command -v node >/dev/null 2>&1 && [ -f "$GDC_TOOLS/git-hooks.js" ]; then',
    '  node "$GDC_TOOLS/git-hooks.js" check ' + hook + ' || exit 1',
    'elif [ -n "$GDC_AGENT" ]; then',
    '  echo "gated-dev-crew: GDC_AGENT=1 y no encuentro node o $GDC_TOOLS/git-hooks.js para validar: rechazado" >&2; exit 1',
    'fi',
    'if [ -x "$(dirname "$0")/' + hook + '.local" ]; then exec "$(dirname "$0")/' + hook + '.local" "$@"; fi',
    'exit 0',
    '',
  ].join('\n');
}

function hooksDir(root) {
  const custom = (P.git(root, ['config', '--get', 'core.hooksPath']) || '').trim();
  if (custom) return { custom };
  const gd = (P.git(root, ['rev-parse', '--git-common-dir']) || '').trim();
  if (!gd) return {};
  return { dir: path.join(path.resolve(root, gd), 'hooks') };
}

function install(root) {
  const h = hooksDir(root);
  if (h.custom) {
    console.log('core.hooksPath = ' + h.custom + ' (husky/lefthook). Agregá al principio de pre-commit y pre-push:');
    for (const k of HOOKS) console.log('  [ -n "$GDC_AGENT" ] && { node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools/git-hooks.js" check ' + k + ' || exit 1; }');
    return;
  }
  if (!h.dir) throw new Error('no es un repo git');
  fs.mkdirSync(h.dir, { recursive: true });
  for (const k of HOOKS) {
    const f = path.join(h.dir, k);
    if (fs.existsSync(f)) {
      const cur = fs.readFileSync(f, 'utf8');
      if (!cur.includes(MARK)) {
        if (fs.existsSync(f + '.local')) throw new Error(k + '.local ya existe; resolverlo a mano');
        fs.renameSync(f, f + '.local');
        console.log(k + ': hook previo → ' + k + '.local (se sigue ejecutando)');
      }
    }
    fs.writeFileSync(f, script(k), { mode: 0o755 });
    try { fs.chmodSync(f, 0o755); } catch (e) { /* Windows */ }
    console.log(k + ': instalado');
  }
}

function uninstall(root) {
  const h = hooksDir(root);
  if (!h.dir) return console.log('nada que quitar');
  for (const k of HOOKS) {
    const f = path.join(h.dir, k);
    if (!fs.existsSync(f) || !fs.readFileSync(f, 'utf8').includes(MARK)) continue;
    fs.unlinkSync(f);
    if (fs.existsSync(f + '.local')) fs.renameSync(f + '.local', f);
    console.log(k + ': quitado');
  }
}

function status(root) {
  const h = hooksDir(root);
  const cfg = P.loadConfig(root);
  console.log('commit_policy: ' + cfg.commit_policy);
  if (h.custom) return console.log('core.hooksPath: ' + h.custom + ' (revisar a mano)');
  for (const k of HOOKS) {
    const f = path.join(h.dir || '', k);
    const ours = fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(MARK);
    console.log(k + ': ' + (ours ? 'instalado' : 'no instalado'));
  }
  console.log('GDC_AGENT en esta terminal: ' + (process.env.GDC_AGENT ? 'sí (¿sos un agente?)' : 'no'));
}

function check(hook) {
  if (!process.env.GDC_AGENT) process.exit(0);
  const root = P.projectRoot(process.cwd());
  const cfg = P.loadConfig(root);
  const no = (msg) => {
    process.stderr.write('gated-dev-crew: ' + msg + '\n');
    process.exit(1);
  };
  if (hook === 'pre-push') no('push rechazado: solo el desarrollador humano hace push.');
  if (hook === 'pre-commit') {
    if (cfg.commit_policy !== 'agent-as-dev') no('commit rechazado (commit_policy: human-only): solo el desarrollador humano commitea.');
    // Identidad de los archivos de config, sin overrides de `git -c` ni GIT_CONFIG_* del entorno.
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^GIT_(CONFIG|AUTHOR|COMMITTER)/.test(k)) env[k] = v;
    const cfgGet = (k) => {
      const r = require('child_process').spawnSync('git', ['config', '--get', k], { cwd: root, encoding: 'utf8', env, windowsHide: true });
      return r.status === 0 ? r.stdout.trim() : '';
    };
    const name = cfgGet('user.name');
    const mail = cfgGet('user.email');
    const ident = (v) => (P.git(root, ['var', v]) || '').trim();
    const want = name + ' <' + mail + '>';
    for (const v of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
      const got = ident(v).replace(/\s+\d+\s+[+-]\d{4}$/, '');
      if (!name || !mail || got !== want) no('commit rechazado: ' + v + ' = "' + got + '" ≠ git config "' + want + '".');
    }
    process.exit(0);
  }
}

function main() {
  const cmd = args[0];
  const root = P.projectRoot(opt('--project', process.cwd()));
  try {
    if (cmd === 'install') install(root);
    else if (cmd === 'uninstall') uninstall(root);
    else if (cmd === 'status') status(root);
    else if (cmd === 'check') check(args[1]);
    else {
      process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    }
  } catch (e) {
    process.stderr.write('git-hooks: ' + e.message + '\n');
    process.exit(2);
  }
}

main();
