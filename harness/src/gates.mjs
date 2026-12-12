// Gates deterministas: corren en código, sin tokens. Los agentes solo ven el resultado recortado.
import fs from 'node:fs';
import path from 'node:path';
import { sh, tail, withFiles, matchAny } from './util.mjs';

const nodeQ = (p) => '"' + p.replace(/\\/g, '/') + '"';

export async function runCmd(cfg, key, files, label = key) {
  const cmd = withFiles(cfg.commands[key], files);
  if (!cmd) return { ran: false, ok: true, label };
  const r = await sh(cmd, { cwd: cfg.root, timeoutSec: cfg.commandTimeoutSec });
  return { ran: true, ok: r.code === 0, label, cmd, code: r.code, out: tail(r.out, 40) };
}

// Suite completa: test_cmd sin {files}.
export function fullTestCfg(cfg) {
  const t = cfg.commands.test;
  return t && t.includes('{files}') ? t.replace(/\{files\}/g, '').replace(/\s+$/, '') : t;
}

function bin(cfg, name) {
  const exe = process.platform === 'win32' ? name + '.exe' : name;
  return path.join(cfg.toolsBin, exe);
}

async function ensureTool(cfg, name) {
  if (fs.existsSync(bin(cfg, name))) return true;
  const ensure = path.join(cfg.tools, 'ensure-tools.js');
  if (!fs.existsSync(ensure)) return false;
  await sh('node ' + nodeQ(ensure) + ' ' + name, { cwd: cfg.root, timeoutSec: 600 });
  return fs.existsSync(bin(cfg, name));
}

function parseFindings(tag, out) {
  const re = new RegExp('^' + tag + ' (\\S+?):(\\d+)\\s+(?:\\[([^\\]]+)\\]\\s*)?(.*)$');
  const list = [];
  for (const line of String(out).split(/\r?\n/)) {
    const m = re.exec(line.trim());
    if (m) list.push({ tag, path: m[1], line: +m[2], rule: m[3] || '', msg: m[4].slice(0, 200), raw: line.trim() });
  }
  return list;
}

// Un chequeo filtrado por diff-findings. Devuelve { tag, status: clean|findings|skipped, findings, why }.
async function scan(cfg, tag, cmd, { json = true, cleanExit } = {}) {
  const df = nodeQ(path.join(cfg.tools, 'diff-findings.js'));
  let full;
  if (json) full = 'node ' + df + ' --tag ' + tag + ' --require-json' + (cleanExit ? ' --clean-exit ' + cleanExit : '') + ' --run ' + cmd;
  else full = cmd + ' 2>&1 | node ' + df + ' --tag ' + tag;
  const r = await sh(full, { cwd: cfg.root, timeoutSec: cfg.commandTimeoutSec });
  if (r.code === 2 || r.code === 127) return { tag, status: 'skipped', findings: [], why: tail(r.out, 3) };
  const findings = parseFindings(tag, r.out);
  return { tag, status: findings.length ? 'findings' : 'clean', findings };
}

// Escaneo de seguridad + CQ en paralelo (procesos del SO, sin LLM).
// which: subconjunto de ['SAST','SECRET','SCA','CQ'].
export async function securityScan(cfg, files, which) {
  const jobs = [];
  const c = cfg.commands;
  const skip = (tag, why) => jobs.push(Promise.resolve({ tag, status: 'skipped', findings: [], why }));
  const quoted = files.map((f) => '"' + f + '"').join(' ');

  if (which.includes('SAST')) {
    if (cfg.commands.sast === null && 'sast' in cfg.commands) skip('SAST', 'desactivado');
    else if (!files.length) skip('SAST', 'sin archivos');
    else if (c.sast) jobs.push(scan(cfg, 'SAST', withFiles(c.sast, files)));
    else jobs.push(ensureTool(cfg, 'opengrep').then((ok) => (ok ? scan(cfg, 'SAST', '"' + bin(cfg, 'opengrep') + '" scan --config auto --sarif --quiet ' + quoted) : { tag: 'SAST', status: 'skipped', findings: [], why: 'falta opengrep' })));
  }
  if (which.includes('SECRET')) {
    if (cfg.commands.secrets === null && 'secrets' in cfg.commands) skip('SECRET', 'desactivado');
    else if (c.secrets) jobs.push(scan(cfg, 'SECRET', withFiles(c.secrets, files) || c.secrets));
    else jobs.push(ensureTool(cfg, 'gitleaks').then((ok) => (ok ? scan(cfg, 'SECRET', '"' + bin(cfg, 'gitleaks') + '" dir . --no-banner --redact -l error --report-format sarif --report-path -') : { tag: 'SECRET', status: 'skipped', findings: [], why: 'falta gitleaks' })));
  }
  if (which.includes('SCA')) {
    if (cfg.commands.sca === null && 'sca' in cfg.commands) skip('SCA', 'desactivado');
    else if (c.sca) jobs.push(scan(cfg, 'SCA', c.sca, { cleanExit: 128 }));
    else jobs.push(ensureTool(cfg, 'osv-scanner').then((ok) => (ok ? scan(cfg, 'SCA', '"' + bin(cfg, 'osv-scanner') + '" scan source -r . --format json', { cleanExit: 128 }) : { tag: 'SCA', status: 'skipped', findings: [], why: 'falta osv-scanner' })));
  }
  if (which.includes('CQ')) {
    const lint = withFiles(c.lint, files);
    if (lint) jobs.push(scan(cfg, 'CQ', lint, { json: false }));
  }
  return Promise.all(jobs);
}

export function manifestsTouched(cfg, files) {
  return files.some((f) => matchAny(f, cfg.manifestGlobs));
}

export function summarizeScan(results) {
  return results.map((r) => r.tag + ':' + (r.status === 'findings' ? r.findings.length : r.status)).join(' ');
}
