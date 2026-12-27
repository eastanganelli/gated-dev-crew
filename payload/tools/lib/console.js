'use strict';
/*
 * console.js (lib) — qué puede correr el Tech Leader en la consola sin preguntar.
 *
 * Libre: mirar (ls, cat, grep, git de lectura, versiones, docker ps…), correr lo del proyecto (npm run, npm test,
 * node archivo.js, los comandos del CLAUDE.md) y las tools del equipo. Lo demás no se prohíbe: se le pregunta al
 * humano. Lo prohibido de verdad (git de escritura, push, publicar, autorizaciones) lo decide guard.js antes.
 */
const fs = require('fs');
const path = require('path');

const READ = new Set(['ls', 'dir', 'pwd', 'cd', 'echo', 'printf', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'tree', 'stat', 'file', 'du', 'df', 'which', 'where', 'whereis', 'type',
  'uniq', 'cut', 'tr', 'nl', 'column', 'diff', 'cmp', 'comm', 'jq', 'basename', 'dirname', 'realpath', 'readlink', 'uname', 'whoami', 'true', 'false', 'test', '[', 'ps', 'git',
  'get-childitem', 'get-content', 'select-string', 'measure-object', 'test-path', 'get-location', 'get-command', 'select-object', 'sort-object', 'where-object', 'format-table', 'gci', 'gc', 'sls']);
const PM = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PM_READ = new Set(['ls', 'list', 'll', 'la', 'outdated', 'view', 'info', 'show', 'why', 'explain', 'root', 'bin', 'prefix', 'help', 'ping']);
const ENDLESS = /(^|[:_-])(dev|start|serve|watch|preview)($|[:_-])/i; // no terminan: dejarían al Tech Leader colgado
const RISKY = /(^|[:_-])(deploy|publish|release-?it|push|migrate|seed|reset|drop|clean)($|[:_-])/i;

const progOf = (t) => String(t || '').replace(/\\/g, '/').split('/').pop().replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();

