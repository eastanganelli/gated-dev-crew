#!/usr/bin/env node
/*
 * ensure-tools.js — instala y actualiza las herramientas de análisis que usan los agentes:
 * opengrep (SAST), osv-scanner (SCA), gitleaks (secretos) y actionlint (workflows de GitHub). El filtro por diff es diff-findings.js.
 * Sin dependencias, Node >= 16. Solo descarga releases oficiales de GitHub.
 *
 *   node ensure-tools.js                    asegura todas (sin red si se chequearon hace < 7 días)
 *   node ensure-tools.js opengrep gitleaks  solo esas
 *   node ensure-tools.js --update           fuerza el chequeo de versión nueva
 *   node ensure-tools.js --check            estado local, sin red
 *   node ensure-tools.js --path             imprime la carpeta bin
 *   node ensure-tools.js --remove           borra las herramientas instaladas
 *
 * Opciones:
 *   --min-age-days N       solo releases publicados hace al menos N días (default 7; 0 = la última)
 *   --check-every-days N   cada cuánto buscar versiones nuevas (default 7)
 *   --require-signature    falla si una herramienta firmada no se puede verificar (requiere cosign)
 *   --dir <dir>            carpeta de instalación (default ~/.claude/tools)
 *   --platform <os-arch>   bajar para otra plataforma (windows-x64, windows-arm64, darwin-x64,
 *                          darwin-arm64, linux-x64, linux-arm64). Requiere --dir. Sin prueba de ejecución.
 *
 * Plataformas: Windows 10/11 (x64, arm64), macOS (Intel, Apple Silicon), Linux (x64, arm64).
 *  - La descompresión (.zip y .tar.gz) es JavaScript puro: no depende del tar del sistema
 *    (en Git Bash el tar de GNU no abre .zip y malinterpreta rutas C:\…).
 *  - Windows: además del lanzador para bash se crea uno .cmd para cmd/PowerShell.
 *    En ARM64, Opengrep no publica binario nativo: se usa el x64 (emulación de Windows 11).
 *  - macOS: se quita el atributo de cuarentena si lo hubiera.
 *  - Cada herramienta guarda para qué plataforma se instaló; si cambia, se reinstala.
 *
 * Variables: GITHUB_TOKEN o GH_TOKEN (evita el límite de 60 consultas/hora; solo se envía a api.github.com).
 *            HTTPS_PROXY / NO_PROXY se respetan (proxy HTTP con CONNECT, con o sin usuario).
 *            GDC_TOOLS_MIN_AGE_DAYS / GDC_TOOLS_CHECK_EVERY_DAYS: defaults de las opciones.
 *            Además de la terminal, se leen del bloque "env" de ~/.claude/settings.json y de
 *            .claude/settings.json / .claude/settings.local.json del proyecto (ver docs/es/configuration.md).
 *            La variable de la terminal gana; entre archivos gana local > proyecto > usuario.
 *
 * Seguridad:
 *  - Solo HTTPS y solo hosts de GitHub. Repos oficiales fijos en la tabla TOOLS.
 *  - Ignora drafts y prereleases. Espera mínima (--min-age-days): un release comprometido
 *    suele detectarse y retirarse en horas o días; no instalarlo apenas sale es la defensa principal.
 *  - SHA-256 verificado contra el digest que publica GitHub y contra el archivo de checksums
 *    del release cuando existe. Ambos tienen que coincidir. Sin ninguno → no instala.
 *  - Firma Sigstore (Opengrep) verificada con cosign si está instalado.
 *  - Prueba de humo (--version) antes de reemplazar la versión anterior; si falla, no toca nada.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

// Variables del bloque "env" de settings.json (usuario → proyecto → local; la terminal gana).
// Solo las que usa este script. Así se configura igual que dentro de Claude Code.
const ENV_KEYS = /^(GDC_TOOLS_[A-Z_]+|GITHUB_TOKEN|GH_TOKEN|HTTPS_PROXY|https_proxy|NO_PROXY|no_proxy)$/;
function applySettingsEnv() {
  const userDir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
  const files = [path.join(userDir, 'settings.json')];
  let d = process.cwd();
  for (let i = 0; i < 40; i++) {
    const c = path.join(d, '.claude');
    if (path.resolve(c) !== userDir && (fs.existsSync(path.join(c, 'settings.json')) || fs.existsSync(path.join(c, 'settings.local.json')))) {
      files.push(path.join(c, 'settings.json'), path.join(c, 'settings.local.json'));
      break;
    }
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  const merged = {};
  for (const f of files) {
    try {
      const env = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')).env || {};
      for (const [k, v] of Object.entries(env)) if (ENV_KEYS.test(k)) merged[k] = String(v);
    } catch (e) { /* no existe o inválido: se ignora */ }
  }
  for (const [k, v] of Object.entries(merged)) if (process.env[k] === undefined) process.env[k] = v;
}
applySettingsEnv();

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const optVal = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const numOpt = (n, env, d) => {
  const v = optVal(n) !== undefined ? optVal(n) : process.env[env];
  const x = Number(v);
  return v !== undefined && Number.isFinite(x) && x >= 0 ? x : d;
};

