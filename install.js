#!/usr/bin/env node
'use strict';
/*
 * Instalador de Gated Dev Crew. Sin dependencias, solo Node >= 16.
 *
 *   node install.js              instala o actualiza (Windows, Linux y macOS)
 *   node install.js --update     instala la última versión de la rama principal del repo, esté donde esté esta carpeta
 *                                (--branch <rama> para otra)
 *   node install.js --check      verifica la instalación, incluido que los hooks corran
 *   node install.js --dry-run    muestra qué haría, sin escribir nada
 *   node install.js --uninstall  revierte lo instalado
 *   node install.js --help
 *
 * Opciones: --target <dir>  --no-settings  --no-claude-md  --no-read-deny  --tools
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = __dirname;
const PAYLOAD = path.join(ROOT, 'payload');
const SPECIAL = new Set(['CLAUDE.md', 'settings.fragment.json', 'models.json']);
const IS_WIN = process.platform === 'win32';
const CLAUDE_MIN = '2.1.354'; // primera versión con Opus 5.6 y Sonnet 5.6
const SHARED_DIR = 'shared'; // fragmentos que se incrustan en otros archivos, no se copian
const CORE_TOKEN = '{{TECH_LEADER_CORE}}';
const MD_START = '<!-- gated-dev-crew:start -->';
const MD_END = '<!-- gated-dev-crew:end -->';
const MANIFEST = '.gated-dev-crew.json';
// Nombre anterior del proyecto: se reconoce para migrar instalaciones viejas sin duplicar.
const LEGACY = { start: '<!-- shipwright:start -->', end: '<!-- shipwright:end -->', manifest: '.shipwright.json' };

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const optVal = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};

if (has('--help') || has('-h')) {
  console.log(`Uso: node install.js [opciones]

  --update         Baja la rama principal de GitHub, la instala y actualiza las herramientas.
                   No cambia de rama esta carpeta
  --branch <rama>  Con --update: instalar otra rama
  --check          Verifica archivos, hooks, node, git y versión de Claude Code
  --dry-run        Muestra los cambios sin escribir nada
  --uninstall      Quita lo instalado (agentes, skill, hook, reglas, settings).
                   Los binarios de tools/ se quitan aparte: ensure-tools.js --remove
  --target <dir>   Carpeta de config de Claude (default: ~/.claude o $CLAUDE_CONFIG_DIR)
  --no-settings    No toca settings.json (los hooks y denies no se instalan)
  --no-claude-md   No toca CLAUDE.md
  --no-read-deny   No agrega los deny de Read (lockfiles, node_modules, etc.)
  --tools          Al terminar, instala opengrep, osv-scanner, gitleaks y actionlint
                   (tools/ensure-tools.js; también se puede correr después a mano)`);
  process.exit(0);
}

if (parseInt(process.versions.node, 10) < 16) {
  console.error('ERROR: hace falta Node 16 o superior (este es ' + process.version + ').');
  process.exit(1);
}
// Con sudo se instalaría en la carpeta de root, o quedarían archivos de root en la tuya.
if (!IS_WIN && process.getuid() === 0 && process.env.SUDO_USER) {
  console.error('ERROR: correr sin sudo. Todo se instala en tu carpeta de usuario.');
  process.exit(1);
}

const DRY = has('--dry-run');
const CLAUDE_DIR = path.resolve(
  optVal('--target') || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
);
const BACKUP_DIR = path.join(
  CLAUDE_DIR,
  'backups',
  'gated-dev-crew-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
);
const log = (m) => console.log((DRY ? '[dry-run] ' : '') + m);
const fwd = (p) => p.replace(/\\/g, '/');

// ---------------------------------------------------------------- rutas portables
// Nada de rutas absolutas de esta máquina en settings.json ni en los agentes:
//  - 'home': carpeta por defecto → hooks con "$HOME/.claude/…" (sh, Git Bash y PowerShell
//            expanden $HOME) y agentes con "~/.claude/…".
//  - 'env' : carpeta tomada de CLAUDE_CONFIG_DIR → "$CLAUDE_CONFIG_DIR/…" (hooks con shell bash).
//  - 'abs' : --target a otra carpeta → ruta absoluta (no hay forma portable), con aviso.
const real = (p) => {
  try {
    return fs.realpathSync(p); // macOS: /tmp → /private/tmp; dotfiles: ~/.claude puede ser un enlace
  } catch (e) {
    return path.resolve(p);
  }
};
const samePath = (a, b) => {
  const x = real(a);
  const y = real(b);
  return IS_WIN ? x.toLowerCase() === y.toLowerCase() : x === y;
};
const HOME_OK = !process.env.HOME || samePath(process.env.HOME, os.homedir());
const PATH_MODE =
  samePath(CLAUDE_DIR, path.join(os.homedir(), '.claude')) && HOME_OK
    ? 'home'
    : process.env.CLAUDE_CONFIG_DIR && !optVal('--target') && samePath(CLAUDE_DIR, process.env.CLAUDE_CONFIG_DIR)
      ? 'env'
      : 'abs';
const CLAUDE_HOME_REF = { home: '~/.claude', env: '$CLAUDE_CONFIG_DIR', abs: fwd(CLAUDE_DIR) }[PATH_MODE];

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full));
  }
  return out;
}

function backup(file) {
  if (!fs.existsSync(file)) return;
  const dest = path.join(BACKUP_DIR, path.relative(CLAUDE_DIR, file));
  log('backup: ' + dest);
  if (DRY) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
}

function writeAtomic(file, data) {
  if (DRY) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Si es un enlace simbólico (dotfiles) se escribe el destino, sin romper el enlace; se conservan los permisos.
  const dst = real(file);
  const mode = fs.existsSync(dst) ? fs.statSync(dst).mode & 0o777 : undefined;
  const tmp = dst + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, data, { encoding: 'utf8', mode });
  if (mode !== undefined && !IS_WIN) fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, dst);
}

function readJson(file) {
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

const manifestPath = path.join(CLAUDE_DIR, MANIFEST);
const legacyManifestPath = path.join(CLAUDE_DIR, LEGACY.manifest);
const loadManifest = () => {
  for (const f of [manifestPath, legacyManifestPath]) {
    try {
      if (fs.existsSync(f)) return readJson(f);
    } catch (e) { /* siguiente */ }
  }
  return {};
};

