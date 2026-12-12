#!/usr/bin/env node
/*
 * Guardas globales para Claude Code: anti-loop y tope de subagentes en paralelo.
 *
 *   guard.js loop         PreToolUse Bash|Grep|Glob|Read: bloquea la misma llamada repetida
 *                         sin que haya cambiado ningún archivo entre medio. En los subagentes
 *                         del equipo, además bloquea descargas e instalaciones globales de
 *                         herramientas: tienen que pasar por ~/.claude/tools/ensure-tools.js.
 *                         Git: en subagentes del equipo y en proyectos con .gdc/ o commit_policy,
 *                         aplica tools/lib/git-policy.js (solo el humano commitea y pushea).
 *   guard.js reset        PostToolUse Edit|Write: borra los contadores de repetición.
 *   guard.js spawn-pre    PreToolUse Agent: bloquea si (activos + reservados) >= MAX_PARALLEL;
 *                         si no, reserva un cupo por PENDING_TTL segundos. Gates de flujo:
 *                         unit-tester en write+run sin símbolos nuevos/modificados (change-detect)
 *                         → bloquea; qa sin surface ui|api|both → bloquea; ui-designer sin mode.
 *   guard.js spawn-start  SubagentStart: convierte la reserva en cupo activo (por agent_id).
 *   guard.js spawn-done   SubagentStop: libera el cupo de ese agent_id y anota el transcript del
 *                         subagente en ~/.claude/tools/usage-log.jsonl (lo lee usage-report.js).
 *
 * Un Agent rechazado o que no arranca nunca dispara SubagentStart: su reserva vence
 * sola en PENDING_TTL y no deja el cupo tomado 15 minutos.
 *
 *   guard.js write-guard  PreToolUse Edit|Write|NotebookEdit: el tech-leader (claude --agent) solo
 *                         puede escribir dentro de .gdc/ (su plan). Nunca código, tests ni docs.
 *                         Subagentes: cada rol escribe solo en su zona (unit-tester → tests unitarios,
 *                         qa → e2e/API, ui-designer en modo apply → UI; dev-coder y debugger nunca tests
 *                         ni docs) y unit-tester/qa tienen tope de casos de test nuevos por task.
 *   guard.js plan-hint    SessionStart: si el proyecto tiene .gdc/plan.md sin completar, se lo
 *                         indica a Claude (sirve tras /clear o en un chat nuevo para "continuar").
 *   guard.js ctx          PostToolUse Agent: en el hilo principal, mide el contexto acumulado y,
 *                         pasado el límite, le pide al Tech Leader cerrar la fase.
 *
 * Variables de entorno (opcionales):
 *   GUARD_MAX_REPEAT (3)    bloquea al llegar a la N-ésima llamada idéntica
 *   GUARD_MAX_PARALLEL (2)  subagentes simultáneos permitidos
 *   GUARD_TTL (900)         segundos tras los que un cupo activo se considera abandonado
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
const MAX_PARALLEL = num(process.env.GUARD_MAX_PARALLEL, 2);
const TTL_MS = num(process.env.GUARD_TTL, 900) * 1000;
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
  return { active, pending };
}

// Subagentes del equipo: no pueden bajar ni instalar herramientas por su cuenta.
const CREW = new Set(['tech-leader', 'dev-coder', 'unit-tester', 'qa', 'ui-designer', 'debugger', 'sec-review', 'documenter']);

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
function logUsage(p) {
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
      agent_transcript_path: p.agent_transcript_path || '',
      transcript_path: p.transcript_path || '',
      cwd: p.cwd || '',
    }) + '\n');
  } catch (e) { /* falla en abierto */ }
}

// ------------------------------------------------------------------ plan (.gdc/plan.md)
function findPlan(start) {
  let d = path.resolve(start || process.env.CLAUDE_PROJECT_DIR || process.cwd());
  for (let i = 0; i < 40; i++) {
    const f = path.join(d, '.gdc', 'plan.md');
    if (fs.existsSync(f)) return f;
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

function readPlan(file) {
  const txt = fs.readFileSync(file, 'utf8');
  const field = (k) => {
    const m = new RegExp('^' + k + ':\\s*([^#\\n]*)', 'm').exec(txt);
    return m ? m[1].trim() : '';
  };
  const title = (/^#\s*Plan\s+(.+)$/m.exec(txt) || [])[1] || '';
  const counts = {};
  const open = [];
  for (const line of txt.split(/\r?\n/)) {
    const c = line.split('|').map((x) => x.trim());
    if (c.length > 4 && /^T-\d+/.test(c[1])) {
      counts[c[3]] = (counts[c[3]] || 0) + 1;
      if (c[3] !== 'done' && c[3] !== 'skipped') open.push(c[1] + ':' + c[3]);
    }
  }
  return { title: title.trim(), estado: field('estado'), fase: field('fase'), counts, open };
}

// Task T-00N en estado done (columna 3 de la tabla de tasks).
function planTaskDone(file, id) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const c = line.split('|').map((x) => x.trim());
      if (c.length > 4 && c[1] === id) return c[3] === 'done';
    }
  } catch (e) { /* sin plan */ }
  return false;
}

