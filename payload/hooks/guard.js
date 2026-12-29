#!/usr/bin/env node
/*
 * Guardas globales para Claude Code: anti-loop y tope de subagentes en paralelo.
 *
 *   guard.js loop         PreToolUse Bash|Grep|Glob|Read: bloquea la misma llamada repetida
 *                         sin que haya cambiado ningún archivo entre medio. En los subagentes
 *                         del equipo, además bloquea descargas e instalaciones globales de
 *                         herramientas (tienen que pasar por ~/.claude/tools/ensure-tools.js) y todo lo que
 *                         publica o despliega.
 *                         Git: en subagentes del equipo y en proyectos con .gdc/ o commit_policy,
 *                         Tech Leader: lo que no es mirar ni correr lo del proyecto, se le pregunta al humano.
 *                         aplica tools/lib/git-policy.js (commits solo por tools/commit.js; push, el humano).
 *   guard.js user-prompt  UserPromptSubmit: registra lo que el humano autoriza en el chat. El modelo no
 *                         puede escribirlo por él. "aprobar T-001" (commit con su identidad),
 *                         "aprobar comandos" (los del proyecto, propuestos por init.js) y
 *                         "autorizo <agente> <modo|modelo|zona> [T-001]" (vale solo en esta sesión).
 *   guard.js reset        PostToolUse Edit|Write: borra los contadores de repetición.
 *   guard.js spawn-pre    PreToolUse Agent: bloquea si (activos + reservados) >= el máximo;
 *                         si no, reserva un cupo por PENDING_TTL segundos. Gates de flujo:
 *                         unit-tester en write+run sin símbolos nuevos/modificados (change-detect)
 *                         → bloquea; qa sin surface ui|api|both → bloquea; ui-designer sin mode.
 *                         dev-coder y devops: solo si el humano ya contó qué es el proyecto.
 *                         Equipo: quién puede trabajar a la vez que quién (teamGate).
 *                         Potencia: model/effort tienen que alcanzar el level del brief y no pasar
 *                         model_max/effort_max. Una autorización del humano levanta cada límite.
 *   guard.js spawn-start  SubagentStart: convierte la reserva en cupo activo (por agent_id) y le
 *                         informa al agente modelo, effort, modo y autorizaciones de esta corrida.
 *                         Antes de contar cupos libera los de agentes que ya terminaron sin SubagentStop
 *                         (límite de turnos, error, cancelación): lo sabe por el aviso de fin (endedAgents).
 *                         Huérfano: el humano escribe "liberar T-001".
 *   guard.js spawn-done   SubagentStop: registra el veredicto de code-reviewer; libera el cupo de ese agent_id y anota el transcript del
 *                         subagente en ~/.claude/tools/usage-log.jsonl (lo lee usage-report.js).
 *
 * Un Agent rechazado o que no arranca nunca dispara SubagentStart: su reserva vence
 * sola en PENDING_TTL y no deja el cupo tomado media hora.
 *
 *   loop y write-guard cuentan los turnos de cada subagente (turnGate): avisan cerca del final y reservan
 *   el último para el reporte. El tope se duplica con level hard|max.
 *
 *   guard.js write-guard  PreToolUse Edit|Write|NotebookEdit: el tech-leader (claude --agent) solo
 *                         puede escribir .gdc/plan.json. Nunca código, tests ni docs.
 *                         Subagentes: cada rol escribe solo en su zona (unit-tester → tests unitarios,
 *                         qa → e2e/API, ui-designer en modo apply → UI; dev-coder y debugger nunca tests
 *                         ni docs; devops → pipelines y contenedores) y unit-tester/qa tienen tope de casos de test nuevos por task. Con varios tasks
 *                         a la vez, cada archivo es de un solo task (fileOwner).
 *   guard.js plan-hint    SessionStart: borra las autorizaciones y, si hay .gdc/plan.json, se lo
 *                         indica a Claude (sirve tras /clear o en un chat nuevo para "continuar").
 *   guard.js ctx          PostToolUse Agent: en el hilo principal, mide el contexto acumulado y,
 *                         pasado el límite, le pide al Tech Leader cerrar la fase.
 *
 * Reglas por agente (lib/rules.js): .gdc/config.json del proyecto pisa ~/.claude/gdc.json, y ese, lo de acá. Un hook
 * propio (.gdc/hook.js) corre primero. Lo que afloja desde el proyecto vale recién con "aprobar reglas".
 *
 * Variables de entorno (opcionales):
 *   GUARD_MAX_REPEAT (3)    bloquea al llegar a la N-ésima llamada idéntica
 *   GUARD_MAX_PARALLEL      subagentes simultáneos permitidos (si el proyecto no fija parallel_max; default 3)
 *   GUARD_TTL (1800)        segundos tras los que un cupo activo se considera abandonado
 *   GUARD_PENDING_TTL (60)  segundos que dura una reserva sin SubagentStart
 *   GUARD_CTX_LIMIT (80000) tokens de contexto del hilo principal a partir de los que avisa
 *   GUARD_PHASE_AGENTS (15) subagentes en una conversación a partir de los que avisa
 *
 * Falla en abierto: ante cualquier error interno no bloquea nada (exit 0).
 * Bloqueo: exit 2 y mensaje por stderr (Claude lo recibe como motivo).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const num = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const MAX_REPEAT = num(process.env.GUARD_MAX_REPEAT, 3);
const TTL_MS = num(process.env.GUARD_TTL, 1800) * 1000;
const PENDING_MS = num(process.env.GUARD_PENDING_TTL, 60) * 1000;
const CTX_LIMIT = num(process.env.GUARD_CTX_LIMIT, 80000);
const PHASE_AGENTS = num(process.env.GUARD_PHASE_AGENTS, 15);

function sleep(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch (e) { /* sin espera */ }
}

function statePath(session, name) {
  const safe = String(session || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'default';
  const dir = path.join(os.tmpdir(), 'claude-guard', safe);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

function load(file, dflt) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return dflt;
  }
}

function save(file, data) {
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
}

// Lock por mkdir (atómico y multiplataforma). Un lock huérfano se descarta tras 2 s.
function withLock(file, fn) {
  const lock = file + '.lock';
  const deadline = Date.now() + 2000;
  let held = false;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      held = true;
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') break;
      if (Date.now() > deadline) {
        try { fs.rmdirSync(lock); } catch (e2) { /* nada */ }
        try { fs.mkdirSync(lock); held = true; } catch (e3) { /* seguimos sin lock */ }
        break;
      }
      sleep(30);
    }
  }
  try {
    return fn();
  } finally {
    if (held) {
      try { fs.rmdirSync(lock); } catch (e) { /* nada */ }
    }
  }
}

// Estado de cupos: { active: { agent_id: ts }, pending: [ts] }. Descarta vencidos.
// Formato viejo (array de timestamps) → se reinicia.
function loadSpawns(file, now) {
  const raw = load(file, null);
  const st = raw && !Array.isArray(raw) && typeof raw === 'object' ? raw : {};
  const ts = (v) => (typeof v === 'number' ? v : (v && v.ts) || 0);
  const active = {};
  for (const [k, v] of Object.entries(st.active || {})) if (now - ts(v) < TTL_MS) active[k] = v;
  const pending = (Array.isArray(st.pending) ? st.pending : []).filter((v) => now - ts(v) < PENDING_MS);
  return { active, pending, briefs: st.briefs || {} };
}

