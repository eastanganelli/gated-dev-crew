// Configuración: comandos del CLAUDE.md del proyecto + overrides de .gdc/config.json + defaults.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HARNESS_DIR = path.resolve(HERE, '..');

export const CMD_KEYS = ['build', 'test', 'fmt', 'lint', 'sast', 'sca', 'secrets'];

// Fuente única de versiones, compartida con el instalador.
const MODELS = JSON.parse(fs.readFileSync(path.resolve(HARNESS_DIR, '..', 'payload', 'models.json'), 'utf8'));

// model/effort/maxTurns/maxBudgetUsd por rol. `hard` se usa en tasks marcados hard por el planner.
export const DEFAULT_ROLES = {
  planner: { model: MODELS.sonnet, effort: 'medium', maxTurns: 20, maxBudgetUsd: 1.5 },
  dev: { model: MODELS.sonnet, effort: 'medium', maxTurns: 25, maxBudgetUsd: 2, hard: { model: MODELS.opus, effort: 'high' } },
  qa: { model: MODELS.sonnet, effort: 'medium', maxTurns: 20, maxBudgetUsd: 1.5 },
  debugger: { model: MODELS.sonnet, effort: 'high', maxTurns: 20, maxBudgetUsd: 2, hard: { model: MODELS.opus, effort: 'high' } },
  reviewer: { model: MODELS.sonnet, effort: 'medium', maxTurns: 12, maxBudgetUsd: 1 },
  documenter: { model: MODELS.haiku, effort: 'low', maxTurns: 12, maxBudgetUsd: 0.5 },
};

const DEFAULTS = {
  backend: 'auto', // auto | sdk | cli
  claudePath: 'claude', // solo backend cli
  systemPrompt: 'role', // role (prompt corto del rol, menos tokens) | preset (prompt de Claude Code + rol)
  budgetUsd: 15, // tope de toda la corrida (estimación del cliente)
  maxCycles: 2, // ciclos de debugger por falla
  checkpointTasks: 3, // más tasks que esto → pide OK antes de ejecutar
  commandTimeoutSec: 900,
  testGlobs: ['**/*_test.*', '**/*.test.*', '**/*.spec.*', '**/test_*.py', '**/tests/**', '**/test/**', '**/__tests__/**', '**/Tests/**', '**/*Tests/**', '**/*.Tests/**'],
  docGlobs: ['README*', '**/README*', 'docs/**', 'CHANGELOG*', '**/CHANGELOG*'],
  manifestGlobs: ['**/package.json', '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/requirements*.txt', '**/poetry.lock', '**/pyproject.toml', '**/Pipfile.lock', '**/*.csproj', '**/packages.lock.json', '**/Directory.Packages.props', '**/pubspec.yaml', '**/pubspec.lock', '**/platformio.ini', '**/go.mod', '**/go.sum', '**/Cargo.toml', '**/Cargo.lock', '**/Packages/manifest.json', '**/packages-lock.json'],
  roles: {},
};

export function claudeHome() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

// diff-findings.js y ensure-tools.js: los instalados en ~/.claude/tools, o los del repo.
export function toolsDir() {
  const installed = path.join(claudeHome(), 'tools');
  if (fs.existsSync(path.join(installed, 'diff-findings.js'))) return installed;
  return path.resolve(HARNESS_DIR, '..', 'payload', 'tools');
}

export function gitRoot(dir) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return path.resolve(r.stdout.trim());
}

// `build_cmd: <cmd>` en el CLAUDE.md del proyecto (mismo formato que las plantillas de gated-dev-crew).
export function parseClaudeMd(root) {
  const out = {};
  for (const name of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md')]) {
    const f = path.join(root, name);
    if (!fs.existsSync(f)) continue;
    const txt = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of txt.matchAll(/^\s*(?:[-*]\s*)?`?(\w+)_cmd`?\s*:\s*(.+?)\s*$/gm)) {
      const key = m[1].toLowerCase();
      if (CMD_KEYS.includes(key) && !(key in out)) out[key] = m[2].replace(/^`(.*)`$/, '$1').trim();
    }
  }
  return out;
}

function readJson(f) {
  if (!fs.existsSync(f)) return {};
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    throw new Error(f + ': JSON inválido (' + e.message + ')');
  }
}

export function loadConfig(root, cli = {}) {
  const user = readJson(path.join(claudeHome(), 'gdc-harness.json'));
  const proj = readJson(path.join(root, '.gdc', 'config.json'));
  const cfg = { ...DEFAULTS, ...user, ...proj };
  for (const k of ['backend', 'claudePath', 'budgetUsd']) if (cli[k] !== undefined) cfg[k] = cli[k];

  const home = claudeHome().replace(/\\/g, '/');
  const sub = (s) => (s == null ? s : String(s).replace(/\{\{CLAUDE_HOME\}\}/g, home));
  const commands = { ...parseClaudeMd(root), ...(proj.commands || {}) };
  for (const k of Object.keys(commands)) {
    commands[k] = sub(commands[k]);
    if (!commands[k] || /^none$/i.test(commands[k])) commands[k] = null;
  }
  cfg.commands = commands;

  cfg.roles = {};
  for (const [role, d] of Object.entries(DEFAULT_ROLES)) {
    const merged = { ...d, ...(user.roles || {})[role], ...(proj.roles || {})[role] };
    merged.hard = { ...(d.hard || {}), ...(merged.hard || {}) };
    for (const k of ['model']) {
      if (MODELS[merged[k]]) merged[k] = MODELS[merged[k]];
      if (MODELS[merged.hard[k]]) merged.hard[k] = MODELS[merged.hard[k]];
    }
    cfg.roles[role] = merged;
  }
  cfg.root = root;
  cfg.tools = toolsDir();
  cfg.toolsBin = path.join(claudeHome(), 'tools', 'bin');
  return cfg;
}
