'use strict';
/*
 * setup.js (lib) — arma, guarda y aplica la propuesta de comandos del proyecto.
 *
 * La propuesta vive en .gdc/setup.json hasta que el humano la aprueba: estos comandos son los que después
 * dicen si un cambio está bien, así que un agente no puede fijarlos por su cuenta. La aplica init.js --apply
 * desde la terminal del humano, o guard.js cuando escribe "aprobar comandos" en el chat.
 */
const fs = require('fs');
const path = require('path');
const P = require('./project');
const D = require('./detect');

const HEAD_CMDS = '## Comandos (gated-dev-crew)';
const HEAD_PROJ = '## Proyecto (gated-dev-crew)';
const ORDER = ['setup_cmd', 'build_cmd', 'test_cmd', 'lint_cmd', 'fmt_cmd', 'cov_cmd', 'debug_cmd', 'release_cmd', 'start_cmd', 'e2e_cmd', 'api_test_cmd', 'a11y_cmd', 'sast_cmd', 'sca_cmd', 'secrets_cmd', 'base_url', 'project_type', 'project_structure', 'project_context', 'platform', 'a11y', 'design_tokens', 'commit_policy', 'parallel_max'];
const isCmd = (k) => /_cmd(\[|$)/.test(k) || k === 'base_url';
const rank = (k) => {
  const i = ORDER.indexOf(k.replace(/\[.*/, ''));
  return i < 0 ? ORDER.length : i;
};
const byOrder = (a, b) => (/\[(.*)\]/.exec(a) || ['', ''])[1].localeCompare((/\[(.*)\]/.exec(b) || ['', ''])[1]) || rank(a) - rank(b);

const file = (root) => path.join(root, '.gdc', 'setup.json');
function load(root) {
  try {
    return JSON.parse(fs.readFileSync(file(root), 'utf8'));
  } catch (e) {
    return null;
  }
}
function save(root, st) {
  fs.mkdirSync(path.dirname(file(root)), { recursive: true });
  fs.writeFileSync(file(root), JSON.stringify(st, null, 1) + '\n');
  // Es un borrador local: que no ensucie git status.
  const common = (P.git(root, ['rev-parse', '--git-common-dir']) || '').trim();
  if (!common) return;
  const ex = path.join(path.resolve(root, common), 'info', 'exclude');
  const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
  if (cur.split(/\r?\n/).includes('.gdc/setup.json')) return;
  fs.mkdirSync(path.dirname(ex), { recursive: true });
  fs.writeFileSync(ex, (cur && !cur.endsWith('\n') ? cur + '\n' : cur) + '.gdc/setup.json\n');
}
function discard(root) {
  fs.rmSync(file(root), { force: true });
  try { fs.rmdirSync(path.dirname(file(root))); } catch (e) { /* tiene otras cosas */ }
}

// Claves que el proyecto ya tiene (CLAUDE.md y .gdc/config.json).
function current(root) {
  const out = {};
  const known = new Set(ORDER);
  let js = {};
  try { js = JSON.parse(fs.readFileSync(path.join(root, '.gdc', 'config.json'), 'utf8')); } catch (e) { /* opcional */ }
  for (const [k, v] of Object.entries(Object.assign({}, P.readClaudeMd(root), js))) if (known.has(k.replace(/\[.*/, '')) || /_cmd(\[|$)/.test(k)) out[k] = String(v);
  return out;
}

// Tipo probable, para sugerirlo en la pregunta.
const guess = (m) => (m.web ? 'webapp' : m.api ? 'webapi' : m.stack === 'unity' ? 'game' : /^(platformio|esp-idf|arduino)$/.test(m.stack) ? 'firmware'
  : m.platform === 'flutter' || m.stack === 'xcode' || (m.ops && /assembleRelease/.test(m.ops.cmds.release_cmd || '')) ? 'mobile' : /^(maui|wpf)$/.test(m.platform) ? 'desktop' : '');

const plural = (l) => l.join(', ');

/*
 * Propuesta completa. set: valores elegidos a mano; e2e: { start, url } para preparar las pruebas.
 * Devuelve { modules, languages, have (lo que ya está), add, change: { clave: [antes, después] }, files,
 *            ask: [[clave, pregunta]], notes, hints }.
 */
function propose(root, set, e2e) {
  const det = D.detect(root);
  const have = current(root);
  const want = {};
  const ask = [];
  const notes = [];
  const key = (k, dir) => k + (dir ? '[' + dir + ']' : '');
  const covered = (k, dir) => have[key(k, dir)] !== undefined || (dir && have[k] !== undefined) || want[key(k, dir)] !== undefined || (set || {})[key(k, dir)] !== undefined;
  for (const m of det.modules) {
    const name = m.dir || 'la raíz';
    for (const [k, v] of Object.entries(m.cmds)) want[key(k, m.dir)] = v;
    for (const n of m.notes) notes.push((m.dir ? m.dir + ': ' : '') + n);
    for (const [k, why] of m.missing) if (have[key(k, m.dir)] === undefined && !(set || {})[key(k, m.dir)]) ask.push([key(k, m.dir), why]);
    for (const [k, what] of [['build_cmd', 'compila o verifica'], ['test_cmd', 'corren los tests unitarios de']]) {
      if (!covered(k, m.dir) && !ask.some(([a]) => a === key(k, m.dir))) ask.push([key(k, m.dir), '¿con qué comando se ' + what + ' ' + name + ' (' + m.stack + ')? "none" si no hay']);
    }
  }
  if (!det.modules.length) {
    for (const [k, what] of [['build_cmd', '¿con qué comando se compila o se verifica?'], ['test_cmd', '¿con qué comando se corren los tests?']]) if (!covered(k, '')) ask.push([k, what + ' "none" si no hay']);
  }
  // Los comandos por carpeta se leen dentro de la carpeta; los de la raíz sirven de respaldo.
  const ui = det.modules.filter((m) => m.web || ['web', 'flutter', 'maui', 'wpf', 'unity'].includes(m.platform));
  const platform = (det.modules.find((m) => m.web) && 'web') || (ui[0] && ui[0].platform) || 'other';
  want.platform = platform;
  want.commit_policy = 'gated';
  if (ui.length && have.a11y === undefined && !(set || {}).a11y) ask.push(['a11y', '¿qué nivel de accesibilidad necesita la interfaz? WCAG2.2-AA es lo habitual; también WCAG2.2-A, WCAG2.2-AAA o none']);

  // Qué es el proyecto lo dice el humano: de los archivos solo sale una sospecha.
  const cfgNow = P.loadConfig(root);
  const told = (k) => cfgNow[k] || Object.keys(set || {}).some((x) => x.replace(/\[.*/, '') === k) || Object.values(cfgNow.modules).some((m) => m[k]);
  if (!told('project_type')) {
    const all = det.modules.length ? det.modules : [{ dir: '', stack: '' }];
    for (const m of all) ask.push([key('project_type', all.length > 1 ? m.dir : ''), '¿qué tipo de proyecto es' + (m.dir ? ' ' + m.dir : '') + '? ' + P.TYPES.join(', ') + (guess(m) ? '. Parece ' + guess(m) : '')]);
  }
  if (!told('project_structure')) ask.push(['project_structure', '¿cómo se organiza? carpetas o módulos principales y qué hace cada uno, en una línea']);
  if (!told('project_context')) ask.push(['project_context', '¿para qué es, quién lo usa y qué restricciones tiene? (plataforma, rendimiento, seguridad…), en una línea']);

  const files = {};
  const anyKey = (k) => Object.keys(Object.assign({}, have, want, set)).some((x) => x.replace(/\[.*/, '') === k);
  const web = det.modules.find((m) => m.web);
  const api = det.modules.find((m) => m.api);
  const lacks = [web && !anyKey('e2e_cmd') && 'e2e_cmd', api && !anyKey('api_test_cmd') && 'api_test_cmd'].filter(Boolean);
  if (e2e) {
    const s = scaffold(root, { web: !!web || !api, api: !!api, serve: Object.assign({}, serveOf(det, web || api), e2e), a11y: (set || {}).a11y || have.a11y || 'none' });
    Object.assign(files, s.files);
    Object.assign(want, s.keys);
    notes.push(...s.notes);
  } else if (lacks.length) ask.push([lacks.join(' y '), 'hay ' + plural([web && 'interfaz web', api && 'API'].filter(Boolean)) + ' y no hay pruebas ' + (web ? 'e2e' : 'de API') + ': ¿las preparo? (init.js --e2e)']);

  const add = {};
  const change = {};
  for (const [k, v] of Object.entries(want)) {
    const dir = (/\[(.*)\]/.exec(k) || [])[1];
    // Lo que ya está no se toca. Un comando de la raíz también cubre a las carpetas.
    if (have[k] === undefined && !(dir && !k.includes('[e2e]') && have[k.replace(/\[.*/, '')] !== undefined)) add[k] = v;
  }
  for (const [k, v] of Object.entries(set || {})) {
    delete add[k];
    if (have[k] === undefined) add[k] = v;
    else if (have[k] !== v) change[k] = [have[k], v];
  }
  return { modules: det.modules, languages: det.languages, have, add, change, files, ask: ask.filter(([k]) => add[k] === undefined || det.modules.some((m) => m.missing.some(([x]) => key(x, m.dir) === k)) && !(set || {})[k]), notes: [...new Set(notes)], hints: det.hints };
}

// Cómo se levanta la app, desde la raíz del repo.
function serveOf(det, m) {
  if (!m || !m.serve) return {};
  return { start: m.serve.cmd, dir: m.dir, url: 'http://localhost:' + m.serve.port };
}

// ------------------------------------------------------------------ pruebas e2e y API
// Playwright en su propia carpeta: prueba la app por HTTP, así que da igual en qué lenguaje esté hecha.
const VERSIONS = { '@playwright/test': '^1.66.1', '@axe-core/playwright': '^4.14.1' };
const js = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

function scaffold(root, o) {
  const dir = 'e2e';
  if (!o.serve.start || !o.serve.url) throw new Error('no sé cómo se levanta la app. Agregar: --start "<comando>" --url http://localhost:<puerto>');
  let u;
  try { u = new URL(o.serve.url); } catch (e) { throw new Error('--url inválida: ' + o.serve.url); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('--url tiene que empezar con http:// o https://');
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  // Con una ruta (p. ej. /health) espera a que responda; sin ruta, a que el puerto acepte conexiones.
  const ready = u.pathname !== '/' ? 'url: ' + js(u.href) : 'port: ' + port;
  const a11y = o.web && !/^none$/i.test(o.a11y);
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'].filter((t) => /AA/.test(o.a11y) || !/aa$/.test(t)).concat(/AAA/.test(o.a11y) ? ['wcag2aaa'] : []);
  const files = {
    'e2e/package.json': JSON.stringify({ private: true, devDependencies: a11y ? VERSIONS : { '@playwright/test': VERSIONS['@playwright/test'] } }, null, 2) + '\n',
    'e2e/.gitignore': 'node_modules/\ntest-results/\nplaywright-report/\n',
    'e2e/playwright.config.js': `'use strict';
const { defineConfig } = require('@playwright/test');

// BASE_URL=https://… prueba una app que ya está corriendo; sin ella, se levanta y se baja en cada corrida.
const baseURL = process.env.BASE_URL || ${js(u.origin)};

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.js',
  forbidOnly: !!process.env.CI,
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
${[o.web && "    { name: 'ui', testDir: './tests/ui' },", o.api && "    { name: 'api', testDir: './tests/api' },"].filter(Boolean).join('\n')}
  ],
  webServer: process.env.BASE_URL ? undefined : {
    command: ${js(o.serve.start)},
    cwd: ${js(path.posix.join('..', o.serve.dir || ''))},
    ${ready},
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
`,
  };
  const keys = {};
  if (o.web) {
    files['e2e/tests/ui/home.ui.e2e.js'] = `'use strict';
const { test, expect } = require('@playwright/test');
${a11y ? "const { AxeBuilder } = require('@axe-core/playwright');\n" : ''}
test('la página de inicio carga sin errores', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const res = await page.goto('/');
  expect(res.ok()).toBe(true);
  await expect(page).toHaveTitle(/\\S/);
  expect(errors).toEqual([]);
});
${a11y ? `
test('la página de inicio es accesible (${o.a11y})', async ({ page }) => {
  await page.goto('/');
  const { violations } = await new AxeBuilder({ page }).withTags(${JSON.stringify(tags).replace(/"/g, "'").replace(/,/g, ', ')}).analyze();
  expect(violations.map((v) => v.id + ': ' + v.nodes[0].target)).toEqual([]);
});
` : ''}`;
    keys['e2e_cmd[e2e]'] = 'npx playwright test --reporter=line --project=ui {files}';
  }
  if (o.api) {
    files['e2e/tests/api/health.api.e2e.js'] = `'use strict';
const { test, expect } = require('@playwright/test');

test('la API responde', async ({ request }) => {
  const res = await request.get(${js(u.pathname)});
  expect(res.status()).toBeLessThan(500);
});
`;
    keys['api_test_cmd[e2e]'] = 'npx playwright test --reporter=line --project=api {files}';
  }
  const clash = Object.keys(files).filter((f) => fs.existsSync(path.join(root, f)));
  if (clash.length) throw new Error('ya existe ' + clash.join(', ') + ': no lo piso');
  return { files, keys, notes: ['e2e: después de aprobar, instalar una vez: cd ' + dir + ' && npm install' + (o.web ? ' && npx playwright install chromium' : '')] };
}

// ------------------------------------------------------------------ aplicar
function target(root) {
  const a = path.join(root, 'CLAUDE.md');
  const b = path.join(root, '.claude', 'CLAUDE.md');
  return !fs.existsSync(a) && fs.existsSync(b) ? b : a;
}
const lineOf = (k) => new RegExp('^(\\s*(?:[-*]\\s*)?`?)' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(`?\\s*:\\s*).*$');

// Agrega o cambia claves en el texto de un CLAUDE.md, sin tocar lo demás.
function edit(txt, add, change) {
  const eol = /\r\n/.test(txt) ? '\r\n' : '\n';
  let lines = txt.split(/\r?\n/);
  for (const [k, [, v]] of Object.entries(change)) {
    const re = lineOf(k);
    const i = lines.findIndex((l) => re.test(l));
    if (i >= 0) lines[i] = lines[i].replace(re, (m, a, b) => a + k + b + v);
    else add = Object.assign({}, add, { [k]: v });
  }
  for (const [head, pick] of [[HEAD_CMDS, isCmd], [HEAD_PROJ, (k) => !isCmd(k)]]) {
    const rows = Object.keys(add).filter(pick).sort(byOrder).map((k) => k + ': ' + add[k]);
    if (!rows.length) continue;
    const h = lines.findIndex((l) => l.trim() === head);
    if (h < 0) {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push(...(lines.length ? [''] : []), head, ...rows, '');
      continue;
    }
    let end = lines.findIndex((l, i) => i > h && /^#{1,2}\s/.test(l));
    if (end < 0) end = lines.length;
    while (end > h + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, ...rows);
  }
  lines = lines.join('\n').replace(/\n*$/, '\n').split('\n');
  return lines.join(eol);
}

// Escribe la propuesta guardada. Devuelve lo que hizo.
function apply(root) {
  const st = load(root);
  if (!st) return null;
  const done = [];
  for (const [f, content] of Object.entries(st.files || {})) {
    const abs = path.resolve(root, f);
    if (P.toRel(root, abs).startsWith('..') || fs.existsSync(abs)) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    done.push(f);
  }
  if (Object.keys(st.add || {}).length || Object.keys(st.change || {}).length) {
    const f = target(root);
    const txt = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '# ' + path.basename(root) + '\n';
    fs.writeFileSync(f, edit(txt, st.add || {}, st.change || {}));
    done.unshift(P.toRel(root, f) + ' (' + Object.keys(Object.assign({}, st.add, st.change)).join(', ') + ')');
  }
  discard(root);
  return { done, notes: (st.notes || []).filter((n) => n.startsWith('e2e:')) };
}

module.exports = { propose, apply, edit, load, save, discard, current, byOrder, isCmd };