// Claude Code no dispara SubagentStop cuando un agente se corta por límite de turnos, falla o lo cancelan: lo único que
// queda es el aviso de fin en el transcript de quien lo lanzó. Libera los cupos cuyo aviso es posterior a su arranque.
// No cuentan los avisos de "sigue con trabajo propio en segundo plano" (llega otro al terminar) ni un aviso citado
// adentro de un reporte o de la salida de una herramienta. Ante la duda, el cupo queda tomado.
const TAIL = 16 * 1024 * 1024;
function endedAgents(p, active) {
  const main = String(p.transcript_path || '');
  const files = [main, p.agent_transcript_path, p.agent_id && agentTranscript(p, p.agent_id)].filter(Boolean);
  const out = new Set();
  for (const f of new Set(files)) {
    let txt = '';
    try {
      const fd = fs.openSync(f.startsWith('~') ? path.join(os.homedir(), f.slice(1)) : f, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const buf = Buffer.alloc(Math.min(size, TAIL));
        txt = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, size - buf.length));
      } finally { fs.closeSync(fd); }
    } catch (e) { continue; }
    for (const line of txt.split('\n')) {
      if (!line.includes('<task-notification>')) continue;
      let j;
      try { j = JSON.parse(line); } catch (e) { continue; } // línea cortada
      const c = j.type === 'queue-operation' && j.operation === 'enqueue' ? j.content : j.type === 'user' && j.message ? j.message.content : '';
      if (typeof c !== 'string' || !c.startsWith('<task-notification>')) continue;
      const head = c.split('<result>')[0];
      const id = (/<task-id>([^<]+)<\/task-id>/.exec(head) || [])[1];
      const v = id && Object.prototype.hasOwnProperty.call(active, id) && active[id];
      if (!v || !/<status>(completed|failed|killed|stopped)<\/status>/.test(head) || /background work of its own still running/.test(head)) continue;
      if (Date.parse(j.timestamp) > ((v && v.ts) || 0)) out.add(id);
    }
  }
  return [...out];
}
const agentTranscript = (p, id) => String(p.transcript_path || '').replace(/\.jsonl$/, '') + '/subagents/agent-' + id + '.jsonl';

// Saca cupos por agent_id y anota su consumo, como haría SubagentStop.
function freeSlots(p, ids) {
  if (!ids.length) return [];
  const file = statePath(p.session_id, 'spawns.json');
  const gone = withLock(file, () => {
    const st = loadSpawns(file, Date.now());
    const l = ids.filter((id) => st.active[id]).map((id) => [id, st.active[id]]);
    l.forEach(([id]) => { delete st.active[id]; });
    if (l.length) save(file, st);
    return l;
  });
  for (const [id, v] of gone) logUsage(Object.assign({}, p, { agent_id: id, agent_type: (v && v.type) || '', agent_transcript_path: agentTranscript(p, id) }), v);
  return gone.map(([, v]) => v);
}
function reap(p) {
  const { active } = loadSpawns(statePath(p.session_id, 'spawns.json'), Date.now());
  if (Object.keys(active).length) freeSlots(p, endedAgents(p, active));
}

// Subagentes del equipo: no pueden bajar ni instalar herramientas por su cuenta.
const CREW = new Set(['tech-leader', 'dev-coder', 'unit-tester', 'qa', 'ui-designer', 'debugger', 'code-reviewer', 'documenter', 'devops']);

// Librerías de tools/ (instaladas junto al hook). Si faltan, los controles nuevos fallan en abierto.
const LIB = path.join(__dirname, '..', 'tools', 'lib');
function lib(name) {
  try {
    return require(path.join(LIB, name));
  } catch (e) {
    return null;
  }
}
const INSTALL_RE = new RegExp(
  [
    '\\bwget\\b',
    '\\b(curl|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\\b[^;&]*\\|\\s*(sudo\\s+)?(sh|bash|zsh|iex|pwsh|powershell)\\b',
    '\\bcurl\\b[^|;&]*\\s(-o|-O|--output|--remote-name)\\b',
    '\\b(Invoke-WebRequest|iwr)\\b[^|;&]*-OutFile\\b',
    '\\b(winget|choco|scoop|brew|apt|apt-get|dnf|yum|pacman|snap)\\s+(install|add|upgrade)\\b',
    '\\b(pip3?|pipx|uv\\s+tool)\\s+install\\b',
    '\\b(npm|pnpm|yarn)\\s+(i|install|add)\\s+(-g|--global)\\b',
    '\\byarn\\s+global\\s+add\\b',
    '\\b(go|cargo)\\s+install\\b',
    '\\bdotnet\\s+tool\\s+(install|update)\\s+(-g|--global)\\b',
  ].join('|'),
  'i'
);

// Publicar, desplegar o tocar la nube: siempre el humano. Escribir el paso en un pipeline sí se puede.
const PUBLISH_RE = new RegExp(
  [
    '(docker|podman|buildah|skopeo)\\s+(image\\s+|manifest\\s+|compose\\s+)?(push|login)', 'docker\\s+(buildx\\s+)?build\\b[^;&|]*\\s--push', 'skopeo\\s+copy',
    '(npm|pnpm|yarn|bun|cargo|poetry|uv|dart\\s+pub|flutter\\s+pub|mix\\s+hex)\\s+publish', 'yarn\\s+npm\\s+publish', 'twine\\s+upload', 'gem\\s+push', '(\\./)?(mvnw?|gradlew?)\\s[^;&|]*(deploy|publish(?!ToMavenLocal)\\w*)', '(dotnet\\s+)?nuget\\s+push', '(npm|pnpm|cargo|gem)\\s+(login|adduser|signin)',
    'kubectl\\s+(apply|create|delete|replace|patch|edit|scale|rollout|set|exec|cp|drain)', 'helm\\s+(install|upgrade|uninstall|rollback|push)', '(terraform|tofu)\\s+(apply|destroy|import|state|taint)', 'pulumi\\s+(up|destroy|import)', 'cdk\\s+(deploy|destroy)',
    'gh\\s+(secret|variable|workflow\\s+(run|enable|disable)|run\\s+(rerun|cancel|delete)|environment)', 'glab\\s+(variable|ci\\s+(run|trigger|retry|cancel)|release)', 'az\\s[^;&|]*\\s(create|delete|update|set|deploy|run|start|up|login|add|import)',
    'aws\\s[^;&|]*\\s(create|delete|put|update|deploy|run|start|sync|cp|rm|terminate)[\\w-]*', 'gcloud\\s[^;&|]*\\s(create|delete|update|deploy|submit|add-iam-policy-binding)',
    '(firebase|vercel|netlify|fly|flyctl|wrangler|serverless|sls|eb|heroku)\\s+(deploy|publish|secrets?|login|up)', 'vercel\\s+--prod', 'fastlane',
  ].map((x) => '(?:^|[;&|(\\n]\\s*|\\b(?:sudo|npx|bunx|exec|env|xargs|time)\\s+(?:-\\S+\\s+)*)' + x + '\\b').join('|'),
  'i'
);

// Contexto actual del hilo principal = input del último request (sin caché + caché leída + escrita).
// Lee solo el final del transcript. Formato no documentado: ante cualquier duda devuelve 0.
function contextTokens(transcript) {
  try {
    if (!transcript) return 0;
    const f = transcript.startsWith('~') ? path.join(os.homedir(), transcript.slice(1)) : transcript;
    const size = fs.statSync(f).size;
    const len = Math.min(size, 512 * 1024);
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"usage"')) continue;
      try {
        const u = (JSON.parse(lines[i]).message || {}).usage;
        if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      } catch (e) { /* línea cortada */ }
    }
  } catch (e) { /* nada */ }
  return 0;
}

// Registro mínimo para medir tokens por agente (usage-report.js). Nunca bloquea.
function logUsage(p, rec) {
  try {
    const dir = path.join(__dirname, '..', 'tools');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'usage-log.jsonl');
    try {
      if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + '.1');
    } catch (e) { /* no existe */ }
    fs.appendFileSync(file, JSON.stringify({
      ts: new Date().toISOString(),
      session_id: p.session_id || '',
      agent_type: p.agent_type || '',
      agent_id: p.agent_id || '',
      task: (rec && !rec.guess && rec.task) || '',
      started: rec && rec.ts ? new Date(rec.ts).toISOString() : '',
      agent_transcript_path: p.agent_transcript_path || '',
      transcript_path: p.transcript_path || '',
      cwd: p.cwd || '',
    }) + '\n');
  } catch (e) { /* falla en abierto */ }
}

// ------------------------------------------------------------------ plan (.gdc/plan.json)
function openPlan(cwd) {
  const L = lib('plan');
  const root = L && L.findRoot(cwd);
  if (!root) return null;
  try {
    const plan = L.load(root);
    return plan && { L, root, plan };
  } catch (e) {
    return null;
  }
}

// ------------------------------------------------------------------ autorizaciones de la sesión
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODES = { 'unit-tester': ['write+run', 'run'], qa: ['write+run', 'run'], 'ui-designer': ['propose', 'review', 'apply'] };
const ZONES = { tests: ['unit-test', 'e2e-test'], docs: ['doc'], codigo: ['code', 'config', 'ui'], ui: ['ui'] };
const plain = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const loadGrants = (p) => load(statePath(p.session_id, 'grants.json'), []);
const granted = (p, agent, task, ok) => loadGrants(p).some((g) => g.agent === agent && (!g.task || g.task === task) && ok(g));

