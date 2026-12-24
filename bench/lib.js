'use strict';
// Compartido por run.js y review.js: proyectos de prueba, chequeos ocultos y llamadas a Claude Code.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(__dirname, 'base');
const RESULTS = path.join(__dirname, 'results');
const TOOLS = path.join(ROOT, 'payload', 'tools');
const WIN = process.platform === 'win32';

// El benchmark hace de humano: sin las marcas que Claude Code pone en los comandos de los agentes.
function humanEnv(extra) {
  const env = Object.assign({}, process.env, extra);
  for (const k of ['GDC_AGENT', 'CLAUDECODE', 'GDC_COMMIT', 'NODE_TEST_CONTEXT']) delete env[k];
  return env;
}
const sh = (cwd, cmd, args, env) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: humanEnv(env), windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
const git = (cwd, ...args) => {
  const r = sh(cwd, 'git', args);
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + (r.stderr || (r.error && r.error.message)));
  return r.stdout;
};

// { ruta: texto } escribe; { ruta: [buscar, reemplazar] } o lista de pares edita. Falla si no encuentra el texto.
function apply(dir, changes) {
  for (const [rel, c] of Object.entries(changes || {})) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (typeof c === 'string') {
      fs.writeFileSync(f, c);
      continue;
    }
    let txt = fs.readFileSync(f, 'utf8');
    for (const [a, b] of Array.isArray(c[0]) ? c : [c]) {
      if (txt.split(a).length !== 2) throw new Error(rel + ': se esperaba una sola vez ' + JSON.stringify(a));
      txt = txt.replace(a, () => b);
    }
    fs.writeFileSync(f, txt);
  }
}

function project(setup) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-bench-')));
  fs.cpSync(BASE, dir, { recursive: true });
  apply(dir, setup);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Dev');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'core.autocrlf', 'false');
  fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), '\n.claude/\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: initial project');
  return dir;
}

// Carpeta con el equipo a medir. '.' = esta copia de trabajo, con lo que no esté commiteado.
function variantRoot(ref) {
  if (ref === '.') return ROOT;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-variant-'));
  git(os.tmpdir(), 'clone', '-q', '--no-checkout', ROOT, dir);
  const sha = git(ROOT, 'rev-parse', ref + '^{commit}').trim();
  git(dir, 'checkout', '-q', sha);
  return dir;
}

// Instala el equipo dentro del proyecto de prueba, sin tocar tu ~/.claude.
function install(root, dir) {
  const target = path.join(dir, '.claude');
  const r = sh(root, process.execPath, [path.join(root, 'install.js'), '--target', target], { CLAUDE_CONFIG_DIR: '' });
  if (r.status !== 0) throw new Error('install.js: ' + r.stderr);
  // gitleaks y compañía: se reusan los que ya tengas instalados.
  const mine = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'tools');
  for (const n of ['bin', 'opengrep', 'osv-scanner', 'gitleaks', 'state.json']) {
    const src = path.join(mine, n);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(target, 'tools', n), { recursive: true, verbatimSymlinks: true });
  }
  return target;
}

// Chequeos ocultos en un proceso aparte. Devuelve [{ name, ok, why }].
function check(dir, kind, id) {
  const r = spawnSync(process.execPath, [__filename, '--check', dir, kind, id], { encoding: 'utf8', env: humanEnv(), timeout: 60000, windowsHide: true });
  try {
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } catch (e) {
    return [{ name: 'chequeos', ok: false, why: String(r.stderr || r.error || 'sin salida').trim().split('\n').slice(-3).join(' ') }];
  }
}
const find = (kind, id) => require(kind === 'task' ? './tasks' : './reviews').find((x) => x.id === id);