// Incrusta payload/shared/tech-leader-core.md donde aparezca {{TECH_LEADER_CORE}}.
// Así tech-leader.md y la skill /pipeline no se desincronizan.
// y reemplaza {{CLAUDE_HOME}} por la referencia portable a la carpeta de config.
const MODELS = readJson(path.join(PAYLOAD, 'models.json'));
const HOME_TOKEN = '{{CLAUDE_HOME}}';
function renderText(txt) {
  if (txt.includes(CORE_TOKEN)) {
    const core = fs.readFileSync(path.join(PAYLOAD, SHARED_DIR, 'tech-leader-core.md'), 'utf8').trim();
    txt = txt.split(CORE_TOKEN).join(core);
  }
  // {{MODEL_SONNET}} → payload/models.json: al salir un modelo nuevo se cambia solo ahí.
  return txt.split(HOME_TOKEN).join(CLAUDE_HOME_REF).replace(/\{\{MODEL_([A-Z]+)\}\}/g, (m, k) => {
    const id = MODELS[k.toLowerCase()];
    if (!id) throw new Error('modelo sin definir en payload/models.json: ' + k);
    return id;
  });
}
function render(rel) {
  const buf = fs.readFileSync(path.join(PAYLOAD, rel));
  if (!/\.md$/i.test(rel)) return buf;
  const txt = buf.toString('utf8');
  if (!txt.includes('{{')) return buf;
  return Buffer.from(renderText(txt), 'utf8');
}

function mdBlock() {
  const body = renderText(fs.readFileSync(path.join(PAYLOAD, 'CLAUDE.md'), 'utf8')).trim();
  return MD_START + '\n' + body + '\n' + MD_END + '\n';
}
const stripOne = (txt, a, b) => txt.replace(new RegExp('\\n*' + a + '[\\s\\S]*?' + b + '\\n?', 'g'), '\n');
const stripBlock = (txt) => stripOne(stripOne(txt, MD_START, MD_END), LEGACY.start, LEGACY.end).replace(/^\n+/, '');

