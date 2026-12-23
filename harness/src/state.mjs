// Estado del plan: .gdc/state.json. Lo que necesita el humano sale por consola (gdc status), no en archivos.
import fs from 'node:fs';
import path from 'node:path';

export const STATUS = ['planning', 'awaiting-approval', 'running', 'blocked', 'complete'];

export function paths(root) {
  const dir = path.join(root, '.gdc');
  return { dir, state: path.join(dir, 'state.json'), usage: path.join(dir, 'usage.jsonl'), history: path.join(dir, 'history.jsonl') };
}

export function load(root) {
  const p = paths(root);
  if (!fs.existsSync(p.state)) return null;
  return JSON.parse(fs.readFileSync(p.state, 'utf8'));
}

export function save(root, st) {
  const p = paths(root);
  fs.mkdirSync(p.dir, { recursive: true });
  st.updated = new Date().toISOString();
  const tmp = p.state + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st));
  fs.renameSync(tmp, p.state);
}

// Un plan terminado deja una línea en history.jsonl; el detalle está en git.
export function archive(root, st) {
  const p = paths(root);
  fs.mkdirSync(p.dir, { recursive: true });
  if (history(root).some((h) => h.id === st.id)) return;
  fs.appendFileSync(p.history, JSON.stringify({
    id: st.id, title: st.title, status: st.status, tasks: st.tasks.length,
    done: st.tasks.filter((t) => t.status === 'done').length, costUsd: +(st.usage ? st.usage.costUsd : 0).toFixed(4), at: st.updated,
  }) + '\n');
}

function history(root) {
  try {
    return fs.readFileSync(paths(root).history, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

export function newId(root) {
  const d = new Date();
  const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  const mine = history(root).map((h) => /^P-(\d+)-(\d+)$/.exec(h.id)).filter((m) => m && m[1] === ymd);
  return 'P-' + ymd + '-' + (Math.max(0, ...mine.map((m) => +m[2])) + 1);
}

export function logUsage(root, entry) {
  const p = paths(root);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.appendFileSync(p.usage, JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');
}

export function addCost(st, role, r) {
  st.usage = st.usage || { costUsd: 0, calls: 0, byRole: {} };
  st.usage.costUsd += r.costUsd || 0;
  st.usage.calls += 1;
  const b = (st.usage.byRole[role] = st.usage.byRole[role] || { costUsd: 0, calls: 0, in: 0, out: 0, cacheRead: 0 });
  b.costUsd += r.costUsd || 0;
  b.calls += 1;
  b.in += (r.usage && r.usage.input_tokens) || 0;
  b.out += (r.usage && r.usage.output_tokens) || 0;
  b.cacheRead += (r.usage && r.usage.cache_read_input_tokens) || 0;
}
