#!/usr/bin/env node
/*
 * usage-report.js — cuántos tokens gastó cada agente del equipo.
 *
 * Lee ~/.claude/tools/usage-log.jsonl (lo escribe guard.js al terminar cada subagente) y los
 * transcripts de Claude Code (subagentes + sesión principal), y suma el uso por agente y modelo.
 *
 *   node usage-report.js                 todas las sesiones registradas
 *   node usage-report.js --last 3        las últimas 3 sesiones
 *   node usage-report.js --since 2026-11-20
 *   node usage-report.js --session <id>
 *   node usage-report.js --json
 *
 * Costo: estimación con precios de API por millón de tokens (tabla PRICES, editable). En planes
 * de suscripción no es lo que pagás, pero sirve como peso relativo entre agentes y modelos.
 * Medí 2–3 tareas reales antes y después de cada cambio, y anotá también ciclos de debugger
 * y escalados: ahorrar tokens no sirve si baja la calidad.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const optVal = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const CFG = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const LOG = optVal('--log') || path.join(CFG, 'tools', 'usage-log.jsonl');

// USD por millón de tokens [input, output, lectura de caché]. Sin el tercero: 0.1× del input.
// Escritura de caché: 1.25× (5 min) o 2× (1 h) del input.
// Fuente: platform.claude.com/docs/en/about-claude/pricing (2026-12-23).
const PRICES = [
  [/opus-5[-.][56]/, 4, 20, 0.2],
  [/sonnet-5[-.][56]/, 2, 10, 0.1],
  [/haiku-5[-.]5/, 0.1, 0.5, 0.01, { over: 100000, times: 5 }], // pedidos de más de 100k tokens de entrada: 5×
  [/fable-5[-.]2/, 8, 40, 0.2],
  [/fable|mythos/, 8, 40],
  [/opus/, 5, 25],
  [/sonnet/, 3, 15],
  [/haiku/, 1, 5],
];

const expand = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
      try {
        return JSON.parse(l);
      } catch (e) {
        return null;
      }
    }).filter(Boolean);
  } catch (e) {
    return null;
  }
}

const zero = () => ({ calls: 0, input: 0, write5m: 0, write1h: 0, read: 0, output: 0, usd: 0 });

// Suma usage de un transcript. Un mensaje puede aparecer en varias líneas (un bloque de
// contenido por línea) con el mismo usage: se cuenta una vez por message.id.
function sumTranscript(file) {
  const rows = readJsonl(file);
  if (!rows) return null;
  const seen = new Set();
  const byModel = {};
  for (const r of rows) {
    const m = r.message || {};
    const u = m.usage;
    if (!u || r.type === 'user') continue;
    const id = m.id || r.requestId || r.uuid;
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const model = m.model || 'desconocido';
    if (model === '<synthetic>') continue;
    const t = { calls: 1, input: u.input_tokens || 0, write5m: 0, write1h: 0, read: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 };
    const cc = u.cache_creation || {};
    if (cc.ephemeral_5m_input_tokens !== undefined || cc.ephemeral_1h_input_tokens !== undefined) {
      t.write5m += cc.ephemeral_5m_input_tokens || 0;
      t.write1h += cc.ephemeral_1h_input_tokens || 0;
    } else {
      t.write5m += u.cache_creation_input_tokens || 0;
    }
    t.usd = cost(model, t); // por pedido: el precio puede depender de su tamaño
    const sum = (byModel[model] = byModel[model] || zero());
    for (const k of Object.keys(sum)) sum[k] = t[k] === null || sum[k] === null ? null : sum[k] + t[k];
  }
  return byModel;
}

function cost(model, t) {
  const p = PRICES.find(([re]) => re.test(model));
  if (!p) return null;
  const [, i, o, read = i * 0.1, tier] = p;
  const times = tier && t.input + t.write5m + t.write1h + t.read > tier.over ? tier.times : 1;
  return (times * (t.input * i + t.write5m * i * 1.25 + t.write1h * i * 2 + t.read * read + t.output * o)) / 1e6;
}

function main() {
  const log = readJsonl(LOG);
  if (!log || !log.length) {
    console.log('Sin datos todavía: ' + LOG + '\nSe llena solo cuando corren subagentes con guard.js instalado.');
    return 0;
  }
  let entries = log;
  if (optVal('--session')) entries = entries.filter((e) => e.session_id === optVal('--session'));
  if (optVal('--since')) {
    const t = Date.parse(optVal('--since'));
    entries = entries.filter((e) => Date.parse(e.ts) >= t);
  }
  if (optVal('--last')) {
    const order = [];
    for (const e of entries) if (!order.includes(e.session_id)) order.push(e.session_id);
    const keep = new Set(order.slice(-parseInt(optVal('--last'), 10)));
    entries = entries.filter((e) => keep.has(e.session_id));
  }

  const agg = {}; // agente → modelo → totales
  const add = (agent, byModel) => {
    for (const [model, t] of Object.entries(byModel || {})) {
      const a = ((agg[agent] = agg[agent] || {})[model] = agg[agent][model] || zero());
      for (const k of Object.keys(a)) a[k] = t[k] === null || a[k] === null ? null : a[k] + t[k];
    }
  };
  const runs = {};
  const missing = [];
  const doneAgents = new Set();
  const mains = new Map();
  for (const e of entries) {
    const key = e.session_id + ':' + e.agent_id;
    if (doneAgents.has(key)) continue;
    doneAgents.add(key);
    const f = expand(e.agent_transcript_path);
    const s = f ? sumTranscript(f) : null;
    if (!s) missing.push(e.agent_type + ' ' + (e.agent_id || '?'));
    else {
      add(e.agent_type || 'subagente', s);
      runs[e.agent_type || 'subagente'] = (runs[e.agent_type || 'subagente'] || 0) + 1;
    }
    if (e.transcript_path) mains.set(e.session_id, expand(e.transcript_path));
  }
  for (const f of mains.values()) {
    const s = sumTranscript(f);
    if (s) {
      add('principal (tech-leader)', s);
      runs['principal (tech-leader)'] = (runs['principal (tech-leader)'] || 0) + 1;
    } else missing.push('principal ' + f);
  }

  const rows = [];
  for (const [agent, models] of Object.entries(agg)) {
    for (const [model, t] of Object.entries(models)) {
      rows.push({ agent, model, runs: runs[agent], calls: t.calls, input: t.input, cache_write: t.write5m + t.write1h, cache_read: t.read, output: t.output, usd: t.usd });
    }
  }
  rows.sort((a, b) => (b.usd || 0) - (a.usd || 0));

  if (has('--json')) {
    console.log(JSON.stringify({ sessions: mains.size, rows, missing }, null, 2));
    return 0;
  }
  const k = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
  const head = ['agente', 'modelo', 'invoc.', 'turnos', 'input', 'caché esc.', 'caché lect.', 'output', 'USD est.'];
  const data = rows.map((r) => [r.agent, r.model, String(r.runs || ''), String(r.calls), k(r.input), k(r.cache_write), k(r.cache_read), k(r.output), r.usd === null ? '?' : r.usd.toFixed(4)]);
  const tot = rows.reduce((a, r) => {
    for (const x of ['calls', 'input', 'cache_write', 'cache_read', 'output']) a[x] += r[x];
    a.usd += r.usd || 0;
    return a;
  }, { calls: 0, input: 0, cache_write: 0, cache_read: 0, output: 0, usd: 0 });
  data.push(['TOTAL', '', '', String(tot.calls), k(tot.input), k(tot.cache_write), k(tot.cache_read), k(tot.output), tot.usd.toFixed(4)]);
  const w = head.map((h, i) => Math.max(h.length, ...data.map((d) => d[i].length)));
  const line = (cols) => cols.map((c, i) => (i < 2 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ');
  console.log('Sesiones: ' + mains.size + ' · subagentes: ' + (doneAgents.size - missing.filter((m) => !m.startsWith('principal')).length));
  console.log(line(head));
  console.log(w.map((x) => '-'.repeat(x)).join('  '));
  data.forEach((d, i) => {
    if (i === data.length - 1) console.log(w.map((x) => '-'.repeat(x)).join('  '));
    console.log(line(d));
  });
  if (missing.length) console.log('\nSin transcript (borrado o movido): ' + missing.length);
  return 0;
}

process.exitCode = main();