const sameCmd = (a, b) => (IS_WIN ? fwd(String(a)).toLowerCase() === fwd(String(b)).toLowerCase() : String(a) === String(b));

// Windows: node directo (sirve en Git Bash y PowerShell). Linux/macOS: run.sh, que encuentra node aunque
// no esté en el PATH de la app.
function hookCommand(mode) {
  const dir = { home: '$HOME/.claude', env: '$CLAUDE_CONFIG_DIR', abs: fwd(CLAUDE_DIR) }[PATH_MODE];
  return (IS_WIN ? 'node "' + dir + '/hooks/guard.js" ' : 'sh "' + dir + '/hooks/run.sh" ') + mode;
}
// Hooks de instalaciones anteriores (cualquier ruta o lanzador) → se reemplazan, no se duplican.
const isOurHook = (cmd) => /(guard\.js|hooks\/run\.sh)"?\s+(loop|reset|spawn-pre|spawn-start|spawn-done|write-guard|plan-hint|ctx|user-prompt)\s*$/.test(String(cmd || ''));

const setExec = (file, content) => {
  if (!IS_WIN && content.slice(0, 2).toString() === '#!') fs.chmodSync(file, 0o755);
};

// ---------------------------------------------------------------- install
function install() {
  if (!fs.existsSync(PAYLOAD)) throw new Error('Falta la carpeta payload/ junto a install.js');
  log('Destino: ' + CLAUDE_DIR);
  log('Rutas: ' + (PATH_MODE === 'home' ? '$HOME/.claude (portable)' : PATH_MODE === 'env' ? '$CLAUDE_CONFIG_DIR (portable)' : 'absolutas'));
  if (PATH_MODE === 'abs') {
    console.log('AVISO: --target apunta a una carpeta que no es ~/.claude ni $CLAUDE_CONFIG_DIR: los hooks y agentes quedan con la ruta absoluta de esta máquina.');
  }
  const manifest = { version: 1, crew: readJson(path.join(ROOT, 'package.json')).version, files: [], denyAdded: [], hooksAdded: [], envAdded: [], claudeMd: false };
  const prev = loadManifest();

  // 1. archivos (agentes, skill, hook)
  for (const rel of walk(PAYLOAD)) {
    if (SPECIAL.has(rel) || fwd(rel).startsWith(SHARED_DIR + '/')) continue;
    const content = render(rel);
    const dst = path.join(CLAUDE_DIR, rel);
    manifest.files.push(fwd(rel));
    if (fs.existsSync(dst) && fs.readFileSync(dst).equals(content)) {
      log('sin cambios: ' + fwd(rel));
      if (!DRY) setExec(dst, content);
      continue;
    }
    backup(dst);
    log('copia: ' + fwd(rel));
    if (!DRY) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, content);
      setExec(dst, content);
    }
  }
  if (!IS_WIN) {
    manifest.files.push('hooks/node-path');
    if (!DRY) fs.writeFileSync(path.join(CLAUDE_DIR, 'hooks', 'node-path'), process.execPath + '\n');
  }

  // 1b. archivos de una versión anterior que ya no existen en payload (p. ej. agentes renombrados)
  for (const rel of prev.files || []) {
    if (manifest.files.includes(rel)) continue;
    const f = path.join(CLAUDE_DIR, rel);
    if (!fs.existsSync(f)) continue;
    backup(f);
    log('quita (ya no existe en esta versión): ' + rel);
    if (!DRY) {
      fs.unlinkSync(f);
      let d = path.dirname(f);
      while (d !== CLAUDE_DIR && fs.existsSync(d) && fs.readdirSync(d).length === 0) {
        fs.rmdirSync(d);
        d = path.dirname(d);
      }
    }
  }

  // 2. CLAUDE.md global (bloque delimitado, reinstalar lo actualiza)
  if (!has('--no-claude-md')) {
    const file = path.join(CLAUDE_DIR, 'CLAUDE.md');
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const base = stripBlock(cur).trimEnd();
    const next = (base ? base + '\n\n' : '') + mdBlock();
    if (next !== cur) {
      backup(file);
      log('CLAUDE.md: bloque de reglas ' + (cur ? 'agregado/actualizado' : 'creado'));
      writeAtomic(file, next);
    }
    manifest.claudeMd = true;
  }

  // 3. settings.json (merge, nunca pisa lo del usuario)
  if (!has('--no-settings')) {
    const file = path.join(CLAUDE_DIR, 'settings.json');
    let settings;
    try {
      settings = readJson(file);
    } catch (e) {
      console.error('ERROR: settings.json no es JSON válido (' + e.message + '). No lo toco.');
      console.error('Corregilo o corré con --no-settings.');
      process.exit(1);
    }
    const frag = readJson(path.join(PAYLOAD, 'settings.fragment.json'));
    const before = JSON.stringify(settings);

    settings.permissions = settings.permissions || {};
    const deny = (settings.permissions.deny = settings.permissions.deny || []);
    const wanted = [...frag.permissions.deny, ...(has('--no-read-deny') ? [] : frag.permissions.denyReads)];
    for (const d of wanted) {
      if (!deny.includes(d)) {
        deny.push(d);
        manifest.denyAdded.push(d);
      }
    }

    // env: GDC_AGENT=1 marca los comandos de Claude Code (lo leen los git hooks del proyecto).
    // No pisa un valor del usuario; solo se registra lo que agregamos nosotros.
    manifest.envAdded = (prev.envAdded || []).filter((k) => settings.env && k in settings.env);
    for (const [k, v] of Object.entries(frag.env || {})) {
      settings.env = settings.env || {};
      if (!(k in settings.env)) {
        settings.env[k] = v;
        manifest.envAdded.push(k);
      }
    }

    settings.hooks = settings.hooks || {};
    // Migración: quitar nuestros hooks anteriores cuyo comando ya no es el actual (p. ej. ruta absoluta vieja).
    const prevCmds = (prev.hooksAdded || []).map((h) => h.command);
    for (const [event, groups] of Object.entries(settings.hooks)) {
      if (!Array.isArray(groups)) continue;
      for (const g of groups) {
        g.hooks = (g.hooks || []).filter((h) => {
          const ours = prevCmds.some((c) => sameCmd(c, h.command)) && isOurHook(h.command);
          const wanted = (frag.hooks[event] || []).some((it) => sameCmd(hookCommand(it.command), h.command));
          return !ours || wanted;
        });
      }
      settings.hooks[event] = groups.filter((g) => (g.hooks || []).length);
      if (!settings.hooks[event].length) delete settings.hooks[event];
    }
    for (const [event, items] of Object.entries(frag.hooks)) {
      const groups = (settings.hooks[event] = settings.hooks[event] || []);
      for (const it of items) {
        const command = hookCommand(it.command);
        const existing = groups.find((g) => (g.hooks || []).some((h) => sameCmd(h.command, command)));
        if (existing) {
          // reinstalación: actualizar el matcher si cambió (solo si el grupo es solo nuestro)
          if (it.matcher && existing.matcher !== it.matcher && existing.hooks.length === 1) existing.matcher = it.matcher;
          continue;
        }
        const hook = { type: 'command', command };
        if (PATH_MODE === 'env') hook.shell = 'bash'; // $CLAUDE_CONFIG_DIR no existe así en PowerShell
        const group = { hooks: [hook] };
        if (it.matcher) group.matcher = it.matcher;
        groups.push(group);
        manifest.hooksAdded.push({ event, command });
      }
    }

    // conservar lo agregado por una instalación previa (no se pierde al reinstalar)
    manifest.denyAdded = [...new Set([...(prev.denyAdded || []), ...manifest.denyAdded])];
    // solo los que siguen presentes (los migrados ya no están)
    const present = (h) => ((settings.hooks || {})[h.event] || []).some((g) => (g.hooks || []).some((x) => sameCmd(x.command, h.command)));
    manifest.hooksAdded = [
      ...(prev.hooksAdded || []).filter(present),
      ...manifest.hooksAdded.filter((h) => !(prev.hooksAdded || []).some((p) => p.event === h.event && sameCmd(p.command, h.command))),
    ];

    if (JSON.stringify(settings) !== before) {
      backup(file);
      log('settings.json: +' + manifest.denyAdded.length + ' deny, hooks de guard.js' + (manifest.envAdded.length ? ', env ' + manifest.envAdded.join(',') : ''));
      writeAtomic(file, JSON.stringify(settings, null, 2) + '\n');
    } else {
      log('settings.json: sin cambios');
    }
  } else {
    manifest.denyAdded = prev.denyAdded || [];
    manifest.hooksAdded = prev.hooksAdded || [];
    manifest.envAdded = prev.envAdded || [];
  }

  writeAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  if (fs.existsSync(legacyManifestPath)) {
    log('migra manifiesto: ' + LEGACY.manifest + ' → ' + MANIFEST);
    if (!DRY) fs.unlinkSync(legacyManifestPath);
  }

  if (has('--tools') && !DRY) {
    console.log('\nHerramientas:');
    const r = spawnSync(
      process.execPath,
      [path.join(CLAUDE_DIR, 'tools', 'ensure-tools.js'), '--dir', path.join(CLAUDE_DIR, 'tools')],
      { stdio: 'inherit' }
    );
    if (r.status !== 0) console.log('Algunas herramientas fallaron; reintentá con: node "' + fwd(path.join(CLAUDE_DIR, 'tools', 'ensure-tools.js')) + '"');
  } else if (!has('--tools')) {
    console.log('\nHerramientas de análisis: node "' + fwd(path.join(CLAUDE_DIR, 'tools', 'ensure-tools.js')) + '"  (o reinstalar con --tools)');
  }

  console.log('\nListo. Reiniciá Claude Code y probá:');
  console.log('  claude --agent tech-leader     (CLI)');
  console.log('  /pipeline <tarea>              (Desktop / sesión normal)');
}

