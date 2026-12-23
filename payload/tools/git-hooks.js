#!/usr/bin/env node
/*
 * git-hooks.js — tercera capa contra commits/push de los agentes, a nivel git del proyecto.
 *
 *   node git-hooks.js install   [--project <dir>]   instala los tres hooks en .git/hooks
 *   node git-hooks.js uninstall [--project <dir>]   los quita (restaura los hooks previos)
 *   node git-hooks.js status    [--project <dir>]
 *   node git-hooks.js check <hook> [archivo]        (lo llaman los hooks; no usar a mano)
 *
 * Cómo distingue al agente: Claude Code exporta GDC_AGENT=1 (env de settings.json, lo agrega el
 * instalador). Tu terminal no la tiene, así que vos commiteás y pusheás normal.
 *   pre-push   con GDC_AGENT=1 → siempre rechaza.
 *   pre-commit con GDC_AGENT=1 → rechaza salvo que venga de tools/commit.js (pase de un solo uso
 *              en .git/) y que autor y committer sean exactamente los que ese pase indica.
 *   commit-msg valida Conventional Commits: siempre para agentes; con commit_lint: all, también para vos.
 * Un hook previo (que no sea nuestro) se renombra a <hook>.local y se sigue ejecutando después.
 * Con core.hooksPath (husky, lefthook…) no escribe nada: imprime la línea a agregar.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./lib/project');
const C = require('./lib/commit');
const M = require('./lib/commit-msg');

const MARK = '# gated-dev-crew git-hook';
const HOOKS = ['pre-commit', 'commit-msg', 'pre-push'];
const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
};

function script(hook) {
  // commit-msg corre siempre: check() decide si le toca al humano (commit_lint: all).
  const when = hook === 'commit-msg' ? '' : '[ -n "$GDC_AGENT" ] && ';
  return [
    '#!/bin/sh',
    MARK + ' (node "$GDC_TOOLS/git-hooks.js" uninstall para quitarlo)',
    'GDC_TOOLS="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools"',
    'if ' + when + 'command -v node >/dev/null 2>&1 && [ -f "$GDC_TOOLS/git-hooks.js" ]; then',
    '  node "$GDC_TOOLS/git-hooks.js" check ' + hook + (hook === 'commit-msg' ? ' "$1"' : '') + ' || exit 1',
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
    console.log('core.hooksPath = ' + h.custom + ' (husky/lefthook). Agregá al principio de cada hook:');
    for (const k of HOOKS) console.log('  [ -n "$GDC_AGENT" ] && { node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools/git-hooks.js" check ' + k + (k === 'commit-msg' ? ' "$1"' : '') + ' || exit 1; }');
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

function check(hook, file) {
  const agent = !!process.env.GDC_AGENT;
  const root = P.projectRoot(process.cwd());
  const no = (msg) => {
    process.stderr.write('gated-dev-crew: ' + msg + '\n');
    process.exit(1);
  };
  if (hook === 'commit-msg') {
    if (!agent && P.loadConfig(root).commit_lint !== 'all') return;
    const e = M.lintMessage(fs.readFileSync(path.resolve(file), 'utf8'));
    if (e.length) no('mensaje de commit: ' + e.join('; '));
    return;
  }
  if (!agent) return;
  if (hook === 'pre-push') no('push rechazado: solo el desarrollador humano hace push.');
  if (hook === 'pre-commit') {
    let pass = null;
    try {
      pass = JSON.parse(fs.readFileSync(C.passFile(root), 'utf8'));
    } catch (e) { /* sin pase */ }
    if (!pass || !process.env.GDC_COMMIT || pass.nonce !== process.env.GDC_COMMIT || Date.now() - pass.ts > 3e5) {
      no('commit rechazado: los agentes commitean solo con tools/commit.js.');
    }
    const want = pass.name + ' <' + pass.email + '>';
    for (const v of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
      const got = (P.git(root, ['var', v]) || '').trim().replace(/\s+\d+\s+[+-]\d{4}$/, '');
      if (got !== want) no('commit rechazado: ' + v + ' = "' + got + '" ≠ "' + want + '".');
    }
  }
}

function main() {
  const cmd = args[0];
  const root = P.projectRoot(opt('--project', process.cwd()));
  try {
    if (cmd === 'install') install(root);
    else if (cmd === 'uninstall') uninstall(root);
    else if (cmd === 'status') status(root);
    else if (cmd === 'check') check(args[1], args[2]);
    else {
      process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    }
  } catch (e) {
    process.stderr.write('git-hooks: ' + e.message + '\n');
    process.exit(2);
  }
}

main();
