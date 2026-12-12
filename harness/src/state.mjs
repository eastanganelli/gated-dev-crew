// Estado del plan: .gdc/state.json (fuente de verdad) y .gdc/plan.md (vista para humanos, se regenera).
import fs from 'node:fs';
import path from 'node:path';

export const STATUS = ['planning', 'awaiting-approval', 'running', 'blocked', 'complete'];

export function paths(root) {
  const dir = path.join(root, '.gdc');
  return { dir, state: path.join(dir, 'state.json'), plan: path.join(dir, 'plan.md'), usage: path.join(dir, 'usage.jsonl'), archive: path.join(dir, 'archive') };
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
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2));
  fs.renameSync(tmp, p.state);
  fs.writeFileSync(p.plan, render(st));
}

export function archive(root, st) {
  const p = paths(root);
  fs.mkdirSync(p.archive, { recursive: true });
  fs.writeFileSync(path.join(p.archive, st.id + '.json'), JSON.stringify(st, null, 2));
  fs.writeFileSync(path.join(p.archive, st.id + '.md'), render(st));
}

export function newId(root) {
  const d = new Date();
  const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  const a = paths(root).archive;
  const n = fs.existsSync(a) ? fs.readdirSync(a).filter((f) => f.startsWith('P-' + ymd) && f.endsWith('.json')).length + 1 : 1;
  return 'P-' + ymd + '-' + n;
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

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function render(st) {
  const L = [];
  L.push('# Plan ' + st.id + ': ' + st.title, '');
  L.push('estado: ' + st.status + ' · backend: ' + (st.backend || '-') + ' · costo estimado: US$ ' + (st.usage ? st.usage.costUsd.toFixed(2) : '0.00'));
  L.push('objetivo: ' + st.objective, '', 'pedido: ' + st.request, '');
  L.push('## Tasks', '| id | estado | goal | files | changed | api | sens | notas |', '|---|---|---|---|---|---|---|---|');
  for (const t of st.tasks) {
    const changed = (t.changed || []).map((c) => c.path + (c.start ? ':' + c.start + '-' + (c.end || c.start) : '')).join(', ');
    L.push('| ' + [t.id, t.status, t.goal, (t.files || []).join(', '), changed, t.api_change ? 'sí' : '', t.sensitive ? 'sí' : '', (t.notes || []).slice(-2).join(' · ')].map(cell).join(' | ') + ' |');
  }
  if (st.decisions && st.decisions.length) L.push('', '## Decisiones', ...st.decisions.map((d) => '- ' + d));
  if (st.questions && st.questions.length) L.push('', '## Preguntas del planner', ...st.questions.map((d) => '- ' + d));
  L.push('', '## Para el humano', ...(st.human && st.human.length ? st.human.map((h) => '- ' + h) : ['- (nada)']));
  if (st.final) L.push('', '## Cierre', '- seguridad: ' + (st.final.scan || '-'), '- suite completa: ' + (st.final.fullSuite || '-'), '- docs: ' + (st.final.docs || '-'));
  if (st.usage) {
    L.push('', '## Uso', '| rol | llamadas | US$ | in | out | cache read |', '|---|---|---|---|---|---|');
    for (const [r, b] of Object.entries(st.usage.byRole)) L.push('| ' + [r, b.calls, b.costUsd.toFixed(3), b.in, b.out, b.cacheRead].join(' | ') + ' |');
  }
  L.push('', '<!-- generado por gdc-harness desde .gdc/state.json: no editar a mano -->', '');
  return L.join('\n');
}