// -------------------------------------------------------------- uninstall
function uninstall() {
  const m = loadManifest();
  if (!m.files) {
    console.log('No encontré ' + MANIFEST + ' en ' + CLAUDE_DIR + '. Nada que desinstalar.');
    return;
  }
  log('Destino: ' + CLAUDE_DIR);
  for (const rel of m.files) {
    const f = path.join(CLAUDE_DIR, rel);
    if (!fs.existsSync(f)) continue;
    backup(f);
    log('borra: ' + rel);
    if (!DRY) {
      fs.unlinkSync(f);
      let d = path.dirname(f);
      while (d !== CLAUDE_DIR && fs.existsSync(d) && fs.readdirSync(d).length === 0) {
        fs.rmdirSync(d);
        d = path.dirname(d);
      }
    }
  }

  const md = path.join(CLAUDE_DIR, 'CLAUDE.md');
  if (m.claudeMd && fs.existsSync(md)) {
    const cur = fs.readFileSync(md, 'utf8');
    const next = stripBlock(cur).trimEnd();
    if (next !== cur.trimEnd()) {
      backup(md);
      log('CLAUDE.md: quito bloque');
      if (!DRY) next ? writeAtomic(md, next + '\n') : fs.unlinkSync(md);
    }
  }

  const sf = path.join(CLAUDE_DIR, 'settings.json');
  if (fs.existsSync(sf) && ((m.denyAdded || []).length || (m.hooksAdded || []).length || (m.envAdded || []).length)) {
    const s = readJson(sf);
    const before = JSON.stringify(s);
    if (s.permissions && Array.isArray(s.permissions.deny)) {
      s.permissions.deny = s.permissions.deny.filter((d) => !(m.denyAdded || []).includes(d));
      if (!s.permissions.deny.length) delete s.permissions.deny;
      if (!Object.keys(s.permissions).length) delete s.permissions;
    }
    for (const { event, command } of m.hooksAdded || []) {
      const groups = (s.hooks && s.hooks[event]) || [];
      for (const g of groups) g.hooks = (g.hooks || []).filter((h) => !sameCmd(h.command, command));
      s.hooks[event] = groups.filter((g) => (g.hooks || []).length);
      if (!s.hooks[event].length) delete s.hooks[event];
    }
    if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
    for (const k of m.envAdded || []) if (s.env) delete s.env[k];
    if (s.env && !Object.keys(s.env).length) delete s.env;
    if (JSON.stringify(s) !== before) {
      backup(sf);
      log('settings.json: quito deny y hooks agregados');
      writeAtomic(sf, JSON.stringify(s, null, 2) + '\n');
    }
  }

  for (const f of [manifestPath, legacyManifestPath]) if (!DRY && fs.existsSync(f)) fs.unlinkSync(f);
  console.log('\nDesinstalado.');
}

