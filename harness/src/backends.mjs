// Dos formas de correr un agente, misma interfaz:
//   sdk → @anthropic-ai/claude-agent-sdk (API key / Bedrock / Vertex / Foundry; pago por token)
//   cli → claude -p de tu instalación de Claude Code (tu login: suscripción o API key)
// Anthropic no permite usar el login de claude.ai en productos hechos con el Agent SDK, así que el
// backend sdk exige credenciales de API. La suscripción va por cli, que es Claude Code mismo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { norm, rel, matchAny } from './util.mjs';

const ENV = { GDC_HARNESS: '1', CLAUDE_AGENT_SDK_CLIENT_APP: 'gdc-harness/0.1' };
const SETTING_SOURCES = ['project', 'local']; // sin ~/.claude: ni hooks globales ni CLAUDE.md global

export function hasApiCredentials(env = process.env) {
  return !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.CLAUDE_CODE_USE_BEDROCK || env.CLAUDE_CODE_USE_VERTEX || env.CLAUDE_CODE_USE_FOUNDRY);
}

async function loadSdk() {
  try {
    return await import('@anthropic-ai/claude-agent-sdk');
  } catch {
    return null;
  }
}

export async function pickBackend(cfg) {
  if (cfg.backend === 'sdk') {
    if (!hasApiCredentials()) throw new Error('backend sdk necesita ANTHROPIC_API_KEY (o Bedrock/Vertex/Foundry). Para usar tu suscripción: --backend cli');
    if (!(await loadSdk())) throw new Error('falta @anthropic-ai/claude-agent-sdk: corré npm install en la carpeta harness/');
    return 'sdk';
  }
  if (cfg.backend === 'cli') return 'cli';
  return hasApiCredentials() && (await loadSdk()) ? 'sdk' : 'cli';
}

function normalizeResult(msg, started) {
  const out = {
    ok: msg && msg.subtype === 'success' && !msg.is_error && msg.structured_output != null,
    output: msg ? msg.structured_output ?? null : null,
    subtype: msg ? msg.subtype : 'no_result',
    costUsd: (msg && msg.total_cost_usd) || 0,
    usage: (msg && msg.usage) || {},
    turns: (msg && msg.num_turns) || 0,
    sessionId: msg && msg.session_id,
    ms: Date.now() - started,
  };
  if (!out.ok) out.error = (msg && (msg.subtype !== 'success' ? msg.subtype : 'sin structured_output')) || 'sin resultado';
  return out;
}

// ---------------------------------------------------------------- sdk
async function runSdk(spec, userPrompt, cfg) {
  const { query } = await loadSdk();
  const started = Date.now();
  const writeGuard = async (input) => {
    const p = input.tool_input && (input.tool_input.file_path || input.tool_input.notebook_path);
    if (!p) return {};
    const r = rel(cfg.root, p);
    const w = spec.write || { files: [] };
    const okFile = (w.files || []).map(norm).includes(r) || (w.globs && matchAny(r, w.globs));
    const denied = (w.denyGlobs && matchAny(r, w.denyGlobs)) || !okFile;
    if (!denied) return {};
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'gdc: ' + r + ' fuera del alcance de ' + spec.role } };
  };
  let result = null;
  const q = query({
    prompt: userPrompt,
    options: {
      cwd: cfg.root,
      model: spec.model,
      effort: spec.effort,
      maxTurns: spec.maxTurns,
      maxBudgetUsd: spec.maxBudgetUsd,
      systemPrompt: cfg.systemPrompt === 'preset' ? { type: 'preset', preset: 'claude_code', append: spec.systemPrompt } : spec.systemPrompt,
      outputFormat: { type: 'json_schema', schema: spec.schema },
      allowedTools: spec.allowedTools,
      disallowedTools: spec.disallowedTools,
      permissionMode: 'dontAsk',
      settingSources: SETTING_SOURCES,
      mcpServers: {},
      env: { ...process.env, ...ENV },
      hooks: { PreToolUse: [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit', hooks: [writeGuard] }] },
    },
  });
  for await (const msg of q) if (msg.type === 'result') result = msg;
  return normalizeResult(result, started);
}

// ---------------------------------------------------------------- cli
let resolvedClaude = null;
function claudeExe(cfg) {
  if (resolvedClaude) return resolvedClaude;
  let exe = cfg.claudePath;
  if (process.platform === 'win32' && !/[\\/]/.test(exe)) {
    const r = spawnSync('where', [exe], { encoding: 'utf8' });
    const hits = (r.stdout || '').split(/\r?\n/).filter(Boolean);
    exe = hits.find((h) => /\.exe$/i.test(h)) || hits[0] || exe;
  }
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(exe)) {
    throw new Error('claude es un .cmd (' + exe + '): el backend cli necesita claude.exe (instalador nativo: "claude install") o --claude <ruta a claude.exe>');
  }
  resolvedClaude = exe;
  return exe;
}

function runCli(spec, userPrompt, cfg) {
  const started = Date.now();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-'));
  const sp = path.join(tmp, 'system.md');
  fs.writeFileSync(sp, spec.systemPrompt);
  const args = ['-p', '--output-format', 'json',
    '--json-schema', JSON.stringify(spec.schema),
    cfg.systemPrompt === 'preset' ? '--append-system-prompt-file' : '--system-prompt-file', sp,
    '--model', spec.model,
    '--effort', spec.effort,
    '--max-turns', String(spec.maxTurns),
    '--max-budget-usd', String(spec.maxBudgetUsd),
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--setting-sources', SETTING_SOURCES.join(','),
    '--strict-mcp-config',
    '--no-session-persistence',
    // una regla por argumento: una regla Bash(...) puede tener comas
    '--allowedTools', ...spec.allowedTools,
    '--disallowedTools', ...spec.disallowedTools,
  ];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(claudeExe(cfg), args, { cwd: cfg.root, env: { ...process.env, ...ENV }, windowsHide: true });
    } catch (e) {
      resolve({ ok: false, error: e.message, costUsd: 0, usage: {}, ms: 0 });
      return;
    }
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => resolve({ ok: false, error: 'no se pudo ejecutar claude: ' + e.message, costUsd: 0, usage: {}, ms: Date.now() - started }));
    child.on('close', (code) => {
      fs.rmSync(tmp, { recursive: true, force: true });
      let msg = null;
      try {
        msg = JSON.parse(out.trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop() || out);
      } catch {
        /* salida no JSON */
      }
      const r = normalizeResult(msg && msg.type === 'result' ? msg : null, started);
      if (!r.ok && !msg) r.error = 'claude salió con ' + code + ': ' + (err || out).trim().split(/\r?\n/).slice(-3).join(' | ');
      resolve(r);
    });
    child.stdin.end(userPrompt);
  });
}

export async function runAgent(backend, spec, userPrompt, cfg) {
  return backend === 'sdk' ? runSdk(spec, userPrompt, cfg) : runCli(spec, userPrompt, cfg);
}
