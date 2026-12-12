// Definición de cada rol: prompt, herramientas, reglas de permiso y política de escritura.
import fs from 'node:fs';
import path from 'node:path';
import { HARNESS_DIR } from './config.mjs';
import { SCHEMAS } from './schemas.mjs';
import { norm } from './util.mjs';

const ALWAYS_OFF = ['Agent', 'Task', 'WebFetch', 'WebSearch', 'NotebookEdit', 'AskUserQuestion', 'Skill', 'TodoWrite', 'EnterPlanMode', 'ExitPlanMode'];
const READ = ['Read', 'Grep', 'Glob'];

const promptCache = new Map();
function prompt(name) {
  if (!promptCache.has(name)) {
    const dir = path.join(HARNESS_DIR, 'prompts');
    const common = fs.readFileSync(path.join(dir, '_common.md'), 'utf8');
    promptCache.set(name, fs.readFileSync(path.join(dir, name + '.md'), 'utf8') + '\n' + common);
  }
  return promptCache.get(name);
}

// Regla Bash para un *_cmd: prefijo antes de {files} + comodín.
function bashRules(cmd) {
  if (!cmd) return [];
  const pre = cmd.split('{files}')[0].trim();
  return [...new Set(['Bash(' + pre + ')', 'Bash(' + pre + ' *)'])];
}

const fileRules = (files) => files.flatMap((f) => ['Edit(./' + norm(f) + ')', 'Write(./' + norm(f) + ')']);
const globRules = (globs) => globs.flatMap((g) => {
  const p = g.includes('/') ? './' + g : './**/' + g;
  return ['Edit(' + p + ')', 'Write(' + p + ')'];
});

// Devuelve el spec que consumen los backends.
// ctx: { cfg, files?, hard? }
export function roleSpec(role, ctx) {
  const { cfg } = ctx;
  const r = cfg.roles[role];
  const tune = ctx.hard && r.hard ? { ...r, ...r.hard } : r;
  const c = cfg.commands;
  let allowed = [...READ];
  let disallowed = [...ALWAYS_OFF];
  let write = null; // política para scope.violations; null = no puede escribir nada

  switch (role) {
    case 'planner':
    case 'reviewer':
      disallowed.push('Edit', 'Write');
      write = { files: [] };
      break;
    case 'dev':
      allowed.push(...fileRules(ctx.files), ...bashRules(c.build));
      write = { files: ctx.files, denyGlobs: [...cfg.testGlobs, ...cfg.docGlobs] };
      break;
    case 'debugger':
      allowed.push(...fileRules(ctx.files), ...bashRules(c.build), ...bashRules(c.test), ...bashRules(c.lint));
      write = { files: ctx.files, denyGlobs: [...cfg.testGlobs, ...cfg.docGlobs] };
      break;
    case 'qa':
      allowed.push(...globRules(cfg.testGlobs), ...bashRules(c.test));
      write = { globs: cfg.testGlobs };
      break;
    case 'documenter':
      disallowed.push('Bash');
      allowed.push(...globRules(cfg.docGlobs), ...fileRules(ctx.files || []));
      write = { globs: cfg.docGlobs, files: ctx.files || [] };
      break;
    default:
      throw new Error('rol desconocido: ' + role);
  }
  return {
    role,
    systemPrompt: prompt(role),
    schema: SCHEMAS[role],
    model: tune.model,
    effort: tune.effort,
    maxTurns: tune.maxTurns,
    maxBudgetUsd: tune.maxBudgetUsd,
    allowedTools: [...new Set(allowed)],
    disallowedTools: disallowed,
    write,
  };
}