const CFG = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const ROOT = path.resolve(optVal('--dir') || path.join(CFG, 'tools'));
const BIN = path.join(ROOT, 'bin');
const STATE = path.join(ROOT, 'state.json');
const MIN_AGE_DAYS = numOpt('--min-age-days', 'GDC_TOOLS_MIN_AGE_DAYS', 7);
const CHECK_EVERY_DAYS = numOpt('--check-every-days', 'GDC_TOOLS_CHECK_EVERY_DAYS', 7);
const DAY = 864e5;

const HOST_PLAT = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[process.platform];
const HOST_ARCH = { x64: 'x64', arm64: 'arm64' }[process.arch];
const HOST_KEY = HOST_PLAT && HOST_ARCH ? HOST_PLAT + '-' + HOST_ARCH : process.platform + '-' + process.arch;
const PLATFORMS = ['windows-x64', 'windows-arm64', 'darwin-x64', 'darwin-arm64', 'linux-x64', 'linux-arm64'];
const KEY = optVal('--platform') || HOST_KEY;
const [PLAT, ARCH] = PLATFORMS.includes(KEY) ? KEY.split('-') : [undefined, undefined];
const IS_WIN = PLAT === 'windows';
const NATIVE = KEY === HOST_KEY; // si no, no se puede ejecutar la prueba de humo

// Repos oficiales y nombres de archivo por plataforma. undefined = sin binario oficial.
const TOOLS = {
  opengrep: {
    repo: 'opengrep/opengrep',
    asset: () => ({
      'linux-x64': 'opengrep_linux_x86',
      'linux-arm64': 'opengrep_linux_aarch64',
      'darwin-x64': 'opengrep_osx_x86',
      'darwin-arm64': 'opengrep_osx_arm64',
      'windows-x64': 'opengrep_windows_x86.zip',
      'windows-arm64': 'opengrep_windows_x86.zip', // sin build ARM64 oficial: corre emulado
    })[KEY],
    sums: null,
    sigstore: {
      identity: '^https://github\\.com/opengrep/opengrep/',
      issuer: 'https://token.actions.githubusercontent.com',
    },
    exe: 'opengrep',
    versionArgs: ['--version'],
  },
  'osv-scanner': {
    repo: 'google/osv-scanner',
    asset: () => (ARCH ? 'osv-scanner_' + PLAT + '_' + (ARCH === 'x64' ? 'amd64' : 'arm64') + (IS_WIN ? '.exe' : '') : undefined),
    sums: () => 'osv-scanner_SHA256SUMS',
    exe: 'osv-scanner',
    versionArgs: ['--version'],
  },
  gitleaks: {
    repo: 'gitleaks/gitleaks',
    asset: (v) => (ARCH ? 'gitleaks_' + v + '_' + PLAT + '_' + ARCH + (IS_WIN ? '.zip' : '.tar.gz') : undefined),
    sums: (v) => 'gitleaks_' + v + '_checksums.txt',
    exe: 'gitleaks',
    versionArgs: ['version'],
  },
  actionlint: {
    repo: 'rhysd/actionlint',
    asset: (v) => (ARCH ? 'actionlint_' + v + '_' + PLAT + '_' + (ARCH === 'x64' ? 'amd64' : 'arm64') + (IS_WIN ? '.zip' : '.tar.gz') : undefined),
    sums: (v) => 'actionlint_' + v + '_checksums.txt',
    exe: 'actionlint',
    versionArgs: ['-version'],
  },
};

