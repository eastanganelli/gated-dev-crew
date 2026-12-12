'use strict';
/*
 * coverage.js — lee reportes de cobertura y devuelve Map rel → { covered:Set, uncovered:Set }.
 * Formatos (detección automática): lcov (.info), Istanbul coverage-final.json, coverage.py JSON,
 * Cobertura XML (coverlet, pytest-cov --cov-report=xml, gcovr --xml, JaCoCo no).
 */
const fs = require('fs');
const path = require('path');

function put(map, file, line, hit) {
  if (!map.has(file)) map.set(file, { covered: new Set(), uncovered: new Set() });
  const e = map.get(file);
  if (hit) {
    e.covered.add(line);
    e.uncovered.delete(line);
  } else if (!e.covered.has(line)) e.uncovered.add(line);
}

function parseLcov(txt, map) {
  let file = null;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) file = line.slice(3);
    else if (line.startsWith('DA:') && file) {
      const [n, h] = line.slice(3).split(',');
      put(map, file, parseInt(n, 10), parseInt(h, 10) > 0);
    } else if (line === 'end_of_record') file = null;
  }
}

function parseIstanbul(doc, map) {
  for (const [key, f] of Object.entries(doc)) {
    if (!f || !f.statementMap) continue;
    const file = f.path || key;
    for (const [id, loc] of Object.entries(f.statementMap)) {
      const hit = (f.s || {})[id] > 0;
      for (let n = loc.start.line; n <= (loc.end ? loc.end.line : loc.start.line); n++) put(map, file, n, hit);
    }
  }
}

function parseCoveragePy(doc, map) {
  for (const [file, f] of Object.entries(doc.files || {})) {
    for (const n of f.executed_lines || []) put(map, file, n, true);
    for (const n of f.missing_lines || []) put(map, file, n, false);
  }
}

function parseCobertura(txt, map) {
  const sources = [...txt.matchAll(/<source>([^<]+)<\/source>/g)].map((m) => m[1].trim());
  const classRe = /<class\b[^>]*\bfilename="([^"]+)"[^>]*>([\s\S]*?)<\/class>/g;
  let m;
  while ((m = classRe.exec(txt))) {
    let file = m[1];
    if (!path.isAbsolute(file) && sources[0]) file = path.join(sources[0], file);
    for (const l of m[2].matchAll(/<line\b[^>]*\bnumber="(\d+)"[^>]*\bhits="(\d+)"/g)) {
      put(map, file, parseInt(l[1], 10), parseInt(l[2], 10) > 0);
    }
  }
}

function readCoverage(files) {
  const map = new Map();
  for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8');
    const t = txt.trimStart();
    if (t.startsWith('{')) {
      const doc = JSON.parse(txt);
      if (doc.files && doc.meta) parseCoveragePy(doc, map);
      else parseIstanbul(doc, map);
    } else if (t.startsWith('<')) parseCobertura(txt, map);
    else parseLcov(txt, map);
  }
  return map;
}

// Rangos compactos: [3,4,5,9] → "3-5,9"
function ranges(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? String(s[i]) : s[i] + '-' + s[j]);
    i = j;
  }
  return out.join(',');
}

const DEFAULT_REPORTS = [
  'coverage/lcov.info', 'coverage/coverage-final.json', 'coverage.json', 'coverage.xml', 'coverage/cobertura-coverage.xml',
  'lcov.info', 'coverage/lcov/lcov.info', 'TestResults/coverage.cobertura.xml', 'build/coverage.xml',
];

function findReports(root) {
  const out = DEFAULT_REPORTS.map((r) => path.join(root, r)).filter((f) => fs.existsSync(f));
  // coverlet: tests/*/TestResults/<guid>/coverage.cobertura.xml (un nivel de búsqueda)
  for (const dir of ['tests', 'test', '.']) {
    const d = path.join(root, dir);
    let list = [];
    try { list = fs.readdirSync(d); } catch (e) { continue; }
    for (const p of list) {
      const tr = path.join(d, p, 'TestResults');
      let subs = [];
      try { subs = fs.readdirSync(tr); } catch (e) { continue; }
      for (const g of subs) {
        const f = path.join(tr, g, 'coverage.cobertura.xml');
        if (fs.existsSync(f)) out.push(f);
      }
    }
  }
  return [...new Set(out)];
}

module.exports = { readCoverage, ranges, findReports };
