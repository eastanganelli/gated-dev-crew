'use strict';
/*
 * commit.js (lib) — identidad, tamaño del cambio y aprobaciones del humano.
 *
 * Aprobación: la escribe guard.js cuando el humano la tipea en el chat (hook UserPromptSubmit), con la
 * huella del contenido en ese momento. Si algo cambia después, deja de valer. Vive en .git/.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const P = require('./project');
const L = require('./plan');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const DAY = 864e5;

const inAgent = () => !!(process.env.GDC_AGENT || process.env.CLAUDECODE);
const lit = (root, args) => P.git(root, ['--literal-pathspecs'].concat(args));
const head = (root) => (P.git(root, ['rev-parse', '--verify', '-q', 'HEAD']) || '').trim();

function gitDir(root) {
  const d = (P.git(root, ['rev-parse', '--git-dir']) || '').trim();
  return d ? path.resolve(root, d) : null;
}

// Entorno sin overrides de identidad ni de config: vale lo que dicen los archivos de git config.
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_(CONFIG|AUTHOR|COMMITTER)/.test(k)) env[k] = v;
  return env;
}

function humanIdentity(root) {
  const get = (k) => {
    const r = spawnSync('git', ['config', '--get', k], { cwd: root, encoding: 'utf8', env: cleanEnv(), windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : '';
  };
  const id = { name: get('user.name'), email: get('user.email') };
  return id.name && id.email ? id : null;
}
const agentIdentity = (cfg) => ({ name: cfg.agent_name, email: cfg.agent_email });

// Rutas del repo que difieren de HEAD (incluye nuevas y borradas). Sin `paths`, todas.
function dirty(root, paths) {
  const raw = lit(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--'].concat(paths || [])) || '';
  return raw.split('\0').filter(Boolean).map((e) => ({ code: e.slice(0, 2), file: e.slice(3) }))
    .filter((e) => !/^\.gdc\/(plan\.json|last\.json|setup\.json|changes\/)/.test(e.file));
}

function fingerprint(root, task) {
  const h = crypto.createHash('sha256').update(String(task.title) + '\0');
  for (const f of L.taskPaths(task).sort()) {
    let c = '-';
    try {
      c = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');
    } catch (e) { /* borrado */ }
    h.update(f + '\0' + c + '\0');
  }
  return h.digest('hex');
}

// Tamaño y motivos por los que el commit necesita review del humano (lista vacía = cambio chico).
function assess(root, task, cfg) {
  const ch = dirty(root, L.taskPaths(task));
  const files = ch.map((c) => c.file);
  const out = { files, added: 0, removed: 0, reasons: [] };
  if (!files.length) return out;
  const base = head(root) || EMPTY_TREE;
  let lines = 0; // sin contar tests: escribir tests no vuelve "grande" a un cambio
  const count = (f, a, r) => {
    out.added += a;
    out.removed += r;
    if (!/-test$/.test(P.classify(f, cfg))) lines += a + r;
  };
  for (const row of (lit(root, ['diff', '--numstat', '-z', '--no-renames', base, '--'].concat(files)) || '').split('\0').filter(Boolean)) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(row);
    if (m) count(m[3], +m[1] || 0, +m[2] || 0);
  }
  for (const c of ch.filter((x) => x.code === '??')) {
    try {
      count(c.file, fs.readFileSync(path.join(root, c.file), 'utf8').split('\n').length, 0);
    } catch (e) { /* ilegible */ }
  }
  const why = out.reasons;
  if (lines > cfg.review_max_lines) why.push(lines + ' líneas (límite ' + cfg.review_max_lines + ')');
  if (files.length > cfg.review_max_files) why.push(files.length + ' archivos (límite ' + cfg.review_max_files + ')');
  if (task.sensitive) why.push('task sensible');
  if (task.api) why.push('cambia la API pública');
  if (/^[a-z]+(\([^)]*\))?!:/.test(task.title)) why.push('breaking change');
  if (task.level === 'hard' || task.level === 'max') why.push('task difícil');
  const del = ch.filter((c) => c.code.includes('D')).map((c) => c.file);
  if (del.length) why.push('borra ' + del.slice(0, 3).join(', ') + (del.length > 3 ? '…' : ''));
  const crit = files.filter((f) => P.matchAny(f, cfg.review_globs));
  if (crit.length) why.push('zona crítica: ' + crit.slice(0, 3).join(', ') + (crit.length > 3 ? '…' : ''));
  const mixed = files.filter((f) => (task.pre || []).includes(f));
  if (mixed.length) why.push('ya tenía cambios sin commitear antes del task: ' + mixed.slice(0, 3).join(', '));
  if (!head(root)) why.push('primer commit del repo');
  return out;
}