// "autorizo a unit-tester write+run T-003", "autorizo dev-coder fable max", "autorizo debugger tests"
function parseGrant(line) {
  // "autorizo consola", "autorizo consola docker build": lo que el Tech Leader puede correr sin preguntar
  const c = /^\s*(?:autorizo|autorizar|authorize)\s+(?:(?:al?\s+)?tech-leader\s+)?(?:la\s+)?(?:consola|console)(?:\s+(.+?))?\s*$/i.exec(line);
  if (c && /^(para|por|porfa\w*|solo|así|asi|que|en)\b/i.test(c[1] || '')) return { error: 'no entendí qué comando. Formato: autorizo consola [comando], por ejemplo: autorizo consola docker build' };
  if (c) return { agent: 'tech-leader', zones: [], cmd: (c[1] || '*').replace(/^["'`]|["'`]$/g, '') };
  const m = /^(?:autorizo|autorizar|authorize)\s+(?:al?\s+)?([a-z-]+)\s*(.*)$/.exec(plain(line).trim());
  if (!m) return null;
  const g = { agent: m[1], zones: [] };
  if (!CREW.has(g.agent)) return { error: 'agente desconocido: ' + m[1] };
  for (const w of m[2].split(/[\s,;:/]+/).filter(Boolean)) {
    const own = MODES[g.agent] || [];
    if (own.includes(w)) g.mode = w;
    else if (/^(write|escribir|modificar|editar)$/.test(w) && own.length) g.mode = g.agent === 'ui-designer' ? 'apply' : 'write+run';
    else if (MODELS.includes(w)) g.model = w;
    else if (EFFORTS.includes(w)) g.effort = w;
    else if (/^t-\d+$/.test(w)) g.task = w.toUpperCase();
    else if (ZONES[w]) g.zones.push(w);
    else if (w === 'code') g.zones.push('codigo');
  }
  if (!g.mode && !g.model && !g.effort && !g.zones.length) {
    return { error: 'no entendí qué autorizar. Formato: autorizo <agente> <' + modeList(g.agent) + 'modelo effort | tests | docs | codigo | ui> [T-00N]' };
  }
  return g;
}
const modeList = (a) => (MODES[a] ? MODES[a].join(' | ') + ' | ' : '');
const showGrant = (g) => (g.cmd ? 'el Tech Leader puede correr ' + (g.cmd === '*' ? 'cualquier comando en la consola' : g.cmd) + ' sin preguntar; git de escritura y publicar siguen bloqueados' : '') || [g.agent, g.mode, g.model, g.effort].concat(g.zones || [], g.task ? ['solo ' + g.task] : []).filter(Boolean).join(' ');

// Contexto del proyecto para los controles de git y escritura (null si faltan las libs).
function projectCtx(p) {
  const P = lib('project');
  if (!P) return null;
  const root = P.projectRoot(p.cwd);
  return { P, root, cfg: P.loadConfig(root) };
}

// Reglas por agente: las del proyecto pisan las globales (lib/rules.js). null si falta la lib.
function rulesOf(p) {
  const R = lib('rules');
  const ctx = R && projectCtx(p);
  return ctx && { R, ctx, r: R.load(ctx.root) };
}
function hasHook(cwd) {
  for (let d = path.resolve(cwd || process.cwd()); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.gdc', 'hook.js'))) return true;
    if (path.dirname(d) === d) return false;
  }
}
// Hook propio del proyecto: corre antes que los controles globales. Devuelve true si permitió la llamada.
function localHook(p, x) {
  const d = x && x.R.runHook(x.r, p);
  if (d && !d.ok) block('BLOQUEADO (proyecto): ' + d.why);
  return !!(d && d.ok);
}

// Fuera del hilo principal (subagentes) no aplica.
const isMainThread = (p) => !p.agent_id;

function block(msg) {
  process.stderr.write(msg + '\n');
  process.exit(2);
}

// ------------------------------------------------------------------ git
const TOOLS_DIR = path.join(__dirname, '..', 'tools');
const TOOLS_REF = TOOLS_DIR.replace(/\\/g, '/');
// Quitar la marca de agente, fabricar un pase o una aprobación. Buscar esos nombres (grep) sí se puede.
const PROTECTED_RE = /GDC_(AGENT|COMMIT)\s*=|(\bunset|\s-u|--unset|Remove-Item)\b[^;&|\n]*GDC_|\benv\s+(-i|-|--ignore-environment)\s[^;&|\n]*commit\.js|gdc-(approvals|commit|verify|trust)\.json|\.gdc[\\/]setup\.json|(>|\btee\b|\bsed\s+(-\S+\s+)*-i|\b(rm|mv|cp|ln|truncate|dd|install|perl|python3?|ruby|node\s+-[ep]|Set-Content|Out-File|Remove-Item|Move-Item|Copy-Item|Add-Content)\b)[^;&|\n]*(\.gdc[\\/](config\.json|hook\.js)|[\\/]gdc\.json)|claude-guard[\\/]/;

// node <carpeta de tools instalada>/plan.js|commit.js|verify.js|sec-scan.js|init.js|pipeline.js …
function ownTool(seg) {
  if (!/^node(\.exe)?$/i.test(String(seg[0]).split(/[\\/]/).pop())) return false;
  const f = String(seg[1] || '')
    .replace(/^\/([a-z])\//i, (m, d) => (process.platform === 'win32' ? d + ':/' : m)) // Git Bash: /c/Users
    .replace(/^~(?=[\\/])/, os.homedir())
    .replace(/^\$(?:\{HOME\}|HOME)(?=[\\/])/, os.homedir())
    .replace(/^\$(?:\{CLAUDE_CONFIG_DIR\}|CLAUDE_CONFIG_DIR)(?=[\\/])/, process.env.CLAUDE_CONFIG_DIR || '');
  const real = (x) => {
    try { x = fs.realpathSync(x); } catch (e) { x = path.resolve(x); }
    return process.platform === 'win32' ? x.toLowerCase() : x;
  };
  return ['plan.js', 'commit.js', 'verify.js', 'sec-scan.js', 'init.js', 'pipeline.js', 'rules.js'].some((n) => real(f) === real(path.join(TOOLS_DIR, n)));
}
function gitGuard(p) {
  const G = lib('git-policy');
  const ctx = projectCtx(p);
  if (!G || !ctx) return;
  const crewAgent = CREW.has(String(p.agent_type || ''));
  if (!crewAgent && !ctx.P.isCrewProject(ctx.root, ctx.cfg)) return; // sesión normal en otro proyecto
  const cmd = String((p.tool_input || {}).command || '');
  if (PROTECTED_RE.test(cmd)) block('BLOQUEADO: las marcas y autorizaciones del equipo (GDC_AGENT, gdc-*.json, claude-guard) y las reglas (.gdc/config.json, .gdc/hook.js, gdc.json) solo las maneja el humano. Reglas: tools/rules.js.');
  if (!isMainThread(p) && /\btools[\\/]+(commit|plan|verify|init|rules)\.js\b/.test(cmd)) block('BLOQUEADO: plan.js, verify.js, init.js, rules.js y commit.js son del orquestador; reportar y terminar.');
  const r = G.check(cmd, {});
  if (!r.ok) {
    block('BLOQUEADO (git): ' + r.reason + '. Commits: solo el orquestador, con node "' + TOOLS_REF + '/commit.js" T-00N (task en done). Push, reset, rebase, etc.: el humano.');
  }
}

// ------------------------------------------------------------------ consola del Tech Leader
// Mirar y correr lo del proyecto es libre (lib/console.js). Lo demás se le pregunta al humano, en el momento.
// Devuelve el motivo para preguntar, o ''. Corre después de los bloqueos: git de escritura, publicar, etc.
function consoleGate(p, x, allowed) {
  if (String(p.agent_type || '') !== 'tech-leader' || !isMainThread(p) || allowed) return '';
  const K = lib('console');
  if (!K || !x) return '';
  const cmd = String((p.tool_input || {}).command || '');
  const cfg = x.ctx.cfg;
  const project = [cfg].concat(Object.values(cfg.modules)).flatMap((c) => Object.entries(c).filter(([k, v]) => /_cmd$/.test(k) && v && !/^none$/i.test(v)).map(([, v]) => v))
    .flatMap((v) => x.R.pieces(K.plain(v.replace(/\S*\{files\}|\s--?[\w-]+[ =]"?[^"\s]*<[^<>]+>"?/g, ' '))).map((c) => c.trim())).filter(Boolean);
  const ctx = { cwd: path.resolve(p.cwd || process.cwd()), root: x.ctx.root, own: ownTool, project, risky: (t) => PUBLISH_RE.test(t) || !(lib('git-policy').check(t, {}).ok) };
  const mine = loadGrants(p).filter((g) => g.cmd);
  const free = (c) => (x.R.command(x.r, 'tech-leader', c) || {}).ok || mine.some((g) => g.cmd === '*' || x.R.covers(g.cmd, c));
  const parts = x.R.pieces(K.plain(cmd));
  const first = [];
  const why = parts.map((c, i) => {
    const s = K.bare(parts.tokens[i]);
    if (K.progOf(s[0]) === 'cd') { // cd afuera && npm test: ya no es este proyecto
      const to = String(s[1] || '~').replace(/^~/, os.homedir()).replace(/^\/([a-z])\//i, (m, d) => (process.platform === 'win32' ? d + ':/' : m));
      ctx.cwd = path.resolve(ctx.cwd, to);
      const rel = path.relative(ctx.root, ctx.cwd);
      ctx.outside = /[$`]/.test(to) || rel.startsWith('..') || path.isAbsolute(rel);
    }
    const w = free(c) || free(s.join(' ')) ? '' : K.reason(s, ctx);
    if (w) first.push(K.hint(s));
    return w;
  }).filter(Boolean);
  const all = mine.some((g) => g.cmd === '*');
  const around = all ? '' : K.around(cmd);
  if (around) why.push(around);
  const file = K.writesTo(cmd);
  if (file && !all) why.push('escribe en ' + file);
  // bash -c y similares: lo que importa es lo de adentro, que ya se miró.
  const real = [...new Set(why)].filter((w) => !(/^(bash|sh|zsh|dash|pwsh|powershell|cmd)$/.test(w) && parts.length > 1 && /\s(-\w*c|-Command|\/c)\s/i.test(cmd)));
  if (!real.length) return '';
  // sudo y escribir archivos se preguntan siempre: autorizar el comando no alcanza.
  return { why: real.slice(0, 3).join(' · '), first: around || file ? '' : first.find((f) => !/^(bash|sh|zsh|pwsh|cmd)( |$)/.test(f)) || first[0] };
}
function askHuman(p, ask) {
  if (!ask) return;
  // Donde no aparece la pregunta, un "ask" se aprobaría o se perdería solo.
  if (process.env.GDC_UNATTENDED) block('BLOQUEADO (consola): necesita el OK del humano (' + ask.why + ') y no hay nadie para darlo. Buscar otra forma, o plan.js human "correr: ' + String((p.tool_input || {}).command || '').slice(0, 120).replace(/"/g, "'") + '".');
  if (/^(bypassPermissions|dontAsk)$/.test(String(p.permission_mode || ''))) block('BLOQUEADO (consola): necesita el OK del humano: ' + ask.why + '. Explicarle para qué en una línea y pedirle que escriba: autorizo consola' + (ask.first ? ' ' + ask.first : ' (vale para todos los comandos de esta sesión), o que lo corra él'));
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
    permissionDecisionReason: 'El Tech Leader pide usar la consola: ' + ask.why + '.' + (ask.first ? ' Para no volver a preguntar en esta sesión, escribí en el chat: autorizo consola ' + ask.first : '') } }));
}

// ------------------------------------------------------------------ flujo (spawn-pre)
// Potencia mínima según level del brief. Sin level (o low/std) alcanza con el modelo del agente.
const LEVEL_MIN = { hard: ['opus', 'high'], max: ['fable', 'max'] };
const WORKERS = new Set(['dev-coder', 'debugger', 'unit-tester', 'qa', 'ui-designer', 'code-reviewer', 'devops']);

function powerGate(p, info, level) {
  const ti = p.tool_input || {};
  if (LEVEL_MIN[level]) info.level = level;
  info.model = String(ti.model || '').toLowerCase();
  info.effort = String(ti.effort || '').toLowerCase();
  const ctx = projectCtx(p);
  if (!ctx) return;
  const over = (v, max, list) => list.indexOf(v) > Math.max(0, list.indexOf(String(max).toLowerCase()));
  const overModel = over(info.model, ctx.cfg.model_max, MODELS);
  const overEffort = over(info.effort, ctx.cfg.effort_max, EFFORTS);
  if ((overModel || overEffort) && !granted(p, info.type, info.task, (g) =>
    (!overModel || (g.model && MODELS.indexOf(g.model) >= MODELS.indexOf(info.model))) &&
    (!overEffort || (g.effort && EFFORTS.indexOf(g.effort) >= EFFORTS.indexOf(info.effort))))) {
    block('BLOQUEADO (potencia): ' + [info.model, info.effort].filter(Boolean).join('/') + ' supera el techo ' + ctx.cfg.model_max + '/' + ctx.cfg.effort_max +
      '. Explicar por qué hace falta y pedir al humano que escriba: autorizo ' + info.type + ' ' + [info.model, info.effort].filter(Boolean).join(' ') + (info.task ? ' ' + info.task : ''));
  }
  const min = LEVEL_MIN[level];
  // Solo para quien razona: los modos run no necesitan más modelo aunque el task sea difícil.
  if (!min || !WORKERS.has(info.type) || info.mode === 'run') return;
  if (MODELS.indexOf(info.model) < MODELS.indexOf(min[0]) || EFFORTS.indexOf(info.effort) < EFFORTS.indexOf(min[1])) {
    block('BLOQUEADO (potencia): level: ' + level + ' necesita model: ' + min[0] + ' y effort: ' + min[1] + ' en la llamada a Agent (o corregir level). No cuenta como reintento.');
  }
}

// ------------------------------------------------------------------ equipo
// Los agentes comparten la carpeta. Reglas para que trabajen a la vez sin pisarse ni dar fallas falsas:
//   code (dev-coder, devops, ui-designer apply, documenter)  varios a la vez, de tasks sin archivos en común
//   test (unit-tester, qa)      varios a la vez, pero no mientras alguien escribe código; qa de a uno (puerto)
//   solo (debugger)             edita y corre tests: ni con code ni con test
//   read (code-reviewer, ui-designer propose|review)  con cualquiera
// Y nunca dos agentes sobre el mismo task, salvo que los dos lean.
const teamKind = (v) => (v.type === 'debugger' ? 'solo'
  : v.type === 'unit-tester' || v.type === 'qa' ? 'test'
    : v.type === 'code-reviewer' || (v.type === 'ui-designer' && v.mode !== 'apply') ? 'read' : 'code');
const who = (v) => v.type + (v.task ? ' ' + v.task : '');
const working = (p, except) => {
  reap(p);
  const st = loadSpawns(statePath(p.session_id, 'spawns.json'), Date.now());
  if (except) delete st.active[except];
  return Object.values(st.active).concat(st.pending).filter((v) => v && typeof v === 'object' && v.type);
};

// Cómo salir si el registro quedó huérfano: el aviso de fin llegó y no se pudo leer.
const stuck = (l) => ' Si el aviso de fin ya llegó y esto sigue igual, el registro quedó huérfano: pedir al humano que escriba: liberar ' +
  l.map((o) => o.task || o.type).join(' | liberar ') + '. Si no, vence solo a los ' + Math.round(TTL_MS / 60000) + ' minutos de arrancar.';

function teamGate(p, info, changed) {
  const wait = (why, o) => block('BLOQUEADO (equipo): ' + why + '. No es un error ni cuenta como reintento: lanzar otra cosa que esté lista, o esperar el aviso y relanzar.' + (o ? stuck([o]) : ''));
  const kind = teamKind(info);
  for (const o of working(p)) {
    const ok = teamKind(o);
    if (kind === 'read' && ok === 'read') continue;
    if (info.task && info.task === o.task) wait(who(o) + ' sigue trabajando en ese task', o);
    if (kind === 'read' && !info.task && info.type === 'code-reviewer') wait('la revisión de cierre necesita que terminen todos (' + who(o) + ')', o);
    if (kind === 'read' || ok === 'read') continue;
    if (kind === 'solo' || ok === 'solo') wait('debugger edita y corre tests, va solo; está trabajando ' + who(o), o);
    if (kind !== ok) wait((kind === 'test' ? 'los tests se escriben cuando nadie está cambiando código' : 'hay tests corriendo sobre el código actual') + '; está trabajando ' + who(o), o);
    if (info.type === 'qa' && o.type === 'qa') wait('dos qa a la vez chocan en el puerto de la app', o);
  }
  const op = /^(dev-coder|devops)$/.test(info.type) && info.task && openPlan(p.cwd);
  const t = op && op.L.find(op.plan, info.task);
  if (!t) return;
  const deps = op.L.pendingDeps(op.plan, t);
  if (deps.length) wait(t.id + ' depende de ' + deps.join(', ') + ', todavía sin commit');
  const mine = Object.assign({}, t, { files: (t.files || []).concat(changed) });
  for (const o of op.plan.tasks) {
    const why = o.id !== t.id && op.L.inFlight(o) && op.L.conflict(mine, o);
    if (why) wait(t.id + ' ' + why);
  }
}

function flowGate(p) {
  const ti = p.tool_input || {};
  const type = String(ti.subagent_type || '');
  const brief = String(ti.prompt || '');
  const info = { type };
  const P = lib('project');
  const x = rulesOf(p);
  localHook(p, x);
  const o = x ? x.R.off(x.r, type) : {};
  if (o.off) block('BLOQUEADO (flujo): ' + type + ' está apagado ' + (o.by === 'global' ? 'en tus reglas globales' : 'en este proyecto') + '. Saltear ese paso y decirlo al final. No cuenta como reintento.');
  if (!P || !CREW.has(type)) return info;
  info.mode = P.briefField(brief, 'mode').split(/\s/)[0].toLowerCase();
  info.task = (P.briefField(brief, 'task_id').match(/T-\d+/) || [''])[0];
  // Antes de programar hay que saber qué se está construyendo, y eso solo lo sabe el humano.
  if (/^(dev-coder|devops)$/.test(type) && openPlan(p.cwd)) {
    const ctx = projectCtx(p);
    const miss = ctx ? ctx.P.unknown(ctx.cfg) : [];
    if (miss.length) block('BLOQUEADO (proyecto): falta ' + miss.join(', ') + ' en el CLAUDE.md. Preguntarle al humano, todo junto, qué tipo de proyecto es, cómo se organiza y para qué es; guardarlo con init.js --set "clave=valor" y pedirle que escriba: aprobar comandos. No cuenta como reintento.');
  }
  powerGate(p, info, P.briefField(brief, 'level').split(/\s/)[0].toLowerCase());
  teamGate(p, info, P.parseChangedList(brief, 'changed').map((c) => c.file));
  const mayMode = granted(p, type, info.task, (g) => g.mode === info.mode);

  if (type === 'unit-tester') {
    if (!/^(write\+run|run)$/.test(info.mode)) block('BLOQUEADO: brief de unit-tester sin mode: write+run|run.');
    const C = lib('changes');
    const ctx = projectCtx(p);
    if (!C || !ctx || !ctx.P.git(ctx.root, ['rev-parse', '--git-dir'])) return info;
    const changed = P.parseChangedList(brief, 'changed');
    const a = C.analyze(ctx.root, { changed, files: [], cfg: ctx.cfg });
    info.budget = C.unitBudget(a, ctx.cfg);
    if (info.mode === 'write+run' && info.budget === 0 && mayMode) {
      info.budget = ctx.cfg.test_budget_max;
      info.granted = true;
    }
    if (info.mode === 'write+run' && info.budget === 0) {
      block(
        'BLOQUEADO (flujo): change-detect no ve funciones/métodos nuevos ni modificados en ' +
        (changed.length ? changed.map((c) => c.file).join(', ') : 'el diff') + ' (kind: ' + a.kind + '). ' +
        'No se escriben tests nuevos: saltear unit-tester y seguir con verify.js' + (info.task ? ' ' + info.task : '') + ', que corre los existentes. No cuenta como reintento. ' +
        'Si hay que tocar tests igual, pedir al humano que escriba: autorizo unit-tester write+run' + (info.task ? ' ' + info.task : '')
      );
    }
    try {
      if (info.task && fs.existsSync(path.join(ctx.root, '.gdc'))) {
        fs.mkdirSync(path.join(ctx.root, '.gdc', 'changes'), { recursive: true });
        fs.writeFileSync(path.join(ctx.root, '.gdc', 'changes', info.task + '.json'), JSON.stringify(Object.assign({ budget: info.budget }, a), null, 1));
      }
    } catch (e) { /* opcional */ }
  } else if (type === 'qa') {
    const surface = P.briefField(brief, 'surface').toLowerCase();
    if (!/^(ui|api|both)$/.test(surface)) {
      block('BLOQUEADO (flujo): qa solo prueba UI (Playwright) y API. El brief necesita surface: ui|api|both. Con surface: none no se invoca qa.');
    }
    if (!/^(write\+run|run)$/.test(info.mode)) block('BLOQUEADO: brief de qa sin mode: write+run|run.');
    const ctx = projectCtx(p);
    info.budget = ctx ? ctx.cfg.e2e_budget_max : 8;
  } else if (type === 'ui-designer') {
    if (!/^(propose|review|apply)$/.test(info.mode)) block('BLOQUEADO: brief de ui-designer sin mode: propose|review|apply.');
  } else if (type === 'code-reviewer') {
    if (!P.briefField(brief, 'changed')) block('BLOQUEADO: brief de code-reviewer sin changed.');
    // Se revisa código que ya compila y pasa los tests: un modelo no busca lo que encuentra un comando.
    const V = lib('verify');
    const op = info.task && openPlan(p.cwd);
    const t = op && op.L.find(op.plan, info.task);
    const ctx = t && projectCtx(p);
    if (V && ctx && /^(none|stale)$/.test(V.state(op.root, op.plan, t, ctx.cfg, op.L.taskPaths(t)))) {
      block('BLOQUEADO (flujo): ' + info.task + ' sin verificar. Primero verify.js ' + info.task + ' en OK. No cuenta como reintento.');
    }
  }
  return info;
}

// ------------------------------------------------------------------ escritura de subagentes
// Con varios agentes del mismo tipo arrancando juntos, SubagentStart no dice cuál es cuál: la primera vez
// que hace falta se lee el brief en el transcript del agente. `guess` = todavía no se sabe con certeza.
function activeRecord(p) {
  const file = statePath(p.session_id, 'spawns.json');
  const id = String(p.agent_id || '');
  const v = (load(file, {}).active || {})[id];
  if (!v || typeof v !== 'object') return null;
  if (!v.guess) return v;
  const task = briefTask(p);
  if (!task) return v;
  return withLock(file, () => {
    const st = load(file, {});
    const cur = (st.active || {})[id];
    if (!cur) return v;
    const info = (st.briefs || {})[cur.type + '|' + task] || { type: cur.type, task };
    st.active[id] = Object.assign({}, info, { ts: cur.ts, tests: cur.tests || 0 });
    save(file, st);
    return st.active[id];
  });
}

// ~/.claude/projects/<proyecto>/<sesión>/subagents/agent-<id>.jsonl; el primer mensaje es el brief.
function briefTask(p) {
  const main = String(p.transcript_path || '');
  const tries = [p.agent_transcript_path, main.replace(/\.jsonl$/, '') + '/subagents/agent-' + p.agent_id + '.jsonl', /[\\/]subagents[\\/]/.test(main) ? main : ''];
  for (const t of tries.filter(Boolean)) {
    try {
      const fd = fs.openSync(t.startsWith('~') ? path.join(os.homedir(), t.slice(1)) : t, 'r');
      const buf = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = /task_id\s*:\s*(T-\d+|CIERRE)/.exec(buf.toString('utf8', 0, n));
      if (m) return m[1] === 'CIERRE' ? '' : m[1];
    } catch (e) { /* probar el siguiente */ }
  }
  return '';
}

// Task dueño de un archivo, si no es `mine`. Dueño: el que lo tiene en files/changed o el primero que lo
// escribió, mientras siga abierto. Devuelve '' si el archivo está libre (y lo reserva para `mine`).
function fileOwner(p, rel, mine) {
  const op = mine && openPlan(p.cwd);
  if (!op) return '';
  const busy = op.plan.tasks.filter((t) => t.id !== mine && op.L.inFlight(t));
  const own = op.L.find(op.plan, mine);
  if (own && op.L.claimed(own).has(rel)) return '';
  const other = busy.find((t) => op.L.covers(t, rel));
  if (other) return other.id;
  const file = statePath(p.session_id, 'claims.json');
  return withLock(file, () => {
    const st = load(file, {});
    const key = op.plan.id + '|' + rel;
    if (st[key] && st[key] !== mine && busy.some((t) => t.id === st[key])) return st[key];
    st[key] = mine;
    save(file, st);
    return '';
  });
}

function addTests(p, n) {
  const file = statePath(p.session_id, 'spawns.json');
  return withLock(file, () => {
    const st = load(file, {});
    const v = (st.active || {})[String(p.agent_id || '')];
    if (!v || typeof v !== 'object') return n;
    v.tests = (v.tests || 0) + n;
    save(file, st);
    return v.tests;
  });
}

// Turnos por agente. Al cortar por maxTurns, Claude Code no le avisa al agente y se pierde el reporte: este tope llega
// antes, avisa y deja lugar para reportar. maxTurns no se puede elegir por llamada; por eso el del agente alcanza para
// el level más alto (el doble) y el que manda es este.
const TURNS = { 'dev-coder': 15, debugger: 15, 'unit-tester': 20, qa: 25, 'ui-designer': 20, 'code-reviewer': 15, devops: 25, documenter: 10 };
function turnGate(p) {
  const base = p.agent_id && TURNS[p.agent_type];
  const rec = base && activeRecord(p);
  if (!rec) return;
  const max = LEVEL_MIN[rec.level] ? base * 2 : base;
  const seen = new Set();
  try {
    for (const l of fs.readFileSync(agentTranscript(p, p.agent_id), 'utf8').split('\n')) {
      if (!l.includes('"assistant"')) continue;
      try {
        const j = JSON.parse(l);
        if (j.type === 'assistant' && j.message && Date.parse(j.timestamp) >= rec.ts) seen.add(j.message.id);
      } catch (e) { /* línea cortada */ }
    }
  } catch (e) { return; } // sin transcript: queda el maxTurns del agente
  const left = max - seen.size;
  if (left <= 1) block('TURNOS: se acabaron (' + max + '). No llamar más herramientas: responder ahora con el reporte en el formato de Output. ' + (p.agent_type === 'code-reviewer'
    ? 'Algo sin revisar → en lugar de VERDICT, "BLOCKED: <task_id> — out of turns, not reviewed: <archivos>". Nunca ship sobre código sin leer.'
    : 'Sin terminar → agregar "PARTIAL: <task_id> — done: <hecho, con changed> — missing: <qué falta>". Nunca DONE si falta algo.'));
  if (left <= 4) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'TURNOS: quedan ' + left + ' de ' + max + ', y el último es para el reporte. Cerrar lo empezado; no abrir nada nuevo.' } }));
}

function scopedWrite(p) {
  const type = String(p.agent_type || '');
  if (!CREW.has(type)) return;
  const ti = p.tool_input || {};
  const target = String(ti.file_path || ti.notebook_path || ti.path || '');
  if (!target) return;
  const ctx = projectCtx(p);
  if (!ctx) return;
  const abs = path.resolve(p.cwd || process.cwd(), target);
  const rel = ctx.P.toRel(ctx.root, abs);
  if (rel.startsWith('..')) return; // fuera del proyecto: lo decide el sistema de permisos
  const kind = ctx.P.classify(rel, ctx.cfg);
  const rec = activeRecord(p) || {};
  const mode = rec.mode || '';
  const deny = (msg) => block('BLOQUEADO (' + type + '): ' + msg + ' — ' + rel);
  if (rel === '.gdc' || rel.startsWith('.gdc/')) deny('.gdc/ es del orquestador y del humano');
  if (!rec.guess) {
    const owner = fileOwner(p, rel, rec.task);
    if (owner) deny('lo está usando ' + owner + '. No tocarlo: terminar lo demás y reportar "BLOCKED: file busy ' + owner + '"');
  }
  // Nada de Go nuevo: solo se edita en un proyecto que ya está en Go.
  if (/(\.go|(^|\/)go\.(mod|work))$/i.test(rel) && !(ctx.P.git(ctx.root, ['ls-files', '--', '*.go', '*go.mod']) || '').trim()) deny('este equipo no usa Go. Usar el lenguaje del proyecto; para scripts, Node, Python o sh');
  // Regla del proyecto, después global; recién después, la zona que trae el equipo.
  const x = rulesOf(p);
  const allowed = localHook(p, x);
  const d = !allowed && x && x.R.path(x.r, type, rel);
  if (d && !d.ok) deny('lo prohíbe una regla ' + (d.by === 'global' ? 'global' : 'de este proyecto') + ' (' + d.rule + ')');
  if (allowed || d) return;
  // Zona extra autorizada por el humano en esta sesión (p. ej. "autorizo debugger tests").
  if (granted(p, type, rec.task || '', (g) => (g.zones || []).some((z) => ZONES[z].includes(kind)))) return;

  if (type === 'documenter') return;
  if (type === 'code-reviewer') deny('no edita archivos');
  if (type === 'devops') {
    // Del package.json de la raíz, solo "scripts": ahí viven los atajos (npm run …).
    const R = rel === 'package.json' && lib('runner');
    if (R) {
      let before = null;
      try { before = fs.readFileSync(abs, 'utf8'); } catch (e) { /* nuevo */ }
      const edits = ti.edits || (ti.old_string !== undefined ? [ti] : null);
      const after = edits ? edits.reduce((t, e) => (e.replace_all ? t.split(e.old_string).join(e.new_string) : t.replace(e.old_string, () => e.new_string)), before || '') : String(ti.content || '');
      const bad = R.checkScripts(before, after, 'gated-dev-crew');
      if (bad) deny(bad);
      return;
    }
    if (!ctx.P.matchAny(rel, ctx.cfg.ops_globs)) deny('solo edita pipelines, contenedores y comandos locales (ops_globs). Código: HANDOFF a dev-coder');
    return;
  }
  if (type === 'dev-coder' || type === 'debugger') {
    if (kind === 'unit-test' || kind === 'e2e-test') deny('nunca toca tests (son de unit-tester y qa)');
    if (kind === 'doc') deny('nunca toca docs (son de documenter)');
    return;
  }
  if (type === 'ui-designer') {
    if (mode !== 'apply') deny('en mode ' + (mode || '?') + ' no edita: solo propone/reporta');
    const tokens = ctx.cfg.design_tokens ? ctx.P.toRel(ctx.root, path.resolve(ctx.root, ctx.cfg.design_tokens)) : '';
    if (kind !== 'ui' && rel !== tokens && !(tokens && rel.startsWith(tokens.replace(/\/?$/, '/')))) {
      deny('solo edita archivos de UI (ui_globs / design_tokens), nunca lógica, tests ni docs');
    }
    return;
  }
  if (type === 'unit-tester' || type === 'qa') {
    const want = type === 'unit-tester' ? 'unit-test' : 'e2e-test';
    if (mode === 'run') deny('mode run: no crea ni edita archivos');
    if (kind !== want) {
      deny(type === 'unit-tester'
        ? 'solo escribe tests unitarios (unit_test_globs); e2e/API son de qa'
        : 'solo escribe tests e2e/API (e2e_globs); los unitarios son de unit-tester');
    }
    const C = lib('changes');
    if (!C) return;
    const n = C.testsAddedByEdit(abs, p.tool_name, ti);
    if (!n) return;
    const budget = Number.isFinite(rec.budget) ? rec.budget : type === 'qa' ? ctx.cfg.e2e_budget_max : ctx.cfg.test_budget_max;
    const total = addTests(p, n);
    if (total > budget) {
      addTests(p, -n);
      deny('tope de tests nuevos: ' + (total - n) + ' + ' + n + ' > ' + budget +
        ' (por símbolos nuevos/modificados del diff). Priorizar y quedarse dentro del tope');
    }
  }
}

// Veredicto de code-reviewer: lo registra el hook, no el orquestador. Sin la línea VERDICT lo hace seguir, una
// sola vez. Devuelve true si no terminó.
function reviewDone(p) {
  try {
    const msg = p.last_assistant_message;
    const V = lib('verify');
    if (typeof msg !== 'string' || !V) return false;
    const v = V.parseVerdict(msg);
    if (!v) {
      if (p.stop_hook_active || /^\W*(BLOCKED|REQUEST):/m.test(msg)) return false;
      process.stdout.write(JSON.stringify({ decision: 'block', reason: 'Missing last line. Reply with your findings and end with: VERDICT: <task_id|CIERRE> — ship|fix — errors <n> — warns <n>' }));
      return true;
    }
    const op = openPlan(p.cwd);
    const ctx = projectCtx(p);
    const rec = activeRecord(p) || {};
    const t = op && (rec.task ? op.L.find(op.plan, rec.task) : V.CLOSE);
    if (!t || !ctx) return false;
    V.record(op.root, op.plan, t, { review: { hash: V.hashOf(op.root, t, ctx.cfg), verdict: v.verdict, errors: v.errors, warns: v.warns } });
  } catch (e) { /* falla en abierto */ }
  return false;
}

const modes = {
  'write-guard'(p) {
    turnGate(p);
    const ti = p.tool_input || {};
    const target = String(ti.file_path || ti.notebook_path || ti.path || '');
    if (/gdc-(approvals|commit|verify|trust)\.json$|[\\/]?\.gdc[\\/](setup|config)\.json$|[\\/]gdc\.json$|[\\/]claude-guard[\\/]/.test(target)) block('BLOQUEADO: las autorizaciones las da el humano desde el chat, y la evidencia la escribe verify.js. Reglas del proyecto: tools/rules.js.');
    if (!isMainThread(p)) return scopedWrite(p);
    localHook(p, rulesOf(p));
    if (String(p.agent_type || '') !== 'tech-leader' || !target) return;
    const cwd = path.resolve(p.cwd || process.cwd());
    const abs = path.resolve(cwd, target);
    const ctx = projectCtx(p);
    const norm = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
    const ok = [cwd, ctx && ctx.root].filter(Boolean).some((r) => norm(abs) === norm(path.join(r, '.gdc', 'plan.json')));
    if (!ok) {
      block(
        'BLOQUEADO: el tech-leader solo escribe .gdc/plan.json. ' +
        'Código, tests y docs se delegan (dev-coder, unit-tester, qa, debugger, documenter).'
      );
    }
  },

  'user-prompt'(p) {
    // Con --agent o skill llega el texto tal cual se tipeó. Lo pegado y los reportes van entre etiquetas.
    const lines = String(p.prompt || '').trim().replace(/^\/\S*pipeline\s+/, '').split(/\r?\n/).map((l) => l.trim());
    const out = [];
    const op = openPlan(p.cwd);
    const ctx = projectCtx(p);
    const managed = !!op || !!(ctx && ctx.P.isCrewProject(ctx.root, ctx.cfg)); // si no, solo autorizaciones explícitas
    const review = op ? op.plan.tasks.filter((t) => t.status === 'review') : [];
    // Solo cuentan las primeras líneas del mensaje, mientras sean órdenes.
    for (const line of lines.slice(0, 10)) {
      const s = plain(line).replace(/[.!]+$/, '');
      if (/^(?:aprobar|apruebo|approve)\s+(?:los\s+)?(?:comandos|commands)$/.test(s)) {
        const U = lib('setup');
        const r = ctx && U && U.apply(ctx.root);
        out.push(r ? 'aprobado por el humano y guardado: ' + r.done.join(', ') + (r.notes.length ? '. Decirle: ' + r.notes.join(' ') : '') + '. Falta: init.js --check' : 'no hay comandos esperando aprobación (init.js)');
        continue;
      }
      if (/^(?:aprobar|apruebo|approve)\s+(?:las\s+)?(?:reglas|rules)$/.test(s)) {
        const R = ctx && lib('rules');
        const l = R && R.trust(ctx.root);
        out.push(l ? 'reglas de este proyecto aprobadas por el humano en esta máquina: ' + l.join(' · ') : 'no hay reglas esperando aprobación (rules.js)');
        continue;
      }
      const ap = /^(?:aprobar|apruebo|aprobado|approve)(?:\s+(?:el\s+)?commit)?(?:\s+(?:de\s+)?(todo|all|t-\d+(?:[\s,y]+t-\d+)*))?$/.exec(s);
      const short = lines.length === 1 && review.length === 1 && /^(si|ok|dale|acepto|yes)$/.test(s);
      if (ap && !managed) break;
      if (ap || short) {
        const ids = ap && ap[1] ? (ap[1].match(/t-\d+/g) || []).map((x) => x.toUpperCase()) : [];
        const hit = review.filter((t) => !ids.length || ids.includes(t.id));
        const C = lib('commit');
        if (!hit.length || !C) {
          out.push('sin commits en review que coincidan');
          continue;
        }
        for (const t of hit) C.approve(op.root, op.plan, t);
        out.push('commit aprobado por el humano: ' + hit.map((t) => t.id).join(', ') + ' → correr commit.js para cada uno');
        continue;
      }
      if (/^(revocar|revoco|revoke)$/.test(s)) {
        save(statePath(p.session_id, 'grants.json'), []);
        out.push('autorizaciones de la sesión revocadas');
        continue;
      }
      const lib1 = /^(?:liberar|libero|release)\s+(t-\d+|[a-z]+(?:-[a-z]+)?)$/.exec(s);
      if (lib1 && (managed || CREW.has(lib1[1]))) {
        const { active } = loadSpawns(statePath(p.session_id, 'spawns.json'), Date.now());
        const l = freeSlots(p, Object.keys(active).filter((id) => active[id].task === lib1[1].toUpperCase() || active[id].type === lib1[1]));
        out.push(l.length ? 'cupo liberado por el humano: ' + l.map(who).join(', ') + ' → se puede relanzar; revisar antes git diff por cambios parciales' : 'no hay ningún agente registrado como activo con ' + lib1[1]);
        continue;
      }
      const g = parseGrant(line);
      if (!g || (g.error && !managed)) break;
      if (g.error) {
        out.push(g.error);
        continue;
      }
      const file = statePath(p.session_id, 'grants.json');
      withLock(file, () => save(file, load(file, []).concat(g)));
      out.push('autorizado por el humano, solo en esta sesión: ' + showGrant(g));
    }
    if (out.length) process.stdout.write('GDC: ' + out.join('\nGDC: ') + '\n');
  },

  'plan-hint'(p) {
    // Las autorizaciones duran una ejecución: sesión nueva, /clear o --resume empiezan sin ninguna.
    if (p.source !== 'compact') {
      try { fs.unlinkSync(statePath(p.session_id, 'grants.json')); } catch (e) { /* no había */ }
    }
    const x = rulesOf(p);
    if (x) {
      const t = x.R.text(x.r, 'tech-leader');
      if (t && (p.agent_type === 'tech-leader' || x.ctx.P.isCrewProject(x.ctx.root, x.ctx.cfg))) process.stdout.write('Para el Tech Leader — ' + t + '\n');
      const w = x.R.pending(x.r);
      if (w) process.stdout.write('REGLAS del proyecto sin aprobar, todavía no valen: ' + w + '. Decírselo al humano una vez; si las quiere, que escriba: aprobar reglas\n');
    }
    const op = openPlan(p.cwd);
    if (!op) return;
    process.stdout.write('PLAN GDC en curso: ' + op.L.summary(op.plan) +
      '. Si el usuario dice "continuar", "estado", "aprobar T-00N" o "retomar T-00N", seguir el protocolo del Tech Leader (plan.js next).\n');
  },

  ctx(p) {
    // En primer plano no hay aviso de fin: la respuesta de la herramienta ya es el final.
    const r = p.tool_response;
    if (r && r.agentId && r.status === 'completed') freeSlots(p, [String(r.agentId)]);
    if (!isMainThread(p)) return;
    if (!openPlan(p.cwd)) return;
    const file = statePath(p.session_id, 'ctx.json');
    const n = withLock(file, () => {
      const st = load(file, { agents: 0 });
      st.agents = (st.agents || 0) + 1;
      save(file, st);
      return st.agents;
    });
    const tokens = contextTokens(p.transcript_path);
    if (tokens < CTX_LIMIT && n < PHASE_AGENTS) return;
    const why = tokens >= CTX_LIMIT
      ? '~' + Math.round(tokens / 1000) + 'k tokens de contexto (límite ' + Math.round(CTX_LIMIT / 1000) + 'k)'
      : n + ' subagentes en esta conversación (límite ' + PHASE_AGENTS + ')';
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: 'CONTEXTO: ' + why + '. Terminá el task en curso, dejá lo que haga falta con plan.js note y cerrá la fase.',
      },
    }));
  },

  loop(p) {
    turnGate(p);
    if (p.tool_name === 'Bash') gitGuard(p); // git de escritura y autorizaciones: ninguna regla los habilita
    // Leer y buscar no tienen reglas propias: solo se mira si hay un hook del proyecto (esto corre en cada llamada).
    const x = p.tool_name === 'Bash' || hasHook(p.cwd) ? rulesOf(p) : null;
    const allowed = localHook(p, x);
    if (p.tool_name === 'Bash' && isMainThread(p) && /\btools[\\/]+verify\.js\b/.test(String((p.tool_input || {}).command || ''))) {
      const w = working(p).filter((v) => teamKind(v) !== 'read');
      if (w.length) block('BLOQUEADO (equipo): verify.js necesita el código quieto y está trabajando ' + w.map(who).join(', ') + '. Esperar el aviso y verificar la tanda junta.');
    }
    // --run prueba lo que hay en la carpeta: con otro escribiendo código, daría fallas que no son de nadie.
    if (p.tool_name === 'Bash' && /\btools[\\/]+pipeline\.js\b.*\s--run\b|\bci[\\/](compose|services)\.yaml\b.*\s(run|up)\b|(\bci[\\/]run\.cjs\s+|\brun\s+(local:)?)docker:(compile|test|debug|up)\b/.test(String((p.tool_input || {}).command || ''))) {
      const w = working(p, p.agent_id).filter((v) => teamKind(v) !== 'read');
      if (w.length) block('BLOQUEADO (equipo): probar el pipeline necesita el código quieto y está trabajando ' + w.map(who).join(', ') + '. ' + (isMainThread(p) ? 'Esperar el aviso.' : 'Terminar el resto y reportar "RUN: not run — team busy"; lo corre el orquestador.'));
    }
    if (p.tool_name === 'Bash' && CREW.has(String(p.agent_type || ''))) {
      const cmd = String((p.tool_input || {}).command || '');
      const type = String(p.agent_type);
      const parts = x ? x.R.pieces(cmd) : [];
      const rule = (c) => (x ? x.R.command(x.r, type, c) : null);
      const no = allowed ? null : parts.map(rule).find((d) => d && !d.ok);
      if (no) block('BLOQUEADO: lo prohíbe una regla ' + (no.by === 'global' ? 'global' : 'de este proyecto') + ' para ' + type + ' (' + no.rule + ').');
      // Un permiso vale solo si cubre cada parte que dispara el bloqueo.
      const free = (re) => {
        if (allowed) return true;
        const hit = parts.filter((c) => re.test(c));
        return hit.length > 0 && hit.every((c) => (rule(c) || {}).ok);
      };
      if (PUBLISH_RE.test(cmd) && !free(PUBLISH_RE)) block('BLOQUEADO: publicar, desplegar, iniciar sesión en un registro o cambiar algo en la nube lo hace el humano. Dejar el paso escrito en el pipeline y listarlo en HUMAN.');
      if (INSTALL_RE.test(cmd) && !free(INSTALL_RE)) {
        block(
          'BLOQUEADO: los agentes no descargan ni instalan herramientas por su cuenta. ' +
          'Usar: node "' + path.join(__dirname, '..', 'tools', 'ensure-tools.js').replace(/\\/g, '/') + '" <herramienta> (opengrep, osv-scanner, gitleaks, actionlint). ' +
          'Si no está ahí → reportar BLOCKED: falta <herramienta>.'
        );
      }
    }
    const ask = p.tool_name === 'Bash' ? consoleGate(p, x, allowed) : '';
    // plan.js y commit.js cambian estado: repetir "next" es normal y reinicia el conteo.
    if (p.tool_name === 'Bash' && /\btools[\\/]+(commit|plan)\.js\b/.test(String((p.tool_input || {}).command || ''))) {
      modes.reset(p);
      return askHuman(p, ask);
    }
    const agent = String(p.agent_id || 'main');
    const raw = String(p.tool_name || '') + JSON.stringify(p.tool_input || {});
    const key = agent + ':' + crypto.createHash('sha1').update(raw).digest('hex');
    const file = statePath(p.session_id, 'repeats.json');
    const n = withLock(file, () => {
      const counts = load(file, {});
      counts[key] = (counts[key] || 0) + 1;
      save(file, counts);
      return counts[key];
    });
    if (n >= MAX_REPEAT) {
      block(
        'BLOQUEADO: misma llamada repetida ' + n + ' veces sin cambios en archivos. ' +
        'Cambiar de enfoque o reportar BLOQUEADO. No reintentar igual.'
      );
    }
    askHuman(p, ask);
  },

  reset(p) {
    const file = statePath(p.session_id, 'repeats.json');
    withLock(file, () => save(file, {}));
  },

  'spawn-pre'(p) {
    reap(p);
    const info = flowGate(p); // bloquea si el brief viola el flujo
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    const ctx = projectCtx(p);
    const max = ctx ? ctx.P.parallelMax(ctx.cfg) : num(process.env.GUARD_MAX_PARALLEL, 3);
    const busy = withLock(file, () => {
      const st = loadSpawns(file, now);
      const n = Object.keys(st.active).length + st.pending.length;
      if (n < max) {
        st.pending.push(Object.assign({ ts: now }, info));
        if (info.task) st.briefs[info.type + '|' + info.task] = info;
      }
      save(file, st);
      return n < max ? -1 : n;
    });
    if (busy >= 0) {
      block(
        'BLOQUEADO: ya hay ' + busy + ' subagentes activos (máximo ' + max + '). ' +
        'Esperar el aviso de que terminó uno y relanzar.' + stuck(working(p))
      );
    }
  },

  'spawn-start'(p) {
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    const rec = withLock(file, () => {
      const st = loadSpawns(file, now);
      const type = String(p.agent_type || '');
      const same = st.pending.filter((v) => v && typeof v === 'object' && v.type === type);
      let i = st.pending.indexOf(same[0]);
      if (i < 0) i = 0;
      const info = st.pending.splice(i, 1)[0];
      const rec = info && typeof info === 'object' && info.type === type ? info : { type };
      // Varios del mismo tipo esperando: cuál es este se sabe recién al leer su brief (activeRecord).
      if (same.length > 1 || (rec.twin && same.length)) {
        rec.guess = true;
        const mixed = ['model', 'effort'].filter((k) => rec['_' + k] || same.some((v) => v[k] !== rec[k]));
        same.forEach((v) => {
          v.twin = true;
          mixed.forEach((k) => { v['_' + k] = true; }); // no se sabe qué potencia le tocó: no decir nada
        });
      }
      st.active[String(p.agent_id || 'anon-' + now)] = Object.assign({}, rec, { ts: now, tests: 0 });
      save(file, st);
      return rec;
    });
    if (!CREW.has(rec.type)) return;
    const x = rulesOf(p);
    const own = x ? x.R.text(x.r, rec.type) : '';
    const mine = loadGrants(p).filter((g) => g.agent === rec.type && (rec.guess || !g.task || g.task === rec.task)).map(showGrant);
    const info = [];
    if (!rec._model && !rec._effort && (rec.model || rec.effort)) info.push('potencia de esta corrida: ' + [rec.model, rec.effort].filter(Boolean).join('/'));
    if (rec.granted && !rec.guess) info.push('mode ' + rec.mode + ' autorizado por el humano sin cambios de código: se pueden modificar tests existentes; tope ' + rec.budget + ' tests nuevos');
    if (mine.length) info.push('autorizado por el humano: ' + mine.join('; '));
    if (info.length || own) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: [info.length ? 'RUNTIME: ' + info.join(' — ') : '', own].filter(Boolean).join('\n') } }));
    }
  },

  'spawn-done'(p) {
    if (String(p.agent_type || '') === 'code-reviewer' && reviewDone(p)) return; // sigue trabajando
    logUsage(p, activeRecord(p));
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    withLock(file, () => {
      const st = loadSpawns(file, now);
      const id = String(p.agent_id || '');
      if (id && st.active[id]) delete st.active[id];
      else {
        // Sin cupo propio (ya liberado, o un agente que no es del equipo): nunca soltar el de otro que sigue activo.
        // Solo el que arrancó sin agent_id, o el único de su tipo si el que falta es el id de este aviso.
        const same = Object.keys(st.active).filter((k) => (st.active[k] || {}).type === String(p.agent_type || ''));
        const anon = same.filter((k) => k.startsWith('anon-'));
        const mine = anon.length ? anon[0] : !id && same.length === 1 ? same[0] : '';
        if (mine) delete st.active[mine];
      }
      save(file, st);
    });
  },
};

function main() {
  const mode = process.argv[2];
  if (!Object.prototype.hasOwnProperty.call(modes, mode)) return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch (e) {
    return; // falla en abierto
  }
  try {
    modes[mode](payload || {});
  } catch (e) {
    // falla en abierto
  }
}

main();