async function checkMain([dir, kind, id]) {
  const c = find(kind, id);
  const list = kind === 'task' ? c.check : { bug: c.proof };
  const out = [];
  for (const [name, fn] of Object.entries(list)) {
    for (const k of Object.keys(require.cache)) if (k.startsWith(dir)) delete require.cache[k]; // cada chequeo, desde cero
    try {
      await fn((m) => require(path.join(dir, m)), require('assert'), dir);
      out.push({ name, ok: true });
    } catch (e) {
      out.push({ name, ok: false, why: String(e.message).split('\n')[0].slice(0, 160) });
    }
  }
  process.stdout.write('\n' + JSON.stringify(out) + '\n');
}

const testsPass = (dir) => sh(dir, process.execPath, ['--test']).status === 0 && sh(dir, process.execPath, ['scripts/build.js']).status === 0;
const countTests = (dir) => fs.readdirSync(path.join(dir, 'tests'), { recursive: true }).filter((f) => /\.js$/.test(f))
  .reduce((n, f) => n + (fs.readFileSync(path.join(dir, 'tests', String(f)), 'utf8').match(/^\s*(?:await\s+)?(?:\w+\.)?(?:test|it)\(/gm) || []).length, 0);

// Corre un comando mostrando que sigue vivo. Devuelve { code, out, ms }.
function run(cmd, args, { cwd, input, env, timeoutMin }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, { cwd, env: humanEnv(env), shell: WIN && !path.isAbsolute(cmd), windowsHide: true, detached: !WIN, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const stop = () => {
      try {
        if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        else process.kill(-child.pid, 'SIGKILL');
      } catch (e) { /* ya terminó */ }
    };
    const onInt = () => { stop(); process.exit(130); };
    process.once('SIGINT', onInt);
    const timer = setTimeout(() => { err += '\ntimeout'; stop(); }, timeoutMin * 60000);
    const done = (code) => {
      clearTimeout(timer);
      process.removeListener('SIGINT', onInt);
      resolve({ code, out, err, ms: Date.now() - t0 });
    };
    child.on('error', (e) => { err += e.message; done(127); });
    child.on('close', done);
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}

// Objetos `result` de claude --output-format json mezclados con otra salida.
const results = (out) => out.split(/\r?\n/).filter((l) => l.startsWith('{')).map((l) => {
  try {
    return JSON.parse(l);
  } catch (e) {
    return null;
  }
}).filter((r) => r && r.type === 'result');

function saveResults(name, data) {
  fs.mkdirSync(RESULTS, { recursive: true });
  const f = path.join(RESULTS, name + '.json');
  fs.writeFileSync(f, JSON.stringify(data, null, 1) + '\n');
  return f;
}
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');

function table(head, rows) {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => r.map((c, i) => (i ? String(c).padStart(w[i]) : String(c).padEnd(w[i]))).join('  ');
  return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n');
}

function options(argv, spec) {
  const o = Object.assign({}, spec);
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !(k in spec)) throw new Error('opción desconocida: ' + argv[i] + ' (--help)');
    if (typeof spec[k] === 'boolean') o[k] = true;
    else if (argv[i + 1] === undefined) throw new Error('falta el valor de --' + k);
    else if (Array.isArray(spec[k])) o[k] = (o[k] === spec[k] ? [] : o[k]).concat(argv[++i].split(','));
    else o[k] = typeof spec[k] === 'number' ? Number(argv[++i]) : argv[++i];
    if (typeof o[k] === 'number' && !(o[k] > 0)) throw new Error('--' + k + ' tiene que ser un número mayor que 0');
  }
  return o;
}
const help = (file) => fs.readFileSync(file, 'utf8').split('*/')[0].replace(/^#!.*\n/, '').replace(/^'use strict';\n/, '').replace(/^\/\*\n?/, '').replace(/^ \* ?/gm, '');
const drop = (dir, keep) => keep || fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });

module.exports = { ROOT, TOOLS, sh, git, apply, project, variantRoot, install, check, testsPass, countTests, run, results, saveResults, stamp, table, options, help, drop };

if (require.main === module && process.argv[2] === '--check') {
  checkMain(process.argv.slice(3)).then(() => process.exit(0), (e) => {
    console.error(e);
    process.exit(1);
  });
}