// ------------------------------------------------------------------ update
// Siempre instala la rama principal del repo en GitHub, sin importar en cuál esté parada esta carpeta.
// Parada en otra rama, no la cambia ni toca lo que haya sin commitear: baja la principal a una carpeta temporal.
function update() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    console.log('AVISO: esta carpeta no es un clon de git: se reinstala la versión que hay acá.');
    return reinstall(ROOT);
  }
  const git = (a, o) => spawnSync('git', a, Object.assign({ cwd: ROOT, encoding: 'utf8' }, o));
  const out = (a) => {
    const r = git(a);
    return r.status === 0 ? r.stdout.trim() : '';
  };
  const wanted = optVal('--branch');
  if (has('--branch') && (!wanted || wanted.startsWith('-') || git(['check-ref-format', '--branch', wanted]).status !== 0)) throw new Error('--branch espera el nombre de una rama');
  const remote = out(['remote']).split(/\s+/).includes('origin') ? 'origin' : out(['remote']).split(/\s+/)[0];
  if (!remote) throw new Error('este clon no tiene remoto: reinstalá sin --update');
  // La principal la dice GitHub; sin eso, lo último que supo este clon.
  const main = (/^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(out(['ls-remote', '--symref', remote, 'HEAD'])) || [])[1] ||
    out(['symbolic-ref', '--short', 'refs/remotes/' + remote + '/HEAD']).replace(remote + '/', '') || 'main';
  const branch = wanted || main;
  const here = out(['symbolic-ref', '--short', 'HEAD']);
  const label = branch + (branch === main ? ' (rama principal)' : '');

  if (here === branch && out(['status', '--porcelain', '--untracked-files=no'])) throw new Error('el repo tiene cambios sin commitear; commitealos o reinstalá sin --update');
  log('actualizar desde ' + remote + '/' + label + (here === branch ? '' : '; esta carpeta sigue en ' + (here || 'un commit suelto') + ', sin cambios'));
  if (DRY) return here === branch ? reinstall(ROOT) : undefined;
  if (git(['fetch', remote, 'refs/heads/' + branch], { stdio: 'inherit' }).status !== 0) throw new Error('no pude bajar ' + branch + ' de ' + remote + '; no se instaló nada');
  const got = out(['rev-parse', 'FETCH_HEAD']);

  // Una versión sin mergear puede ser más nueva que la principal: volver atrás tiene que ser a propósito.
  const have = loadManifest().crew;
  let next = '';
  try { next = JSON.parse(out(['show', got + ':package.json'])).version; } catch (e) { /* sin versión: no se compara */ }
  if (!wanted && have && next && older(next, have)) {
    throw new Error(label + ' tiene la versión ' + next + ' y ya tenés instalada la ' + have + '. ¿Falta mergear? No se instaló nada.\n' +
      '  Instalar lo que hay en esta carpeta: node install.js\n  Volver a la ' + next + ' igual: node install.js --update --branch ' + branch);
  }

  if (here === branch) {
    if (git(['merge', '--ff-only', got], { stdio: 'inherit' }).status !== 0) throw new Error('tu rama ' + branch + ' tiene commits que no están en ' + remote + '; no se instaló nada');
    return reinstall(ROOT);
  }
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-update-')), 'repo');
  try {
    if (git(['worktree', 'add', '--detach', tmp, got], { stdio: 'ignore' }).status !== 0) throw new Error('no pude preparar ' + branch + '; no se instaló nada');
    reinstall(tmp);
  } finally {
    git(['worktree', 'remove', '--force', tmp]);
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
    git(['worktree', 'prune']);
  }
}

