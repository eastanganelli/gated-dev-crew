'use strict';
/*
 * commit-msg.js — estándar de mensajes: Conventional Commits 1.0.0.
 * El mismo título se usa como nombre del task en .gdc/plan.json: el tipo decide el pipeline
 * y, una vez commiteado, el historial de git es el registro del task.
 */
const TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'style', 'build', 'ci', 'chore', 'revert'];
const TITLE_MAX = 72;
const TITLE_RE = /^([a-z]+)(?:\(([a-z0-9][a-z0-9._/-]*)\))?(!)?: (\S.*)$/;

function parseTitle(title) {
  const m = TITLE_RE.exec(String(title || ''));
  return m ? { type: m[1], scope: m[2] || '', breaking: !!m[3], subject: m[4] } : null;
}

// Lista de errores del título (vacía = válido).
function lintTitle(title) {
  const t = String(title || '');
  const p = parseTitle(t);
  if (!p) return ['formato: <tipo>(<scope>)?: <descripción> — tipos: ' + TYPES.join(', ')];
  const out = [];
  if (!TYPES.includes(p.type)) out.push('tipo "' + p.type + '" desconocido (' + TYPES.join(', ') + ')');
  if (t.length > TITLE_MAX) out.push('título de ' + t.length + ' caracteres (máximo ' + TITLE_MAX + ')');
  if (/[.\s]$/.test(t)) out.push('sin punto ni espacio final');
  if (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]/.test(p.subject)) out.push('la descripción empieza en minúscula');
  return out;
}

// Mensaje completo. Ignora comentarios de git y los mensajes que genera git (merge, revert, fixup).
function lintMessage(msg) {
  const lines = String(msg || '').split(/\r?\n/);
  const scissors = lines.findIndex((l) => /^# -+ >8 -+/.test(l));
  const body = (scissors >= 0 ? lines.slice(0, scissors) : lines).filter((l) => !l.startsWith('#'));
  while (body.length && !body[0].trim()) body.shift();
  if (!body.length) return ['mensaje vacío'];
  if (/^(Merge |Revert "|fixup! |squash! |amend! )/.test(body[0])) return [];
  const out = lintTitle(body[0].replace(/\s+$/, ''));
  if (body.length > 1 && body[1].trim()) out.push('falta la línea en blanco después del título');
  if (/^[a-z]+(\([^)]*\))?!:/.test(body[0]) && !body.some((l) => /^BREAKING[ -]CHANGE: \S/.test(l))) {
    out.push('"!" exige un pie "BREAKING CHANGE: <qué se rompe>"');
  }
  return out;
}

function wrap(text, width) {
  const out = [];
  for (const para of String(text).split(/\r?\n/)) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + w.length > width) {
        out.push(line);
        line = w;
      } else line = line ? line + ' ' + w : w;
    }
    if (line) out.push(line);
  }
  return out.join('\n');
}

// título + cuerpo (el porqué, opcional) + pies.
function build({ title, why, refs }) {
  const p = parseTitle(title) || {};
  const parts = [title];
  if (why && !p.breaking) parts.push(wrap(why, 72));
  const foot = [];
  if (p.breaking) foot.push('BREAKING CHANGE: ' + String(why || '').replace(/\s+/g, ' ').trim());
  if (refs) foot.push('Refs: ' + refs);
  if (foot.length) parts.push(foot.join('\n'));
  return parts.join('\n\n') + '\n';
}

module.exports = { TYPES, TITLE_MAX, parseTitle, lintTitle, lintMessage, build };