// ------------------------------------------------------------------ red
const ALLOWED_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

function proxyFor(host) {
  const p = process.env.HTTPS_PROXY || process.env.https_proxy || '';
  if (!p) return null;
  const np = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (np.includes('*') || np.some((d) => host === d.replace(/^\./, '') || host.endsWith('.' + d.replace(/^\./, '')))) return null;
  try {
    return new URL(p);
  } catch (e) {
    return null;
  }
}

// Túnel CONNECT a través de un proxy HTTP; devuelve un socket TLS hacia host:443.
function tunnel(proxy, host) {
  return new Promise((resolve, reject) => {
    const headers = { Host: host + ':443' };
    if (proxy.username) {
      const cred = decodeURIComponent(proxy.username) + ':' + decodeURIComponent(proxy.password || '');
      headers['Proxy-Authorization'] = 'Basic ' + Buffer.from(cred).toString('base64');
    }
    const req = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: host + ':443',
      headers,
      timeout: 30000,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error('proxy CONNECT ' + res.statusCode));
      }
      resolve(tls.connect({ socket, servername: host }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout del proxy')));
    req.on('error', reject);
    req.end();
  });
}

async function get(url, redirects = 0) {
  const u0 = new URL(url);
  const proxy = proxyFor(u0.hostname);
  const sock = proxy && u0.protocol === 'https:' && ALLOWED_HOSTS.has(u0.hostname) ? await tunnel(proxy, u0.hostname) : null;
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return reject(new Error('URL inválida'));
    }
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) {
      return reject(new Error('host no permitido: ' + u.hostname));
    }
    const headers = { 'User-Agent': 'gated-dev-crew-ensure-tools' };
    if (u.hostname === 'api.github.com') {
      headers.Accept = 'application/vnd.github+json';
      if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
    }
    const opts = { headers, timeout: 120000 };
    if (sock) {
      // agent:false crea un Agent nuevo e ignora createConnection; hace falta uno propio.
      const agent = new https.Agent({ keepAlive: false });
      agent.createConnection = () => sock;
      opts.agent = agent;
    }
    const req = https.get(u, opts, (res) => {
      const s = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(s) && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error('demasiadas redirecciones'));
        return resolve(get(new URL(res.headers.location, u).toString(), redirects + 1));
      }
      if (s !== 200) {
        res.resume();
        const rl = res.headers['x-ratelimit-remaining'] === '0' ? ' (límite de la API de GitHub: definí GITHUB_TOKEN)' : '';
        return reject(new Error('HTTP ' + s + rl));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// ------------------------------------------------------------------ estado
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8'));
  } catch (e) {
    return {};
  }
}
function saveState(st) {
  fs.mkdirSync(ROOT, { recursive: true });
  const tmp = STATE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2) + '\n');
  fs.renameSync(tmp, STATE);
}

// ------------------------------------------------------------------ lógica pura (testeable)
function pickRelease(releases, minAgeDays, now) {
  const cutoff = now - minAgeDays * DAY;
  return releases
    .filter((r) => r && !r.draft && !r.prerelease && r.published_at && Date.parse(r.published_at) <= cutoff)
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
}

function parseSums(text, name) {
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && m[2].trim() === name) return m[1].toLowerCase();
  }
  return null;
}

// Devuelve la lista de fuentes verificadas o lanza error.
function verifyHash(buf, expected) {
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  const sources = Object.entries(expected).filter(([, v]) => v);
  if (!sources.length) throw new Error('el release no publica ningún hash verificable; no se instala');
  for (const [src, v] of sources) {
    if (v.toLowerCase() !== actual) throw new Error('SHA-256 no coincide con ' + src + ' (esperado ' + v.slice(0, 12) + '…, obtenido ' + actual.slice(0, 12) + '…)');
  }
  return sources.map(([s]) => s);
}

