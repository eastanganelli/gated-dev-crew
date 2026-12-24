'use strict';
/*
 * changes.js — qué cambió de verdad: símbolos nuevos/modificados y casos de test agregados.
 * Heurística por regex (sin parser): sirve para decidir si hacen falta tests, no para compilar.
 */
const fs = require('fs');
const path = require('path');
const { diffLines, classify, parseChangedList } = require('./project');

const KW = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'else', 'do', 'try', 'using',
  'lock', 'foreach', 'sizeof', 'typeof', 'await', 'yield', 'throw', 'delete', 'case', 'when', 'match',
  'function', 'constructor', 'super', 'this', 'base', 'assert', 'print', 'elif', 'with', 'fixed', 'checked',
  'unchecked', 'nameof', 'default', 'operator', 'static_assert', 'decltype', 'alignof', 'noexcept', 'require']);

// Cada regex captura el nombre del símbolo en el grupo 1.
const LANGS = [
  {
    ext: /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte)$/i,
    decl: [
      /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[<(]/,
      /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
      /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:(?:public|private|protected|static|readonly|async|override|get|set)\s+)*\*?\s*#?([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/,
    ],
    comment: /^\s*(\/\/|\/\*|\*|\*\/)/,
  },
  {
    ext: /\.cs$/i,
    decl: [
      /^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|virtual|override|abstract|sealed|async|partial|extern|unsafe|new)\s+)+[\w<>\[\],.?\s]*?\s([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/,
      /^\s*(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|ref)\s+)*(?:class|record|struct|interface)\s+([A-Za-z_]\w*)/,
    ],
    comment: /^\s*(\/\/|\/\*|\*)/,
  },
  {
    ext: /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|ino|inl)$/i,
    decl: [
      /^\s*(?:template\s*<[^>]*>\s*)?(?:(?:static|inline|virtual|constexpr|explicit|extern|friend|IRAM_ATTR)\s+)*[\w:<>,*&\s]+?[\s*&]((?:[A-Za-z_]\w*::)*~?[A-Za-z_]\w*)\s*\([^;]*$/,
      /^\s*(?:class|struct)\s+([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^;{]*)?\{?\s*$/,
    ],
    comment: /^\s*(\/\/|\/\*|\*)/,
  },
  {
    ext: /\.dart$/i,
    decl: [
      /^(?!\s*(?:return|await|yield|throw|else|new|final|var|const|late|if|for|while|switch)\b)\s*(?:(?:static|external|factory|abstract|@override)\s+)*[\w<>?,\s]*[\w>?]\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?:async\*?|sync\*)?\s*(?:\{|=>)/,
      /^\s*(?:abstract\s+|sealed\s+|base\s+|final\s+|interface\s+|mixin\s+)*(?:class|mixin|extension|enum)\s+([A-Za-z_]\w*)/,
    ],
    comment: /^\s*(\/\/|\/\*|\*)/,
  },
  {
    ext: /\.pyi?$/i,
    decl: [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, /^\s*class\s+([A-Za-z_]\w*)/],
    comment: /^\s*#/,
  },
  { ext: /\.go$/i, decl: [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[[(]/, /^\s*type\s+([A-Za-z_]\w*)\s+struct/], comment: /^\s*\/\// },
  { ext: /\.rs$/i, decl: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, /^\s*(?:pub\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_]\w*)/], comment: /^\s*\/\// },
  {
    ext: /\.kts?$/i,
    decl: [/^\s*(?:(?:public|private|protected|internal|abstract|final|open|override|suspend|inline|operator|infix|tailrec|expect|actual)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w<>?.]+\.)?`?([A-Za-z_]\w*)`?\s*\(/, /^\s*(?:(?:public|private|internal|data|sealed|abstract|open|enum|inner|value)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/],
    comment: /^\s*(\/\/|\/\*|\*)/,
  },
  { ext: /\.php$/i, decl: [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?([A-Za-z_]\w*)\s*\(/, /^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/], comment: /^\s*(\/\/|#(?!\[)|\/\*|\*)/ },
  { ext: /\.(rb|rake)$/i, decl: [/^\s*(?:private\s+|protected\s+)?def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/, /^\s*(?:class|module)\s+([A-Z][\w:]*)/], comment: /^\s*#/ },
  {
    ext: /\.swift$/i,
    decl: [/^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|static|class|final|override|mutating|nonmutating|async|nonisolated)\s+)*func\s+([A-Za-z_]\w*)/, /^\s*(?:@\w+\s+)*(?:(?:public|private|fileprivate|internal|open|final|indirect)\s+)*(?:class|struct|enum|actor|protocol|extension)\s+([A-Za-z_]\w*)/],
    comment: /^\s*(\/\/|\/\*|\*)/,
  },
  { ext: /\.exs?$/i, decl: [/^\s*defp?\s+([a-z_]\w*[?!]?)/, /^\s*defmodule\s+([\w.]+)/], comment: /^\s*#/ },
  { ext: /\.(scala|sc)$/i, decl: [/^\s*(?:(?:private|protected|override|final|implicit|inline|lazy)(?:\[\w+\])?\s+)*def\s+([A-Za-z_]\w*)/, /^\s*(?:(?:private|final|sealed|abstract|case)\s+)*(?:class|trait|object|enum)\s+([A-Za-z_]\w*)/], comment: /^\s*(\/\/|\/\*|\*)/ },
  // Resto de los lenguajes: palabras habituales para declarar. Si no aparece ninguna, cuenta el archivo
  // (loose): mejor permitir un test de más que dejar un lenguaje sin tests.
  {
    ext: /\.(sh|bash|zsh|ps1|psm1|lua|zig|gd|r|pl|pm|erl|hs|ml|mli|clj|cljs|jl|nim|cr|groovy|vb|fs|fsx|pas|d|v|sol|m|mm|ino|tcl|f90|ada|adb|cob|asm|s)$/i,
    loose: true,
    decl: [
      /^\s*(?:(?:pub|public|private|protected|static|local|export|inline|async|shared|friend|overrides?|virtual)\s+)*(?:function|func|fun|fn|def|defn-?|sub|proc|procedure|method|let(?:\s+rec)?|class|struct|module|type|contract|macro)\s+([A-Za-z_][\w.:?!-]*)/i,
      /^([A-Za-z_][\w-]*)\s*\(\)\s*\{/,
      /^([A-Za-z_.][\w.]*)\s*<-\s*function\b/,
    ],
    comment: /^\s*(#|--|\/\/|;|%|'|\/\*|\*|\(\*)/,
  },
  { ext: /\.java$/i, decl: [/^\s*(?:(?:public|private|protected|static|final|abstract|override|suspend|open|internal)\s+)+(?:fun\s+)?[\w<>\[\],.?\s]*?\s?([A-Za-z_]\w*)\s*\(/, /^\s*(?:(?:public|private|data|sealed|abstract|open)\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/], comment: /^\s*(\/\/|\/\*|\*)/ },
];

function langFor(file) {
  return LANGS.find((l) => l.ext.test(file)) || null;
}

function declName(lang, text) {
  for (const re of lang.decl) {
    const m = re.exec(text);
    if (m && m[1] && !KW.has(m[1].replace(/^.*::/, ''))) return m[1];
  }
  return null;
}

const norm = (s) => String(s).replace(/\s+/g, '');
const inRanges = (n, ranges) => !ranges || !ranges.length || ranges.some(([a, b]) => n >= a && n <= b);

// Símbolo que contiene la línea n del archivo actual (búsqueda hacia arriba).
function enclosing(lang, lines, n) {
  for (let i = Math.min(n, lines.length) - 1; i >= 0; i--) {
    const name = declName(lang, lines[i]);
    if (name) return name;
  }
  return null;
}

/*
 * Analiza el diff. opts: { base, files: [rel], changed: [{file, ranges}], cfg }
 * Devuelve { kind, files: [...], newSymbols: [...], changedSymbols: [...] }
 *   kind: none | format | docs | config | tests | ui | code
 */
function analyze(root, opts) {
  const cfg = opts.cfg;
  const scope = (opts.changed && opts.changed.length ? opts.changed : (opts.files || []).map((f) => ({ file: f, ranges: [] })));
  const rangeOf = new Map(scope.map((s) => [s.file, s.ranges]));
  const diff = diffLines(root, opts.base || 'HEAD', scope.map((s) => s.file));
  const files = [];
  const newSyms = new Set();
  const changedSyms = new Set();
  const kinds = new Set();

  for (const [file, d] of diff) {
    const ranges = rangeOf.get(file);
    const added = d.added.filter((a) => inRanges(a.n, ranges));
    const kind = classify(file, cfg);
    const lang = kind === 'code' || kind === 'ui' ? langFor(file) : null;
    const rec = { file, kind, added: added.length, removed: d.removed.length, newSymbols: [], changedSymbols: [], formatOnly: false };

    const meaningful = (t) => t.trim() && !(lang && lang.comment.test(t));
    const addedM = added.filter((a) => meaningful(a.text));
    const removedM = d.removed.filter(meaningful);
    if (!d.whole && addedM.map((a) => norm(a.text)).sort().join('\n') === removedM.map(norm).sort().join('\n')) {
      rec.formatOnly = true;
    }

    if (lang && !rec.formatOnly) {
      let current = [];
      try {
        current = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
      } catch (e) { /* borrado */ }
      const addedDecl = new Set();
      const removedDecl = new Set();
      for (const a of addedM) {
        const n = declName(lang, a.text);
        if (n) addedDecl.add(n);
      }
      for (const r of removedM) {
        const n = declName(lang, r);
        if (n) removedDecl.add(n);
      }
      for (const n of addedDecl) {
        if (removedDecl.has(n)) {
          changedSyms.add(n);
          rec.changedSymbols.push(n);
        } else {
          newSyms.add(n);
          rec.newSymbols.push(n);
        }
      }
      for (const a of addedM) {
        if (declName(lang, a.text)) continue;
        const n = enclosing(lang, current, a.n) || (lang.loose ? path.posix.basename(file) : null);
        if (n && !addedDecl.has(n) && !rec.changedSymbols.includes(n)) {
          rec.changedSymbols.push(n);
          changedSyms.add(n);
        }
      }
    }
    if (!added.length && !d.removed.length) continue;
    kinds.add(rec.formatOnly ? 'format' : kind);
    files.push(rec);
  }
  for (const n of newSyms) changedSyms.delete(n);

  let kind = 'none';
  if (kinds.has('code') && (newSyms.size || changedSyms.size)) kind = 'code';
  else if (kinds.has('ui')) kind = 'ui';
  else if (kinds.has('code')) kind = 'code';
  else if (kinds.has('config')) kind = 'config';
  else if (kinds.has('unit-test') || kinds.has('e2e-test')) kind = 'tests';
  else if (kinds.has('doc')) kind = 'docs';
  else if (kinds.has('format')) kind = 'format';
  return { kind, files, newSymbols: [...newSyms], changedSymbols: [...changedSyms] };
}

// Presupuesto de tests unitarios para un análisis.
function unitBudget(a, cfg) {
  const syms = a.newSymbols.length + a.changedSymbols.length;
  if (!syms) return 0;
  return Math.min(cfg.test_budget_max, Math.max(1, syms * cfg.test_budget_per_symbol));
}

// ------------------------------------------------------------------ casos de test
const TEST_RES = [
  // JS/TS (vitest, jest, mocha, playwright), Dart (test, testWidgets)
  { ext: /\.(m?[jt]sx?|cjs|cts|mts|dart)$/i, re: /(?:^|[^\w$.])(?:it|test|specify|testWidgets|testGoldens|patrolTest)(?:\.(?:only|skip|fixme|fail|fails|concurrent|todo|slow|each\s*\([^)]*\)|each\s*`[^`]*`))*\s*\(/g },
  { ext: /\.py$/i, re: /^\s*(?:async\s+)?def\s+test\w*\s*\(/gm },
  { ext: /\.cs$/i, re: /\[\s*(?:Fact|Theory|Test|TestMethod|DataTestMethod|UnityTest|SkippableFact)\b/g },
  { ext: /\.(c|cc|cpp|cxx|h|hpp|ino)$/i, re: /\b(?:TEST|TEST_F|TEST_P|TYPED_TEST|TYPED_TEST_P|TEST_CASE|TEST_CASE_METHOD|SCENARIO|RUN_TEST)\s*\(/g },
  { ext: /\.go$/i, re: /^\s*func\s+Test\w*\s*\(/gm },
  { ext: /\.rs$/i, re: /#\[(?:tokio::)?test\]/g },
  { ext: /\.(java|kts?|groovy|scala)$/i, re: /@(?:Test|ParameterizedTest|RepeatedTest)\b/g },
  { ext: /\.php$/i, re: /(?:\bfunction\s+test\w*\s*\(|^\s*(?:it|test)\s*\(|#\[Test\])/gm },
  { ext: /\.rb$/i, re: /^\s*(?:it|specify|scenario|test)\s+['"]|^\s*def\s+test_\w+/gm },
  { ext: /\.swift$/i, re: /\bfunc\s+test\w*\s*\(|@Test\b/g },
  { ext: /\.exs$/i, re: /^\s*(?:test|property)\s+"/gm },
];

function countTests(file, text) {
  const t = TEST_RES.find((x) => x.ext.test(file));
  if (!t || !text) return 0;
  t.re.lastIndex = 0;
  return (String(text).match(t.re) || []).length;
}

// Casos que agregaría un Edit/Write (nuevo - viejo). Negativo → 0.
function testsAddedByEdit(absFile, toolName, input) {
  const file = String(absFile);
  if (toolName === 'Write') {
    let old = '';
    try { old = fs.readFileSync(file, 'utf8'); } catch (e) { /* nuevo */ }
    return Math.max(0, countTests(file, input.content || '') - countTests(file, old));
  }
  if (toolName === 'Edit') {
    const mult = input.replace_all ? 50 : 1; // replace_all: cota alta conservadora
    return Math.max(0, (countTests(file, input.new_string || '') - countTests(file, input.old_string || '')) * mult);
  }
  if (toolName === 'MultiEdit') {
    return (input.edits || []).reduce((s, e) => s + Math.max(0, countTests(file, e.new_string || '') - countTests(file, e.old_string || '')), 0);
  }
  return 0;
}

module.exports = { analyze, unitBudget, countTests, testsAddedByEdit, declName, langFor, parseChangedList };
