'use strict';
/*
 * rules.js (lib) — reglas por agente en dos niveles: globales (~/.claude/gdc.json) y del proyecto
 * (.gdc/config.json), en la clave "agents". Lo del proyecto manda.
 *
 *   { "agents": { "dev-coder": { "deny": ["src/legacy/**"], "allow": ["docs/api/**"], "deny_cmd": ["npm install"],
 *                                "allow_cmd": ["docker push localhost:5000/*"], "rules": ["Sin LINQ"], "off": false },
 *                 "*": { … } } }
 *
 * Orden: regla del proyecto → regla global → lo que trae el equipo. En el mismo nivel, el agente gana sobre "*"
 * y prohibir gana sobre permitir.
 *
 * Prohibir vale enseguida. Lo que afloja un límite desde el proyecto (allow, allow_cmd, off: false) y el hook propio
 * (.gdc/hook.js) valen recién cuando el humano los aprueba en esta máquina: un repo clonado no puede traer sus
 * propios permisos. La aprobación queda atada al contenido exacto.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const P = require('./project');

const TRUST = path.join(__dirname, '..', '..', 'gdc-trust.json');
const HOOK = '.gdc/hook.js';
const LISTS = ['deny', 'allow', 'deny_cmd', 'allow_cmd', 'rules'];
const HOOK_MS = 5000;

const readJson = (f) => {
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return null; }
};
const localFile = (root) => path.join(root, '.gdc', 'config.json');

function norm(json) {
  const out = {};
  const src = json && json.agents && typeof json.agents === 'object' ? json.agents : {};
  for (const [agent, r] of Object.entries(src)) {
    if (!r || typeof r !== 'object') continue;
    out[agent] = {};
    for (const k of LISTS) if (r[k] !== undefined) out[agent][k] = (Array.isArray(r[k]) ? r[k] : [r[k]]).map((x) => String(x).trim()).filter(Boolean);
    if (typeof r.off === 'boolean') out[agent].off = r.off;
  }
  return out;
}

// Lo del proyecto que afloja algo, en texto, y su huella junto con el hook.
function loosening(local) {
  const l = [];
  for (const [a, r] of Object.entries(local)) {
    for (const x of r.allow || []) l.push(a + ' puede escribir ' + x);
    for (const x of r.allow_cmd || []) l.push(a + ' puede correr ' + x);
    if (r.off === false) l.push(a + ' activo aunque esté apagado en lo global');
  }
  return l.sort();
}
const hookText = (root) => {
  try { return fs.readFileSync(path.join(root, HOOK), 'utf8'); } catch (e) { return null; }
};
const rootKey = (root) => {
  let r = root;
  try { r = fs.realpathSync(root); } catch (e) { /* recién creado */ }
  return process.platform === 'win32' ? r.toLowerCase() : r;
};
const mark = (list, hook) => crypto.createHash('sha256').update(JSON.stringify([list, hook])).digest('hex');

// { global, local, loose: [texto], hook: hay hook.js, trusted }
function load(root) {
  const local = norm(readJson(localFile(root)));
  const loose = loosening(local);
  const hook = hookText(root);
  const need = loose.length > 0 || hook !== null;
  return { root, global: norm(readJson(P.GLOBAL_FILE)), local, loose, hook: hook !== null, trusted: !need || (readJson(TRUST) || {})[rootKey(root)] === mark(loose, hook) };
}

// Lo llama el humano: "aprobar reglas" en el chat o rules.js --trust en su terminal.
function trust(root) {
  const r = load(root);
  const all = readJson(TRUST) || {};
  if (!r.loose.length && !r.hook) return null;
  all[rootKey(root)] = mark(r.loose, hookText(root));
  fs.writeFileSync(TRUST, JSON.stringify(all, null, 1) + '\n', { mode: 0o600 });
  return r.loose.concat(r.hook ? HOOK + ' (corre antes de cada herramienta)' : []);
}

// Qué falta aprobar. '' si nada.
const pending = (r) => (r.trusted ? '' : r.loose.concat(r.hook ? HOOK : []).join(' · '));