// ------------------------------------------------------------------ descompresión (JS puro)
// Ruta segura dentro de dest: rechaza absolutas y '..' (zip-slip).
function safePath(dest, name) {
  const clean = String(name).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || clean.startsWith('/') || /^[A-Za-z]:/.test(clean)) throw new Error('ruta inválida en el archivo: ' + name);
  const full = path.resolve(dest, clean);
  if (full !== path.resolve(dest) && !full.startsWith(path.resolve(dest) + path.sep)) throw new Error('ruta fuera de destino: ' + name);
  return full;
}

function writeEntry(dest, name, data, mode) {
  const full = safePath(dest, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  if (mode && !IS_WIN && process.platform !== 'win32') fs.chmodSync(full, mode & 0o777);
}

function untarGz(buf, dest) {
  const tar = zlib.gunzipSync(buf);
  let off = 0;
  let longName = null;
  let paxPath = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).split('\0')[0];
    let name = str(0, 100);
    const mode = parseInt(str(100, 108).trim() || '0', 8);
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = h[156] === 0 ? '0' : String.fromCharCode(h[156]);
    if (h.toString('utf8', 257, 262) === 'ustar' && str(345, 500)) name = str(345, 500) + '/' + name;
    const data = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = data.toString('utf8').split('\0')[0];
      continue;
    }
    if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8'));
      if (m) paxPath = m[1];
      continue;
    }
    if (type === 'g') continue;
    if (paxPath) name = paxPath;
    else if (longName) name = longName;
    paxPath = longName = null;
    if (type === '0' || type === '7') writeEntry(dest, name, data, mode);
    else if (type === '5') fs.mkdirSync(safePath(dest, name), { recursive: true });
    // enlaces y dispositivos: se ignoran
  }
}

function unzip(buf, dest) {
  const minEocd = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minEocd; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip inválido');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error('zip64 no soportado');
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: directorio central dañado');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const extAttr = buf.readUInt32LE(p + 38);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('zip: cabecera local dañada');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    if (name.endsWith('/')) {
      fs.mkdirSync(safePath(dest, name), { recursive: true });
      continue;
    }
    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error('zip: método de compresión ' + method + ' no soportado');
    if (data.length !== usize) throw new Error('zip: tamaño incorrecto en ' + name);
    writeEntry(dest, name, data, extAttr >>> 16);
  }
}

// ------------------------------------------------------------------ helpers de archivos
function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch (e) { /* nada */ }
}

function findExe(dir, exe) {
  const want = new Set([exe, exe + '.exe']);
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (want.has(e.name)) return full;
    }
  }
  return null;
}

function hasCmd(cmd) {
  const r = spawnSync(cmd, ['version'], { stdio: 'ignore', timeout: 15000, shell: false });
  return !r.error;
}

function writeShim(name, exe, relExe) {
  fs.mkdirSync(BIN, { recursive: true });
  const target = path.join('..', name, relExe);
  const shim = path.join(BIN, exe);
  rmrf(shim);
  if (IS_WIN) {
    // Git Bash (el shell de Claude Code en Windows) y cmd/PowerShell.
    fs.writeFileSync(shim, '#!/bin/sh\nexec "$(dirname "$0")/' + target.split(/[\\/]/).join('/') + '" "$@"\n');
    rmrf(shim + '.cmd');
    fs.writeFileSync(shim + '.cmd', '@"%~dp0' + target.split(/[\\/]/).join('\\') + '" %*\r\n');
    return;
  }
  try {
    fs.symlinkSync(target, shim);
  } catch (e) {
    fs.writeFileSync(shim, '#!/bin/sh\nexec "$(dirname "$0")/' + target + '" "$@"\n', { mode: 0o755 });
  }
}