// Redirecciones a un archivo, sin contar lo que está entre comillas. Las que solo juntan o tiran salida no escriben.
function writesTo(cmd) {
  const bare = String(cmd).replace(/\\["'\\]/g, '').replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
  for (const m of bare.matchAll(/(?:^|[^<>=-])(?:\d|&)?>{1,2}\|?\s*(&?[^\s;&|<>()]*)/g)) if (!/^(&\d|&-|\/dev\/null|\/dev\/stderr|nul|\$null)$/i.test(m[1])) return m[1] || 'un archivo';
  return '';
}
// Sin "2>&1" y similares: el & no separa comandos ahí.
const plain = (cmd) => String(cmd).replace(/\d?>&\d|&>{1,2}\s*\/dev\/null|\d?>{1,2}\s*(\/dev\/null|nul\b|\$null)/gi, ' ');

// Lo que cambia cómo corre todo el comando: sudo y variables que cargan código o cambian qué programa se ejecuta.
function around(cmd) {
  const bare = String(cmd).replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
  if (/(^|[;&|(\n]\s*)(sudo|doas|su|runas)\s/.test(bare)) return 'corre como administrador';
  const v = /(?:^|[;&|(\n]\s*|\benv\s+)(?:\w+=\S*\s+)*(NODE_OPTIONS|NODE_PATH|LD_\w+|DYLD_\w+|PATH|BASH_ENV|ENV|PAGER|GIT_\w+|npm_config_\w+)=/i.exec(bare);
  return v ? 'cambia ' + v[1] + ', que decide qué se ejecuta' : '';
}

// do rm x, if npm test: sin la palabra del shell.
function bare(s) {
  while (/^(do|then|else|elif|if|while|until|!|\{|\()$/.test(s[0] || '')) s = s.slice(1);
  return s;
}

// Qué autorizar para no volver a preguntar: corto, pero sin abrir de más.
function hint(s) {
  const p = progOf(s[0]);
  // De lo que es de mirar, solo se autoriza ese comando exacto: "find ." abriría también find . -delete.
  if (READ.has(p) || /^(find|fd|sort|sed|date|tree)$/.test(p)) return s.every((x) => /^[\w.:@/=*-]+$/.test(x)) && s.join(' ').length < 80 ? s.join(' ') : '';
  const n = PM.has(progOf(s[0])) && /^(run|run-script|exec)$/.test(s[1] || '') ? 3 : 2;
  return s.slice(0, n).filter((x, i) => !i || /^[\w.:@/-]+$/.test(x)).join(' ');
}

function readJson(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return null; }
}

// Un script del package.json vale lo que ejecuta.
function script(name, ctx) {
  if (!name) return ''; // "npm run" solo los lista
  const s = ((readJson(path.join(ctx.cwd, 'package.json')) || readJson(path.join(ctx.root, 'package.json')) || {}).scripts || {})[name];
  if (s && ctx.risky(s)) return 'npm run ' + name + ' publica o cambia algo afuera: ' + s.slice(0, 80);
  if (RISKY.test(name)) return 'npm run ' + name + (s ? ' ejecuta: ' + s.slice(0, 80) : '');
  if (ENDLESS.test(name)) return 'npm run ' + name + ' puede quedar corriendo sin terminar';
  return '';
}

/*
 * Motivo para preguntar por un comando suelto, o '' si es libre.
 * s: tokens, sin asignaciones ni prefijos. ctx: { cwd, root, own(s), project: [comandos del CLAUDE.md], risky(txt) }
 */
function reason(s, ctx) {
  if (!s.length || /^(for|done|fi|\}|\))$/.test(s[0])) return '';
  const p = progOf(s[0]);
  const a = s.slice(1);
  const flag = (re) => a.find((x) => re.test(x));
  if (ctx.own(s)) return '';
  const line = s.join(' ');
  if (!ctx.outside && ctx.project.some((c) => line === c || line.startsWith(c + ' '))) return '';
  if (a.length === 1 && /^(--version|-v|-V|version|--help|-h)$/.test(a[0])) return '';
  if (p === 'find' || p === 'fd') return flag(/^(-delete|-exec(dir)?|-ok(dir)?|-fprint.*|-fls|-x|-X|--exec.*)$/) ? p + ' que borra o ejecuta' : '';
  if (p === 'sort') return flag(/^(-o|--output)/) ? 'sort que escribe un archivo' : '';
  if (p === 'sed') return flag(/^(-n|--quiet|--silent)$/) && !flag(/^(-\w*i|--in-place)/) && !/\bw\s+\S/.test(line) ? '' : 'sed que puede cambiar archivos';
  if (p === 'date') return flag(/^(-s|--set)/) ? 'date que cambia el reloj' : '';
  if (p === 'rg' && flag(/^--pre/)) return 'rg que ejecuta otro programa';
  if (p === 'git' && flag(/^(--output|--ext-diff|--textconv|--open-files-in-pager|-O)/)) return 'git que escribe un archivo o ejecuta otro programa';
  if (p === 'tree' && flag(/^-o/)) return 'tree que escribe un archivo';
  if (p === 'uniq' && a.filter((x) => !x.startsWith('-')).length > 1) return 'uniq que escribe un archivo';
  if (READ.has(p)) return '';
  if (ctx.outside) return p + ' en una carpeta de afuera del proyecto';

  if (PM.has(p)) {
    const i = a.findIndex((x) => !x.startsWith('-'));
    const sub = i < 0 ? '' : a[i];
    const rest = a.slice(i + 1).filter((x) => !x.startsWith('-'));
    if (flag(/^(-g|--global|--prefix|-C|--dir|--cwd)/)) return p + ' fuera de este proyecto';
    if (/^(run|run-script)$/.test(sub)) return script(rest[0], ctx);
    if (/^(test|t|tst)$/.test(sub)) return script('test', ctx);
    if (sub === 'ci' || (/^(install|i)$/.test(sub) && !rest.length) || (p === 'yarn' && !sub)) return '';
    if (PM_READ.has(sub)) return '';
    if (sub === 'audit') return rest.includes('fix') ? p + ' audit fix cambia dependencias' : '';
    if (p !== 'npm' && ((readJson(path.join(ctx.cwd, 'package.json')) || {}).scripts || {})[sub]) return script(sub, ctx);
    if (/^(install|i|add|remove|rm|uninstall|un|update|up|upgrade|dedupe)$/.test(sub)) return p + ' ' + sub + ' cambia las dependencias del proyecto';
    return p + (sub ? ' ' + sub : '');
  }
  if (p === 'npx' || p === 'bunx') {
    const pkg = a.find((x) => !x.startsWith('-')) || '';
    const local = pkg && /^[\w.-]+$/.test(pkg) && [ctx.cwd, ctx.root].some((d) => ['', '.cmd'].some((x) => fs.existsSync(path.join(d, 'node_modules', '.bin', pkg + x))));
    return local && !flag(/^(-c|--call|-p|--package)/) ? '' : p + ' ' + pkg + ' baja y ejecuta un paquete que no está en el proyecto';
  }
  if (p === 'node') {
    if (flag(/^(-e|--eval|-p|--print|-pe|-r|--require|--import|--loader|--experimental-loader)(=|$)/)) return 'node que ejecuta código escrito en el momento';
    if (flag(/^(--test|--check|-c)$/)) return '';
    const f = a.find((x) => !x.startsWith('-'));
    if (!f) return 'node sin un archivo';
    const abs = path.resolve(ctx.cwd, f);
    const rel = path.relative(ctx.root, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return 'un script de afuera del proyecto: ' + f;
    return '';
  }
  if (p === 'docker' || p === 'podman') {
    const w = a.filter((x) => !x.startsWith('-'));
    const c = w[0] === 'compose' ? a.slice(a.indexOf('compose') + 1).find((x) => /^(ps|logs|config|ls|images|top|version|up|run|down|exec|build|rm|stop|start|restart|pull|push|kill|create|cp)$/.test(x)) : w[0];
    return /^(ps|images|logs|version|info|inspect|config|ls|top|stats|history|port)$/.test(c || '') && !(c === 'stats' && !flag(/^--no-stream$/)) ? '' : p + ' ' + w.slice(0, 2).join(' ');
  }
  return p;
}

module.exports = { reason, bare, around, hint, writesTo, plain, progOf };