const older = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};

// En un proceso nuevo: puede haber cambiado este mismo script.
function reinstall(from) {
  const rest = args.filter((a, i) => a !== '--update' && a !== '--branch' && args[i - 1] !== '--branch');
  const r = spawnSync(process.execPath, [path.join(from, 'install.js')].concat(rest), { stdio: 'inherit' });
  if (r.status !== 0) {
    process.exitCode = r.status || 1;
    return;
  }
  const tools = path.join(CLAUDE_DIR, 'tools');
  if (!DRY && !has('--tools') && fs.existsSync(path.join(tools, 'state.json'))) {
    spawnSync(process.execPath, [path.join(tools, 'ensure-tools.js'), '--update', '--dir', tools], { stdio: 'inherit' });
  }
}

// ------------------------------------------------------------------ check
function check() {
  let bad = 0;
  const row = (ok, msg) => {
    if (ok === false) bad++;
    console.log((ok === false ? 'FALLA  ' : ok ? 'ok     ' : 'aviso  ') + msg);
  };
  const m = loadManifest();
  row(!!m.files, 'instalado en ' + CLAUDE_DIR + (m.crew ? ' (versión ' + m.crew + ')' : ''));
  const diff = walk(PAYLOAD).filter((rel) => {
    if (SPECIAL.has(rel) || fwd(rel).startsWith(SHARED_DIR + '/')) return false;
    const dst = path.join(CLAUDE_DIR, rel);
    return !fs.existsSync(dst) || !fs.readFileSync(dst).equals(render(rel));
  });
  row(!diff.length, diff.length ? 'distintos a este repo: ' + diff.map(fwd).slice(0, 6).join(', ') + (diff.length > 6 ? '…' : '') + ' → node install.js' : 'archivos al día');
  let s = {};
  try {
    s = readJson(path.join(CLAUDE_DIR, 'settings.json'));
  } catch (e) {
    row(false, 'settings.json inválido: ' + e.message);
  }
  const frag = readJson(path.join(PAYLOAD, 'settings.fragment.json'));
  const missing = [];
  for (const [ev, items] of Object.entries(frag.hooks)) {
    for (const it of items) {
      if (!((s.hooks || {})[ev] || []).some((g) => (g.hooks || []).some((h) => sameCmd(h.command, hookCommand(it.command))))) missing.push(it.command);
    }
  }
  row(!missing.length, missing.length ? 'hooks sin registrar: ' + missing.join(', ') : 'hooks registrados');
  // Prueba real: un push de un agente tiene que salir con 2, también con el PATH mínimo de una app de escritorio.
  if (!missing.length) {
    const env = Object.assign({}, process.env, IS_WIN ? {} : { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
    const input = JSON.stringify({ session_id: 'gdc-check-' + process.pid, cwd: ROOT, agent_id: 'check', agent_type: 'dev-coder', tool_name: 'Bash', tool_input: { command: 'git push' } });
    const r = IS_WIN
      ? spawnSync(process.execPath, [path.join(CLAUDE_DIR, 'hooks', 'guard.js'), 'loop'], { input, encoding: 'utf8' })
      : spawnSync('sh', ['-c', hookCommand('loop')], { input, encoding: 'utf8', env });
    row(r.status === 2, r.status === 2 ? 'los hooks corren y bloquean' : 'los hooks no bloquean (exit ' + r.status + '): ' + String(r.stderr).trim().slice(0, 200));
  }
  const g = spawnSync('git', ['--version'], { encoding: 'utf8' });
  row(g.status === 0, g.status === 0 ? g.stdout.trim() : 'falta git');
  row(true, 'node ' + process.version + ' · ' + process.platform + '-' + process.arch);
  const c = spawnSync('claude', ['--version'], { encoding: 'utf8', shell: IS_WIN });
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(c.stdout || '');
  const num = (x) => x.split('.').reduce((a, n) => a * 1e4 + +n, 0);
  if (!v) row(null, 'no encontré "claude" en el PATH (normal si solo usás Desktop)');
  else row(num(v[0]) >= num(CLAUDE_MIN) ? true : null, 'Claude Code ' + v[0] + (num(v[0]) >= num(CLAUDE_MIN) ? '' : ': actualizar a ' + CLAUDE_MIN + ' o superior (modelos 5.6 y effort por llamada)'));
  process.exitCode = bad ? 1 : 0;
}

try {
  if (has('--check')) check();
  else if (has('--update')) update();
  else if (has('--uninstall')) uninstall();
  else install();
} catch (e) {
  console.error('ERROR: ' + e.message);
  process.exit(1);
}