// ------------------------------------------------------------------ instalación de una herramienta
async function ensure(name, st, force) {
  const t = TOOLS[name];
  const cur = st[name];
  const now = Date.now();
  // Instalada para otra plataforma (carpeta compartida, cambio de máquina) → reinstalar.
  const installed = cur && cur.exe && (cur.platform || HOST_KEY) === KEY && fs.existsSync(path.join(ROOT, name, cur.exe));

  if (installed && !force && now - (cur.checkedAt || 0) < CHECK_EVERY_DAYS * DAY) {
    return 'ok ' + name + ' ' + cur.version;
  }

  const rels = JSON.parse((await get('https://api.github.com/repos/' + t.repo + '/releases?per_page=30')).toString('utf8'));
  if (!Array.isArray(rels)) throw new Error('respuesta inesperada de GitHub');
  const rel = pickRelease(rels, MIN_AGE_DAYS, now);
  if (!rel) throw new Error('ningún release estable con más de ' + MIN_AGE_DAYS + ' días');
  const version = String(rel.tag_name).replace(/^v/, '');

  if (installed && cur.version === version) {
    st[name] = Object.assign({}, cur, { checkedAt: now });
    return 'ok ' + name + ' ' + version + ' (al día)';
  }

  const assetName = t.asset(version);
  if (!assetName) throw new Error('sin binario oficial para ' + KEY);
  const byName = (n) => (rel.assets || []).find((a) => a.name === n);
  const asset = byName(assetName);
  if (!asset) throw new Error('el release ' + rel.tag_name + ' no tiene ' + assetName);

  const buf = await get(asset.browser_download_url);
  const expected = {
    'digest de GitHub': asset.digest && /^sha256:/.test(asset.digest) ? asset.digest.slice(7) : null,
  };
  if (t.sums) {
    const sa = byName(t.sums(version));
    if (sa) {
      const h = parseSums((await get(sa.browser_download_url)).toString('utf8'), assetName);
      if (!h) throw new Error(t.sums(version) + ' no lista ' + assetName);
      expected[t.sums(version)] = h;
    }
  }
  const verified = verifyHash(buf, expected);

  // Staging
  fs.mkdirSync(ROOT, { recursive: true });
  const staging = path.join(ROOT, '.staging-' + name + '-' + process.pid);
  rmrf(staging);
  fs.mkdirSync(staging, { recursive: true });
  const dl = path.join(ROOT, '.dl-' + process.pid + '-' + assetName);
  try {
    fs.writeFileSync(dl, buf);

    // Firma Sigstore
    if (t.sigstore) {
      const sig = byName(assetName + '.sig');
      const cert = byName(assetName + '.cert');
      if (sig && cert && hasCmd('cosign')) {
        fs.writeFileSync(dl + '.sig', await get(sig.browser_download_url));
        fs.writeFileSync(dl + '.cert', await get(cert.browser_download_url));
        const r = spawnSync(
          'cosign',
          ['verify-blob', '--signature', dl + '.sig', '--certificate', dl + '.cert',
            '--certificate-identity-regexp', t.sigstore.identity,
            '--certificate-oidc-issuer', t.sigstore.issuer, dl],
          { encoding: 'utf8', timeout: 120000 }
        );
        if (r.status !== 0) throw new Error('firma Sigstore inválida: ' + String(r.stderr || r.error).trim().split('\n').pop());
        verified.push('firma Sigstore');
      } else if (has('--require-signature')) {
        throw new Error(sig && cert ? 'cosign no instalado y se pidió --require-signature' : 'el release no trae firma');
      }
    }

    if (/\.zip$/i.test(assetName)) unzip(buf, staging);
    else if (/\.(tar\.gz|tgz)$/i.test(assetName)) untarGz(buf, staging);
    else {
      fs.copyFileSync(dl, path.join(staging, t.exe + (IS_WIN ? '.exe' : '')));
    }
  } finally {
    for (const f of [dl, dl + '.sig', dl + '.cert']) rmrf(f);
  }

  const exePath = findExe(staging, t.exe);
  if (!exePath) {
    rmrf(staging);
    throw new Error('no encontré ' + t.exe + ' dentro de ' + assetName);
  }
  if (!IS_WIN && process.platform !== 'win32') fs.chmodSync(exePath, 0o755);
  if (process.platform === 'darwin') {
    // Node no marca cuarentena, pero si el archivo la trae Gatekeeper bloquearía la ejecución.
    spawnSync('xattr', ['-dr', 'com.apple.quarantine', staging], { stdio: 'ignore' });
  }

  // Prueba de humo antes de reemplazar (solo si es la plataforma de esta máquina)
  if (NATIVE) {
    const smoke = spawnSync(exePath, t.versionArgs, { encoding: 'utf8', timeout: 60000 });
    if (smoke.error || smoke.status !== 0) {
      rmrf(staging);
      let why = smoke.error ? smoke.error.message : 'exit ' + smoke.status;
      if (process.platform === 'darwin' && smoke.signal === 'SIGKILL') why += '; macOS lo rechazó (firma o Gatekeeper)';
      if (process.platform === 'linux' && smoke.error && smoke.error.code === 'ENOENT') why += '; ¿libc distinta, p. ej. Alpine/musl?';
      throw new Error('el binario no arranca (' + why + '); se conserva la versión anterior');
    }
  } else {
    verified.push('sin prueba de ejecución: ' + KEY);
  }

  // Reemplazo
  const toolDir = path.join(ROOT, name);
  const old = toolDir + '.old';
  rmrf(old);
  if (fs.existsSync(toolDir)) fs.renameSync(toolDir, old);
  try {
    fs.renameSync(staging, toolDir);
  } catch (e) {
    if (fs.existsSync(old)) fs.renameSync(old, toolDir);
    rmrf(staging);
    throw new Error('no se pudo reemplazar (¿está en uso?): ' + e.message);
  }
  rmrf(old);
  const relExe = path.relative(toolDir, path.join(toolDir, path.relative(staging, exePath)));
  writeShim(name, t.exe, relExe);

  st[name] = { version, platform: KEY, exe: relExe, repo: t.repo, publishedAt: rel.published_at, installedAt: now, checkedAt: now, verified };
  return (installed ? 'actualizado ' + name + ' ' + cur.version + ' → ' : 'instalado ' + name + ' ') + version + ' [' + verified.join(', ') + ']';
}