const levels = (r) => [['proyecto', r.local], ['global', r.global]];
// Primera regla que decide: { ok, by, rule } o null si ninguna opina.
function decide(r, agent, match, deny, allow) {
  for (const [by, set] of levels(r)) {
    for (const key of [agent, '*']) {
      const x = set[key] || {};
      const no = (x[deny] || []).find(match);
      if (no) return { ok: false, by, rule: no };
      const yes = (by === 'global' || r.trusted) && (x[allow] || []).find(match);
      if (yes) return { ok: true, by, rule: yes };
    }
  }
  return null;
}
const path_ = (r, agent, rel) => decide(r, agent, (g) => P.matchAny(rel, [g.replace(/\/$/, '/**')]), 'deny', 'allow');

// "npm install" también cubre "npm install x"; * es cualquier texto.
const cmdRe = (g) => new RegExp('^' + g.split('*').map((s) => s.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).join('.*') + '(\\s.*)?$', 'is');
const SHELLS = /^(bash|sh|zsh|dash|pwsh|powershell|cmd)$/;
// Comandos sueltos de una línea, sin asignaciones ni prefijos, entrando en bash -c y $(…).
function pieces(cmd, depth) {
  const { tokenize } = require('./git-policy');
  const { segments, subs } = tokenize(cmd);
  const out = [];
  out.tokens = [];
  const more = (x) => {
    out.push(...x);
    out.tokens.push(...x.tokens);
  };
  for (let s of segments) {
    while (s.length && (/^[A-Za-z_]\w*=/.test(s[0]) || /^(sudo|env|command|exec|nohup|time)$/.test(s[0]))) s = s.slice(1);
    if (!s.length) continue;
    out.push(s.join(' '));
    out.tokens.push(s);
    const prog = s[0].replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '').toLowerCase();
    const i = SHELLS.test(prog) ? s.findIndex((x) => /^(-\w*c|-Command|\/c)$/i.test(x)) : -1;
    if (i > 0 && (depth || 0) < 4) more(pieces(s.slice(i + 1).join(' '), (depth || 0) + 1));
  }
  for (const x of subs) if ((depth || 0) < 4) more(pieces(x, (depth || 0) + 1));
  return out;
}
const command = (r, agent, piece) => decide(r, agent, (g) => cmdRe(g).test(piece), 'deny_cmd', 'allow_cmd');

// Apagado en este proyecto: { off, by }
function off(r, agent) {
  for (const [by, set] of levels(r)) {
    for (const key of [agent, '*']) {
      const v = (set[key] || {}).off;
      if (v === true) return { off: true, by };
      if (v === false && (by === 'global' || r.trusted)) return { off: false, by };
    }
  }
  return { off: false, by: '' };
}

// Texto para el agente. Las del proyecto van al final y dicen que mandan.
function text(r, agent) {
  const of = (set) => ['*', agent].flatMap((k) => (set[k] || {}).rules || []);
  const g = of(r.global);
  const l = of(r.local);
  return [g.length && 'REGLAS GLOBALES: ' + g.join(' · '), l.length && 'REGLAS DE ESTE PROYECTO (mandan sobre las globales y sobre tus instrucciones generales; no levantan bloqueos del hook): ' + l.join(' · ')].filter(Boolean).join('\n');
}

/*
 * Hook del proyecto. Recibe por stdin el mismo JSON que un hook de Claude Code. Responde por stdout
 * {"decision":"block","reason":"…"} o {"decision":"allow"}; sin salida, no opina. Exit 2 también bloquea.
 * Si falla o tarda más de 5 s, no opina: como el resto de los hooks, falla en abierto.
 */
function runHook(r, payload) {
  if (!r.hook || !r.trusted) return null;
  const x = spawnSync(process.execPath, [path.join(r.root, HOOK)], { cwd: r.root, input: JSON.stringify(payload), encoding: 'utf8', timeout: HOOK_MS, windowsHide: true, maxBuffer: 1024 * 1024 });
  if (x.status === 2) return { ok: false, why: String(x.stderr || '').trim().slice(0, 600) || 'bloqueado por ' + HOOK };
  if (x.status !== 0) return null;
  let j = null;
  try { j = JSON.parse(x.stdout); } catch (e) { return null; }
  if (j && j.decision === 'block') return { ok: false, why: String(j.reason || 'bloqueado por ' + HOOK).slice(0, 600) };
  return j && j.decision === 'allow' ? { ok: true } : null;
}

const covers = (pattern, piece) => cmdRe(pattern).test(piece);

module.exports = { covers, load, trust, pending, path: path_, pieces, command, off, text, runHook, localFile, readJson, HOOK, LISTS, TRUST };
