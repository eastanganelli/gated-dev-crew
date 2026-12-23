'use strict';
/*
 * project.js — configuración del proyecto, globs y diff. Sin dependencias (solo node:).
 *
 * Config del proyecto (en orden, la última gana):
 *   1. defaults de abajo
 *   2. líneas `clave: valor` del CLAUDE.md del proyecto (o .claude/CLAUDE.md), fuera de comentarios HTML
 *   3. .gdc/config.json  (mismas claves; los globs como array)
 *
 * Claves: commit_policy, agent_name, agent_email, commit_lint, review_max_lines, review_max_files,
 *         review_globs, model_max, effort_max, a11y, design_tokens, ui_globs, unit_test_globs, e2e_globs, doc_globs,
 *         test_budget_per_symbol, test_budget_max, e2e_budget_max y todos los *_cmd.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULTS = {
  commit_policy: 'gated', // gated | human-only
  agent_name: 'Claude (gated-dev-crew)', // autor de los commits chicos
  agent_email: 'noreply@anthropic.com', // GitHub lo muestra como colaborador "claude"
  commit_lint: 'agents', // agents | all (el git hook también valida los mensajes del humano)
  review_max_lines: 150, // más que esto (sin tests) → review del humano
  review_max_files: 8,
  model_max: 'opus', // techo sin autorización del humano
  effort_max: 'xhigh',
  a11y: 'none', // none | WCAG2.2-A | WCAG2.2-AA | WCAG2.2-AAA
  design_tokens: '',
  test_budget_per_symbol: 3,
  test_budget_max: 10,
  e2e_budget_max: 8,
  e2e_globs: [
    'e2e/**', '**/e2e/**', 'tests/e2e/**', 'tests/api/**', 'playwright/**', '**/*.e2e.*',
    '**/*.api.spec.*', '**/*.e2e-spec.*', 'integration_test/**', '**/*.E2E/**', '**/*.E2ETests/**',
    'playwright.config.*',
  ],
  unit_test_globs: [
    '**/*_test.*', '**/*.test.*', '**/*.spec.*', '**/test_*.py', '**/tests/**', '**/test/**',
    '**/__tests__/**', '**/Tests/**', '**/*Tests/**', '**/*.Tests/**',
  ],
  review_globs: [
    '**/package.json', '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/requirements*.txt', '**/pyproject.toml',
    '**/poetry.lock', '**/*.csproj', '**/Directory.Packages.props', '**/pubspec.yaml', '**/pubspec.lock', '**/platformio.ini',
    '**/go.mod', '**/Cargo.toml', '**/Packages/manifest.json', '.github/**', '**/.gitlab-ci.yml', '**/Dockerfile*',
    '**/docker-compose*', '**/*.tf', '**/migrations/**', '**/*.sql', '**/*.rules', '**/auth/**', '**/security/**', '**/crypto/**',
    '**/CLAUDE.md', '.claude/**', '.gdc/**',
  ],
  doc_globs: ['README*', '**/README*', 'docs/**', 'CHANGELOG*', '**/CHANGELOG*', '**/*.md'],
  ui_globs: [
    '**/*.css', '**/*.scss', '**/*.sass', '**/*.less', '**/*.styl',
    '**/*.html', '**/*.jsx', '**/*.tsx', '**/*.vue', '**/*.svelte', '**/*.astro',
    '**/*.razor', '**/*.cshtml', '**/*.xaml', '**/*.axaml', '**/*.uxml', '**/*.uss',
    '**/components/**', '**/widgets/**', '**/screens/**', '**/pages/**', '**/views/**',
    '**/theme/**', '**/themes/**', '**/styles/**', '**/tokens/**', '**/design-tokens*',
  ],
};
const LIST_KEYS = ['review_globs', 'e2e_globs', 'unit_test_globs', 'doc_globs', 'ui_globs'];
const NUM_KEYS = ['test_budget_per_symbol', 'test_budget_max', 'e2e_budget_max', 'review_max_lines', 'review_max_files'];
const STR_KEYS = ['commit_policy', 'agent_name', 'agent_email', 'commit_lint', 'model_max', 'effort_max', 'a11y', 'design_tokens'];

