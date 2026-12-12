// Utilidades: globs, rutas, ejecución de comandos, recorte de salida.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

export const norm = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');

export function rel(root, p) {
  const abs = path.isAbsolute(p) ? p : path.join(root, p);
  return norm(path.relative(root, abs));
}

// glob mínimo: ** (cualquier profundidad), * y ? (sin /). Sin / en el patrón → se compara con el nombre.
export function globToRe(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      if (g[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', process.platform === 'win32' ? 'i' : '');
}

export function matchAny(p, globs) {
  const f = norm(p);
  return globs.some((g) => (g.includes('/') ? globToRe(g).test(f) : globToRe(g).test(f.split('/').pop())));
}

export function tail(text, n = 40) {
  const lines = String(text || '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.length > n ? ['… (' + (lines.length - n) + ' líneas omitidas)'].concat(lines.slice(-n)).join('\n') : lines.join('\n');
}

const q = (s) => (process.platform === 'win32' ? '"' + s.replace(/"/g, '""') + '"' : "'" + s.replace(/'/g, "'\\''") + "'");

// Reemplaza {files} por las rutas citadas. Devuelve null si el comando necesita archivos y no hay.
export function withFiles(cmd, files) {
  if (!cmd) return null;
  if (!cmd.includes('{files}')) return cmd;
  if (!files || !files.length) return null;
  return cmd.replace(/\{files\}/g, files.map(q).join(' '));
}

// Comando de shell (los *_cmd del proyecto son strings de shell). Nunca rechaza: devuelve el código.
export function sh(cmd, { cwd, timeoutSec = 900, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, ...env }, windowsHide: true });
    let out = '';
    const add = (d) => {
      out += d;
      if (out.length > 2e6) out = out.slice(-1e6);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const t = setTimeout(() => {
      out += '\n[gdc] timeout ' + timeoutSec + 's: proceso terminado';
      child.kill('SIGTERM');
    }, timeoutSec * 1000);
    child.on('error', (e) => {
      clearTimeout(t);
      resolve({ code: 127, out: String(e.message) });
    });
    child.on('close', (code) => {
      clearTimeout(t);
      resolve({ code: code ?? 1, out });
    });
  });
}

export function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}