// ------------------------------------------------------------------ aprobaciones
const approvalsFile = (root) => {
  const d = gitDir(root);
  return d && path.join(d, 'gdc-approvals.json');
};
function loadApprovals(root) {
  try {
    return JSON.parse(fs.readFileSync(approvalsFile(root), 'utf8')) || {};
  } catch (e) {
    return {};
  }
}
function saveApprovals(root, a) {
  const f = approvalsFile(root);
  if (!f) return;
  if (Object.keys(a).length) fs.writeFileSync(f, JSON.stringify(a), { mode: 0o600 });
  else if (fs.existsSync(f)) fs.unlinkSync(f);
}
function approve(root, plan, task) {
  const a = loadApprovals(root);
  a[plan.id + '/' + task.id] = { hash: fingerprint(root, task), ts: Date.now() };
  saveApprovals(root, a);
}
// ok | stale (cambió después del OK) | none
function approval(root, plan, task) {
  const e = loadApprovals(root)[plan.id + '/' + task.id];
  if (!e || Date.now() - e.ts > DAY) return 'none';
  return e.hash === fingerprint(root, task) ? 'ok' : 'stale';
}
function consume(root, plan, task) {
  const a = loadApprovals(root);
  delete a[plan.id + '/' + task.id];
  for (const [k, v] of Object.entries(a)) if (Date.now() - v.ts > DAY) delete a[k];
  saveApprovals(root, a);
}

// ------------------------------------------------------------------ commit
const passFile = (root) => {
  const d = gitDir(root);
  return d && path.join(d, 'gdc-commit.json');
};

function commit(root, paths, message, id) {
  const gd = gitDir(root);
  for (const f of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
    if (fs.existsSync(path.join(gd, f))) return { ok: false, why: 'hay un merge/rebase en curso: lo resuelve el humano' };
  }
  const run = (args, env, input) => spawnSync('git', ['--literal-pathspecs'].concat(args), { cwd: root, encoding: 'utf8', env, input, windowsHide: true });
  const err = (r) => String(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().split(/\r?\n/).slice(-3).join(' | ');
  const staged = new Set((lit(root, ['diff', '--cached', '--name-only', '-z', '--'].concat(paths)) || '').split('\0'));
  const add = run(['add', '-A', '--'].concat(paths), cleanEnv());
  if (add.status !== 0) return { ok: false, why: err(add) };
  // Pase de un solo uso para el pre-commit del proyecto (git-hooks.js).
  const nonce = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(passFile(root), JSON.stringify({ nonce, name: id.name, email: id.email, ts: Date.now() }), { mode: 0o600 });
  let r;
  try {
    r = run(['commit', '-q', '--no-gpg-sign', '-F', '-', '--only', '--'].concat(paths), Object.assign(cleanEnv(), {
      GDC_COMMIT: nonce,
      GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email,
      GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email,
    }), message);
  } finally {
    try { fs.unlinkSync(passFile(root)); } catch (e) { /* ya no está */ }
  }
  if (r.status !== 0) {
    // Dejar el índice como estaba: sacar solo lo que agregamos nosotros.
    const mine = paths.filter((p) => !staged.has(p));
    if (mine.length && head(root)) run(['reset', '-q', '--'].concat(mine), cleanEnv());
    return { ok: false, why: err(r) };
  }
  return { ok: true, sha: (P.git(root, ['rev-parse', '--short', 'HEAD']) || '').trim() };
}

module.exports = { inAgent, head, gitDir, cleanEnv, humanIdentity, agentIdentity, dirty, fingerprint, assess, approve, approval, consume, commit, passFile, approvalsFile };