function git(cwd, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off'].concat(args), {
    cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true,
  });
  return r.status === 0 ? r.stdout : null;
}

function projectRoot(start) {
  const cwd = path.resolve(start || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  if (top) return path.resolve(top.trim());
  let d = cwd;
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(path.join(d, '.gdc')) || fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return cwd;
}

function splitList(v) {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  return String(v || '').replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^['"`]|['"`]$/g, '')).filter(Boolean);
}

function readClaudeMd(root) {
  const out = {};
  for (const name of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md')]) {
    const f = path.join(root, name);
    if (!fs.existsSync(f)) continue;
    const txt = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of txt.matchAll(/^\s*(?:[-*]\s*)?`?([a-z0-9_]+)`?\s*:\s*(.+?)\s*$/gm)) {
      const k = m[1].toLowerCase();
      if (k in out) continue;
      out[k] = m[2].replace(/\s+#\s.*$/, '').replace(/^`(.*)`$/, '$1').trim();
    }
  }
  return out;
}

function loadConfig(root) {
  const cfg = JSON.parse(JSON.stringify(DEFAULTS));
  const md = readClaudeMd(root);
  let js = {};
  try {
    js = JSON.parse(fs.readFileSync(path.join(root, '.gdc', 'config.json'), 'utf8'));
  } catch (e) { /* opcional */ }
  for (const src of [md, js]) {
    for (const [k, v] of Object.entries(src || {})) {
      if (LIST_KEYS.includes(k)) cfg[k] = splitList(v);
      else if (NUM_KEYS.includes(k)) {
        const n = parseInt(v, 10);
        if (Number.isFinite(n) && n >= 0) cfg[k] = n;
      } else if (STR_KEYS.includes(k)) cfg[k] = String(v).trim();
      else if (/_cmd$/.test(k)) cfg[k] = String(v).trim();
    }
  }
  // agent-as-dev (nombre viejo) = gated. Un valor desconocido cae en lo más restrictivo.
  cfg.commit_policy = /^(gated|agent-as-dev)$/i.test(cfg.commit_policy) ? 'gated' : 'human-only';
  for (const k of ['agent_name', 'agent_email']) cfg[k] = cfg[k].replace(/[<>\r\n]/g, '').trim() || DEFAULTS[k];
  cfg.declared = 'commit_policy' in md || 'commit_policy' in js;
  return cfg;
}

// Proyecto "gestionado" por el crew: tiene .gdc/ o declara commit_policy.
function isCrewProject(root, cfg) {
  return fs.existsSync(path.join(root, '.gdc')) || !!(cfg && cfg.declared);
}

// ------------------------------------------------------------------ globs
const reCache = new Map();
function globToRegExp(glob) {
  const g = String(glob).replace(/\\/g, '/').replace(/^\.\//, '');
  if (reCache.has(g)) return reCache.get(g);
  let re = '';
  let i = 0;
  let inBrace = 0;
  while (i < g.length) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        const slash = g[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 3 : 2;
        continue;
      }
      re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { re += '(?:'; inBrace++; }
    else if (c === '}' && inBrace) { re += ')'; inBrace--; }
    else if (c === ',' && inBrace) re += '|';
    else if ('.+^$()|[]\\'.includes(c)) re += '\\' + c;
    else re += c;
    i++;
  }
  // sin "/" → coincide con el nombre del archivo en cualquier carpeta
  const full = g.includes('/') ? '^' + re + '$' : '^(?:.*/)?' + re + '$';
  const rx = new RegExp(full, process.platform === 'win32' ? 'i' : '');
  reCache.set(g, rx);
  return rx;
}

const toRel = (root, p) => {
  const abs = path.resolve(root, String(p || ''));
  let rel = path.relative(root, abs);
  if (process.platform === 'win32' && rel.startsWith('..')) rel = path.relative(root.toLowerCase(), abs.toLowerCase());
  return rel.replace(/\\/g, '/');
};

function matchAny(rel, globs) {
  const r = String(rel).replace(/\\/g, '/');
  return (globs || []).some((g) => globToRegExp(g).test(r));
}

// unit-test | e2e-test | doc | config | ui | code
const CONFIG_RE = /(^|\/)(\.[^/]+rc(\.\w+)?|[^/]+\.(json|ya?ml|toml|ini|env|cfg|conf|props|targets|lock|xml|plist|gradle|properties)|Dockerfile|Makefile|CMakeLists\.txt|platformio\.ini|\.editorconfig|\.gitignore)$/i;
function classify(rel, cfg) {
  if (matchAny(rel, cfg.e2e_globs)) return 'e2e-test';
  if (matchAny(rel, cfg.unit_test_globs)) return 'unit-test';
  if (/\.(md|mdx|rst|adoc|txt)$/i.test(rel) || matchAny(rel, cfg.doc_globs)) return 'doc';
  if (/\.(csproj|sln|vcxproj)$/i.test(rel) || CONFIG_RE.test(rel)) return 'config';
  if (matchAny(rel, cfg.ui_globs)) return 'ui';
  return 'code';
}

// ------------------------------------------------------------------ diff
// Map rel → { added: [{n, text}], removed: [text], whole }
function diffLines(root, base, files) {
  const out = new Map();
  const get = (f) => {
    if (!out.has(f)) out.set(f, { added: [], removed: [], whole: false });
    return out.get(f);
  };
  const spec = files && files.length ? ['--'].concat(files) : ['--'];
  const d = git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', base || 'HEAD'].concat(spec));
  if (d !== null) {
    let cur = null;
    let n = 0;
    let minusPath = null;
    for (const line of d.split('\n')) {
      if (line.startsWith('--- ')) {
        const p = line.slice(4).trim();
        minusPath = p === '/dev/null' ? null : p.replace(/^a\//, '');
      } else if (line.startsWith('+++ ')) {
        const p = line.slice(4).trim();
        cur = get(p === '/dev/null' ? minusPath : p.replace(/^b\//, ''));
      } else if (line.startsWith('@@')) {
        const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        n = m ? parseInt(m[1], 10) : 0;
      } else if (cur && line.startsWith('+')) {
        cur.added.push({ n: n++, text: line.slice(1) });
      } else if (cur && line.startsWith('-')) {
        cur.removed.push(line.slice(1));
      }
    }
  }
  const untracked = (git(root, ['ls-files', '--others', '--exclude-standard', '-z'].concat(spec)) || '').split('\0').filter(Boolean);
  for (const f of untracked) {
    const e = get(f);
    e.whole = true;
    try {
      const st = fs.statSync(path.join(root, f));
      if (st.size < 4 * 1024 * 1024) {
        e.added = fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/).map((text, i) => ({ n: i + 1, text }));
      }
    } catch (err) { /* nada */ }
  }
  return out;
}

// `changed: [src/a.ts:10-40, src/b.ts]` o `files: [...]` del brief → [{file, ranges:[[a,b]]}]
function parseChangedList(brief, key) {
  const m = new RegExp('^\\s*' + (key || 'changed') + '\\s*:\\s*(.+)$', 'mi').exec(String(brief || ''));
  if (!m) return [];
  const byFile = new Map();
  for (const item of splitList(m[1])) {
    const mm = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(item);
    if (!mm) continue;
    const f = mm[1].replace(/\\/g, '/').replace(/^\.\//, '');
    if (!byFile.has(f)) byFile.set(f, []);
    if (mm[2]) byFile.get(f).push([parseInt(mm[2], 10), parseInt(mm[3] || mm[2], 10)]);
  }
  return [...byFile].map(([file, ranges]) => ({ file, ranges }));
}

function briefField(brief, key) {
  const m = new RegExp('^\\s*' + key + '\\s*:\\s*([^#\\n]*)', 'mi').exec(String(brief || ''));
  return m ? m[1].trim() : '';
}

module.exports = {
  DEFAULTS, git, projectRoot, loadConfig, isCrewProject, readClaudeMd,
  globToRegExp, matchAny, toRel, classify, diffLines, parseChangedList, briefField, splitList,
};
