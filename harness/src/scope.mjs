// Control de alcance por git: qué archivos tocó un agente y si tenía permitido tocarlos.
// Es la red de seguridad de las reglas de permisos: funciona igual con los dos backends.
import { git, norm, matchAny } from './util.mjs';

// Mapa ruta → hash de contenido de todo lo que difiere de HEAD (modificado, nuevo, borrado).
export function snapshot(root) {
  const raw = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']) || '';
  const parts = raw.split('\0');
  const paths = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    const st = e.slice(0, 2);
    paths.push({ p: norm(e.slice(3)), deleted: st.includes('D') });
    if (st[0] === 'R' || st[0] === 'C') i++; // el siguiente campo es la ruta de origen
  }
  const snap = new Map();
  const live = paths.filter((x) => !x.deleted && !x.p.startsWith('.gdc/') && !x.p.endsWith('/'));
  for (const x of paths) if (x.deleted) snap.set(x.p, 'DELETED');
  for (let i = 0; i < live.length; i += 200) {
    const chunk = live.slice(i, i + 200).map((x) => x.p);
    const out = (git(root, ['hash-object', '--', ...chunk]) || '').trim().split(/\r?\n/);
    chunk.forEach((p, j) => snap.set(p, out[j] || '?'));
  }
  return snap;
}

export function touched(before, after) {
  const s = new Set();
  for (const [p, h] of after) if (before.get(p) !== h) s.add(p);
  for (const p of before.keys()) if (!after.has(p)) s.add(p); // revertido a HEAD
  return [...s].filter((p) => !p.startsWith('.gdc/')).sort();
}

// policy: { files?: [exactos], globs?: [patrones], denyGlobs?: [patrones] }. Sin files ni globs → nada permitido.
export function violations(paths, policy) {
  const files = new Set((policy.files || []).map(norm));
  return paths.filter((p) => {
    if (policy.denyGlobs && matchAny(p, policy.denyGlobs)) return true;
    if (files.has(p)) return false;
    if (policy.globs && matchAny(p, policy.globs)) return false;
    return true;
  });
}
