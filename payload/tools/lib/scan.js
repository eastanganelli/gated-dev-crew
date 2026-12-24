'use strict';
/*
 * scan.js (lib) — SAST (opengrep), secretos (gitleaks) y dependencias (osv-scanner) sobre archivos dados,
 * filtrados a las líneas nuevas con diff-findings.js. Sin modelo. Una herramienta que falla nunca cuenta
 * como "limpio": queda en `skipped` con el motivo.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('./project');
const { run } = require('./proc');

const TOOLS = path.join(__dirname, '..');
const BIN = path.join(TOOLS, 'bin');
const ORDER = ['SECRET', 'SAST', 'SCA'];
const PER_FILE = 20; // más archivos que esto: gitleaks sobre toda la carpeta
const CHUNK = 100; // archivos por comando (tope de largo de línea de Windows)

const MANIFEST_RE = /^(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|requirements.*\.txt|poetry\.lock|uv\.lock|pyproject\.toml|Pipfile(\.lock)?|.*\.csproj|packages\.lock\.json|packages-lock\.json|Directory\.Packages\.props|pubspec\.(yaml|lock)|platformio\.ini|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock)|pom\.xml|gradle\.lockfile|conan\.lock|manifest\.json)$/i;
const isManifest = (f) => {
  const b = path.posix.basename(f);
  return MANIFEST_RE.test(b) && (b.toLowerCase() !== 'manifest.json' || /(^|\/)Packages\/manifest\.json$/.test(f)); // Unity
};

// Comando del CLAUDE.md → argv. Corre sin shell: mismas reglas en Windows, macOS y Linux.
function argvOf(cmd) {
  const out = [];
  for (const m of String(cmd).matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)) {
    out.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, (x, a, b) => (a !== undefined ? a : b))
      .replace(/^~(?=[\\/])/, () => os.homedir())
      .replace(/^\$(?:\{HOME\}|HOME)(?=[\\/])/, () => os.homedir())
      .replace(/^\$(?:\{CLAUDE_CONFIG_DIR\}|CLAUDE_CONFIG_DIR)(?=[\\/])/, () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')));
  }
  return out;
}
const fill = (argv, files) => argv.reduce((a, x) => a.concat(x.includes('{files}') ? files.map((f) => x.replace('{files}', () => f)) : [x]), []);
const chunks = (l) => Array.from({ length: Math.ceil(l.length / CHUNK) }, (_, i) => l.slice(i * CHUNK, (i + 1) * CHUNK));

// Comandos (argv) de un chequeo. null = desactivado con "none".
function commands(root, tag, cfg, files) {
  const own = cfg[{ SAST: 'sast_cmd', SECRET: 'secrets_cmd', SCA: 'sca_cmd' }[tag]];
  if (own && /^none$/i.test(own)) return null;
  if (own) {
    const argv = argvOf(own);
    return own.includes('{files}') ? chunks(files).map((c) => fill(argv, c)) : [argv];
  }
  if (tag === 'SAST') return chunks(files).map((c) => [path.join(BIN, 'opengrep'), 'scan', '--config', 'auto', '--sarif', '--quiet'].concat(c));
  if (tag === 'SCA') return [[path.join(BIN, 'osv-scanner'), 'scan', 'source', '-r', '.', '--format', 'json']];
  // Con un archivo como destino gitleaks no busca la config del repo: se la pasamos.
  const conf = fs.existsSync(path.join(root, '.gitleaks.toml')) ? ['--config', '.gitleaks.toml'] : [];
  return (files.length > PER_FILE ? ['.'] : files)
    .map((f) => [path.join(BIN, 'gitleaks'), 'dir', f, '--no-banner', '--redact', '-l', 'error', '--report-format', 'sarif', '--report-path', '-'].concat(conf));
}

const installed = (exe) => ['', '.exe', '.cmd'].some((x) => fs.existsSync(exe + x));

/*
 * opts: files (relativos a root), base (default HEAD), tags, ensure (instalar lo que falte), ms (tope).
 * Devuelve { lines: ['SECRET ruta:línea [regla] mensaje'], clean: [tags], skipped: ['TAG: motivo'] }.
 */
async function scan(root, cfg, opts) {
  const all = opts.files.filter((f) => fs.existsSync(path.join(root, f)));
  const code = all.filter((f) => P.classify(f, cfg) !== 'doc').map((f) => (f.startsWith('-') ? './' + f : f));
  const mine = new Set(opts.files);
  const tags = opts.tags || ORDER;
  const deadline = Date.now() + (opts.ms || 540000);
  const out = { lines: [], clean: [], skipped: [] };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-scan-'));
  let seq = 0;
  const exec = (argv) => run(argv, { cwd: root, ms: deadline - Date.now(), log: path.join(tmp, String(seq++)) });
  const ensured = new Map();
  const ready = async (exe) => {
    if (path.dirname(path.resolve(exe)) !== path.resolve(BIN) || installed(exe)) return true;
    if (!opts.ensure) return false;
    const name = path.basename(exe).replace(/\.\w+$/, '');
    if (!ensured.has(name)) ensured.set(name, exec([process.execPath, path.join(TOOLS, 'ensure-tools.js'), name]));
    await ensured.get(name);
    return installed(exe);
  };

  const one = async (tag) => {
    const files = tag === 'SAST' ? code : all.map((f) => (f.startsWith('-') ? './' + f : f));
    if (!files.length || (tag === 'SCA' && !opts.files.some(isManifest))) return;
    const cmds = commands(root, tag, cfg, files);
    if (!cmds) return;
    if (!(await ready(cmds[0][0]))) return void out.skipped.push(tag + ': falta ' + path.basename(cmds[0][0]));
    const lines = [];
    const queue = cmds.slice();
    let why = '';
    const worker = async () => {
      while (queue.length && !why) {
        const argv = [process.execPath, path.join(TOOLS, 'diff-findings.js'), '--tag', tag, '--base', opts.base || 'HEAD', '--max', '200', '--require-json']
          .concat(tag === 'SCA' ? ['--clean-exit', '128'] : [], ['--run'], queue.shift());
        const r = await exec(argv);
        if (r.code !== 0 && r.code !== 1) why = r.code === 'timeout' ? 'sin tiempo' : r.out.trim().split(/\r?\n/).pop().replace(new RegExp('^' + tag + ': '), '').slice(0, 160);
        // Cambió un manifiesto pero la herramienta no encontró paquetes: no es "limpio".
        else if (tag === 'SCA' && /nada que revisar/.test(r.out)) why = 'sin lockfile que revisar';
        for (const l of r.out.split(/\r?\n/)) {
          const m = new RegExp('^' + tag + ' (.+?):(\\d+) ').exec(l);
          if (m && (tag === 'SCA' || mine.has(m[1]))) lines.push(l.slice(0, 260));
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    out.lines.push(...new Set(lines));
    if (why) out.skipped.push(tag + ': ' + why);
    else if (!lines.length) out.clean.push(tag);
  };
  try {
    await Promise.all(tags.map(one));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const rank = (l) => ORDER.indexOf(l.split(' ')[0]);
  out.lines.sort((a, b) => rank(a) - rank(b));
  return out;
}

module.exports = { scan, commands, argvOf, isManifest, ORDER };