function planMentions(file, rel) {
  try {
    const txt = fs.readFileSync(file, 'utf8').replace(/\\/g, '/');
    const r = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
    return r.length > 1 && txt.includes(r);
  } catch (e) {
    return false;
  }
}

// Contexto del proyecto para los controles de git y escritura (null si faltan las libs).
function projectCtx(p) {
  const P = lib('project');
  if (!P) return null;
  const root = P.projectRoot(p.cwd);
  return { P, root, cfg: P.loadConfig(root) };
}

// Fuera del hilo principal (subagentes) no aplica.
const isMainThread = (p) => !p.agent_id;

function block(msg) {
  process.stderr.write(msg + '\n');
  process.exit(2);
}

// ------------------------------------------------------------------ git
function gitGuard(p) {
  const G = lib('git-policy');
  const ctx = projectCtx(p);
  if (!G || !ctx) return;
  const crewAgent = CREW.has(String(p.agent_type || ''));
  if (!crewAgent && !ctx.P.isCrewProject(ctx.root, ctx.cfg)) return; // sesión normal en otro proyecto
  const cmd = String((p.tool_input || {}).command || '');
  if (String(p.agent_type || '') === 'tech-leader' && isMainThread(p)) {
    const { segments, subs } = G.tokenize(cmd);
    const prog = (seg) => {
      let i = 0;
      while (i < seg.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i])) i++;
      return String(seg[i] || '').replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '').toLowerCase();
    };
    const okProg = ['git', 'cd', 'head', 'tail', 'grep', 'wc', 'cat'];
    if (subs.length || segments.some((s) => !okProg.includes(prog(s)))) {
      block('BLOQUEADO: el tech-leader solo usa Bash para git (status, diff, log y, con commit_policy: agent-as-dev, add/commit). Builds, tests y demás se delegan.');
    }
  }
  const plan = findPlan(p.cwd);
  const r = G.check(cmd, {
    policy: ctx.cfg.commit_policy,
    isOrchestrator: isMainThread(p),
    taskDone: (id) => !!plan && planTaskDone(plan, id),
    planFiles: (rel) => !!plan && planMentions(plan, rel),
  });
  if (!r.ok) {
    block(
      'BLOQUEADO (git): ' + r.reason + '. ' +
      (ctx.cfg.commit_policy === 'agent-as-dev'
        ? 'Permitido solo al orquestador: git add <rutas del task> y git commit --no-gpg-sign -m "<tipo>: … [T-00N]" con el task en done. Push, reset, rebase, etc. los hace el humano.'
        : 'Dejar el mensaje de commit sugerido en .gdc/plan.md ("Para el humano").')
    );
  }
}