// ------------------------------------------------------------------ main
async function main() {
  if (has('--help') || has('-h')) {
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^[\s\S]*?\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  if (has('--path')) {
    console.log(BIN);
    return 0;
  }
  const flagsWithValue = new Set(['--min-age-days', '--check-every-days', '--dir', '--platform']);
  const names = args.filter((a, i) => !a.startsWith('--') && !flagsWithValue.has(args[i - 1]));
  const unknown = names.filter((n) => !TOOLS[n]);
  if (unknown.length) {
    console.error('Herramienta desconocida: ' + unknown.join(', ') + '. Disponibles: ' + Object.keys(TOOLS).join(', '));
    return 2;
  }
  const list = names.length ? names : Object.keys(TOOLS);

  if (has('--remove')) {
    for (const n of list) {
      rmrf(path.join(ROOT, n));
      for (const s of [TOOLS[n].exe, TOOLS[n].exe + '.cmd']) rmrf(path.join(BIN, s));
      const st = loadState();
      delete st[n];
      saveState(st);
      console.log('borrado ' + n);
    }
    return 0;
  }

  if (has('--check')) {
    const st = loadState();
    let missing = 0;
    for (const n of list) {
      const c = st[n];
      if (!c || !fs.existsSync(path.join(ROOT, n, c.exe || ''))) {
        missing++;
        console.log('falta ' + n);
      } else if ((c.platform || HOST_KEY) !== KEY) {
        missing++;
        console.log('otra plataforma ' + n + ' ' + c.version + ' (' + c.platform + ', esta es ' + KEY + ')');
      } else {
        const age = Math.floor((Date.now() - (c.checkedAt || 0)) / DAY);
        console.log('ok ' + n + ' ' + c.version + (age >= CHECK_EVERY_DAYS ? ' (sin chequear hace ' + age + ' días)' : ''));
      }
    }
    return missing ? 1 : 0;
  }

  if (!ARCH || !PLAT) {
    console.error('Plataforma no soportada: ' + KEY + '. Soportadas: ' + PLATFORMS.join(', '));
    return 1;
  }
  if (!NATIVE && !optVal('--dir')) {
    console.error('--platform ' + KEY + ' distinta de esta máquina (' + HOST_KEY + '): indicá --dir para no mezclarla con tus herramientas.');
    return 2;
  }

  const st = loadState();
  let failed = 0;
  for (const n of list) {
    try {
      console.log(await ensure(n, st, has('--update')));
    } catch (e) {
      failed++;
      console.log('FAIL ' + n + ': ' + e.message);
    }
    saveState(st);
  }
  if (!failed) console.log('bin: ' + BIN);
  return failed ? 1 : 0;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error('ERROR: ' + e.message);
      process.exit(1);
    }
  );
} else {
  module.exports = { pickRelease, parseSums, verifyHash, untarGz, unzip, TOOLS };
}