// ------------------------------------------------------------------ flujo (spawn-pre)
function flowGate(p) {
  const ti = p.tool_input || {};
  const type = String(ti.subagent_type || '');
  const brief = String(ti.prompt || '');
  const info = { type };
  const P = lib('project');
  if (!P || !CREW.has(type)) return info;
  info.mode = P.briefField(brief, 'mode').split(/\s/)[0].toLowerCase();
  info.task = (P.briefField(brief, 'task_id').match(/T-\d+/) || [''])[0];

  if (type === 'unit-tester') {
    if (!/^(write\+run|run)$/.test(info.mode)) block('BLOQUEADO: brief de unit-tester sin mode: write+run|run.');
    const C = lib('changes');
    const ctx = projectCtx(p);
    if (!C || !ctx || !ctx.P.git(ctx.root, ['rev-parse', '--git-dir'])) return info;
    const changed = P.parseChangedList(brief, 'changed');
    const a = C.analyze(ctx.root, { changed, files: [], cfg: ctx.cfg });
    info.budget = C.unitBudget(a, ctx.cfg);
    if (info.mode === 'write+run' && info.budget === 0) {
      block(
        'BLOQUEADO (flujo): change-detect no ve funciones/métodos nuevos ni modificados en ' +
        (changed.length ? changed.map((c) => c.file).join(', ') : 'el diff') + ' (kind: ' + a.kind + '). ' +
        'No se escriben tests nuevos: relanzar unit-tester con mode: run' + (a.kind === 'code' ? '' : ' o saltearlo (sin código)') + '. Este relanzamiento no cuenta como reintento.'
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
  }
  return info;
}

// ------------------------------------------------------------------ escritura de subagentes
function activeRecord(p) {
  const file = statePath(p.session_id, 'spawns.json');
  const st = load(file, {});
  const v = (st.active || {})[String(p.agent_id || '')];
  return v && typeof v === 'object' ? v : null;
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

function scopedWrite(p) {
  const type = String(p.agent_type || '');
  if (!CREW.has(type) || type === 'documenter') return;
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

  if (type === 'sec-review') deny('no edita archivos');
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

const modes = {
  'write-guard'(p) {
    if (!isMainThread(p)) return scopedWrite(p);
    if (String(p.agent_type || '') !== 'tech-leader') return;
    const ti = p.tool_input || {};
    const target = String(ti.file_path || ti.notebook_path || ti.path || '');
    if (!target) return;
    const cwd = path.resolve(p.cwd || process.cwd());
    const abs = path.resolve(cwd, target);
    const plan = findPlan(cwd);
    const roots = [path.join(cwd, '.gdc')].concat(plan ? [path.dirname(plan)] : []);
    const norm = (x) => (process.platform === 'win32' ? x.toLowerCase() : x);
    const inside = roots.some((r) => norm(abs).startsWith(norm(r) + path.sep));
    if (!inside || !/\.md$/i.test(abs)) {
      block(
        'BLOQUEADO: el tech-leader solo escribe .gdc/plan.md y .gdc/archive/. ' +
        'Código, tests y docs se delegan (dev-coder, qa, debugger, documenter).'
      );
    }
  },

  'plan-hint'(p) {
    const f = findPlan(p.cwd);
    if (!f) return;
    const pl = readPlan(f);
    if (!pl.estado || /completo/i.test(pl.estado)) return;
    const c = pl.counts;
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    process.stdout.write(
      'PLAN GDC en curso (.gdc/plan.md): ' + (pl.title || 'sin título') + ' — estado ' + pl.estado +
      (pl.fase ? ', fase ' + pl.fase : '') + ', ' + (c.done || 0) + '/' + total + ' tasks hechas' +
      (pl.open.length ? '; abiertas: ' + pl.open.slice(0, 8).join(', ') + (pl.open.length > 8 ? '…' : '') : '') +
      '. Si el usuario dice "continuar", "estado" o "retomar T-00N", seguir el protocolo del Tech Leader con ese archivo.\n'
    );
  },

  ctx(p) {
    if (!isMainThread(p)) return;
    const plan = findPlan(p.cwd);
    if (!plan) return;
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
        additionalContext: 'CONTEXTO: ' + why + '. Terminá el task en curso, actualizá .gdc/plan.md (estados + Traspaso) y cerrá la fase.',
      },
    }));
  },

  loop(p) {
    if (p.tool_name === 'Bash') gitGuard(p);
    if (p.tool_name === 'Bash' && CREW.has(String(p.agent_type || ''))) {
      const cmd = String((p.tool_input || {}).command || '');
      if (INSTALL_RE.test(cmd)) {
        block(
          'BLOQUEADO: los agentes no descargan ni instalan herramientas por su cuenta. ' +
          'Usar: node "' + path.join(__dirname, '..', 'tools', 'ensure-tools.js').replace(/\\/g, '/') + '" <herramienta> (opengrep, osv-scanner, gitleaks). ' +
          'Si no está ahí → reportar BLOCKED: falta <herramienta>.'
        );
      }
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
  },

  reset(p) {
    const file = statePath(p.session_id, 'repeats.json');
    withLock(file, () => save(file, {}));
  },

  'spawn-pre'(p) {
    const info = flowGate(p); // bloquea si el brief viola el flujo
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    const busy = withLock(file, () => {
      const st = loadSpawns(file, now);
      const n = Object.keys(st.active).length + st.pending.length;
      if (n < MAX_PARALLEL) st.pending.push(Object.assign({ ts: now }, info));
      save(file, st);
      return n < MAX_PARALLEL ? -1 : n;
    });
    if (busy >= 0) {
      block(
        'BLOQUEADO: ya hay ' + busy + ' subagentes activos (máximo ' + MAX_PARALLEL + '). ' +
        'Esperar a que termine uno y relanzar.'
      );
    }
  },

  'spawn-start'(p) {
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    withLock(file, () => {
      const st = loadSpawns(file, now);
      const type = String(p.agent_type || '');
      let i = st.pending.findIndex((v) => v && typeof v === 'object' && v.type === type);
      if (i < 0) i = 0;
      const info = st.pending.splice(i, 1)[0];
      const rec = info && typeof info === 'object' && info.type === type ? info : { type };
      st.active[String(p.agent_id || 'anon-' + now)] = Object.assign({}, rec, { ts: now, tests: 0 });
      save(file, st);
    });
  },

  'spawn-done'(p) {
    logUsage(p);
    const file = statePath(p.session_id, 'spawns.json');
    const now = Date.now();
    withLock(file, () => {
      const st = loadSpawns(file, now);
      const id = String(p.agent_id || '');
      if (id && st.active[id]) delete st.active[id];
      else {
        // sin agent_id reconocible: liberar el más viejo
        const t = (v) => (typeof v === 'number' ? v : (v && v.ts) || 0);
      const oldest = Object.keys(st.active).sort((a, b) => t(st.active[a]) - t(st.active[b]))[0];
        if (oldest) delete st.active[oldest];
      }
      save(file, st);
    });
  },
};

function main() {
  // Sesiones del harness (harness/): tienen sus propios controles (permisos por task + git).
  if (process.env.GDC_HARNESS === '1') return;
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
