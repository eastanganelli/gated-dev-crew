'use strict';
/*
 * pipeline.js (lib) — arma y revisa la CI de un proyecto a partir de los comandos de su CLAUDE.md.
 *
 * Todo pasa por ci/ci.sh: GitHub, GitLab, Azure y el contenedor local corren el mismo script, así que cada
 * archivo de plataforma solo dice cuándo, en qué imagen y qué se guarda. La línea "# gdc-ci …" de ci.sh
 * recuerda la imagen y los entregables de cada proyecto.
 */
const fs = require('fs');
const path = require('path');
const P = require('./project');
const D = require('./detect');
const V = require('./verify');
const R = require('./runner');
const { CACHE, glibcOf, imageFor, debugHint } = require('./ops');

const MARK = 'gated-dev-crew: pipeline.js';
const FILES = { github: '.github/workflows/ci.yml', gitlab: '.gitlab-ci.yml', azure: 'azure-pipelines.yml', local: 'ci/compose.yaml' };
const SERVE_FILE = 'ci/services.yaml';
const JOB_LIMIT = 1800; // segundos: un contenedor que compila siempre termina
const NAMES = { github: 'GitHub', gitlab: 'GitLab', azure: 'Azure', local: 'tu máquina' };
// Fijadas por hash: una etiqueta se puede mover. Dependabot las mantiene al día en cada proyecto.
const ACTIONS = {
  checkout: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  cache: 'actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0',
  upload: 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
};
const TIMEOUT = 30;
const IMAGE_RE = /^[a-z0-9][\w.-]*(:\d+)?(\/[\w.-]+)*(:[\w][\w.-]*)?(@sha256:[0-9a-f]{64})?$/i;
const OUT_RE = /^(bin:)?[\w.@+*/-]+$/;

const read = (root, f) => {
  try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { return ''; }
};
const slugOf = (dir) => (dir || 'app').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().replace(/^(\d)/, 'p$1') || 'app';
const y = (s) => (/^[A-Za-z0-9_./][\w./:@-]*$/.test(s) && !/^(true|false|yes|no|on|off|null|[\d.]+)$/i.test(s) && !/:$/.test(s) ? s : "'" + s.replace(/'/g, "''") + "'");

// Sin selección de archivos: el comando completo, tal como corre en la máquina del humano.
const whole = (cmd) => V.expand(cmd.replace(/\s--(pattern|include|files?|paths?)[ =]\{files\}/g, ''), null)[0];
// Comando del CLAUDE.md → el que corre en sh dentro de Linux, sin selección de archivos. Solo se quita la opción
// que existe para recibir los archivos: en "node --test {files}", --test es lo que hace correr los tests.
function portable(cmd) {
  return whole(cmd)
    .replace(/(^|[\s(&|;])(?:\.\/)?gradlew(?:\.bat)?(?=\s)/g, '$1sh ./gradlew')
    .replace(/ -o NUL(?= )/g, ' -o /dev/null')
    .replace(/(^|[\s(&|;])(?:\.\/)?mvnw(?:\.cmd)?(?=\s)/g, '$1sh ./mvnw');
}

// En "a && b", sh -e no corta si falla a: entre paréntesis cuenta la lista entera.
const line = (c) => (/&&/.test(c) && !/^\(.*\)$/.test(c) ? '( ' + c + ' )' : c);

// Lo que ci.sh recuerda de cada proyecto.
function header(root) {
  const out = {};
  for (const m of read(root, 'ci/ci.sh').matchAll(/^# gdc-ci (\w+) dir=(\S+) image=(\S+) runner=(\w+) vm=(\w+) out=(\S+) port=(\d+|-)\s*$/gm)) {
    out[m[1]] = { slug: m[1], dir: m[2] === '.' ? '' : m[2], image: m[3] === '-' ? '' : m[3], runner: m[4], vm: m[5] === 'yes', out: m[6] === '-' ? '' : m[6], port: m[7] === '-' ? '' : m[7] };
  }
  return out;
}

/*
 * Proyectos del repo con sus pasos. opts.image / opts.out: { proyecto: valor } elegidos a mano. opts.glibc: la de
 * esta máquina (35 = 2.35), si el binario vuelve a ella.
 * Devuelve { projects, ask: [[proyecto, pregunta]], notes }.
 */
function plan(root, cfg, opts) {
  const { modules: det, known } = D.detect(root);
  const old = header(root);
  const o = Object.assign({ image: {}, out: {}, port: {} }, opts);
  const projects = [];
  const ask = [];
  const notes = [];
  const own = (dir, k) => {
    const v = (dir ? cfg.modules[dir] : cfg)[k] || '';
    return /^none$/i.test(v) ? '' : v;
  };
  const used = new Set();
  const slug = (s) => {
    let n = s;
    for (let i = 2; used.has(n); i++) n = s + i;
    used.add(n);
    return n;
  };
  const pick = (map, p) => (map[p.slug] !== undefined ? map[p.slug] : map[p.dir || '.']);
  const add = (p) => {
    const was = old[p.slug] || {};
    const img = pick(o.image, p);
    const out = pick(o.out, p);
    const want = p.image;
    p.image = img || was.image || p.image || '';
    if (img && p.image !== want) p.vm = false; // eligió la imagen: la usa en todas las plataformas
    else if (was.image && was.image === p.image) p.vm = was.vm;
    if (p.native && o.glibc && !img && !was.image && glibcOf(p.image) > o.glibc) {
      const ok = imageFor(p.image, o.glibc, p.native);
      if (ok) p.image = ok;
      notes.push(p.slug + ': tu sistema tiene glibc 2.' + o.glibc + '; un binario hecho en ' + want + ' no arrancaría. ' + (ok ? 'Compila en ' + ok : 'No conozco una imagen más vieja que sirva: elegirla con --image, o enlazar estático'));
    } else if (want && p.image !== want && !img && !p.native) notes.push(p.slug + ': usa ' + p.image + '; por lo que declara el proyecto le tocaría ' + want + ' (--image ' + p.slug + '=' + want + ')');
    p.out = out !== undefined ? out.replace(/^-$/, '') : was.out || p.out || '';
    p.port = pick(o.port, p) || was.port || p.port || '';
    if (p.port && !/^[1-9]\d{0,4}$/.test(p.port)) throw new Error('puerto inválido: ' + p.port);
    if (p.image && !IMAGE_RE.test(p.image)) throw new Error('imagen inválida: ' + p.image);
    if (p.out && (!OUT_RE.test(p.out) || /^(bin:)?\//.test(p.out) || p.out.split('/').includes('..'))) throw new Error('--out inválido: ' + p.out);
    if (!p.image && p.ask) ask.push([p.slug, p.ask]);
    projects.push(p);
    return p;
  };
  const ANY = ['build_cmd', 'test_cmd', 'release_cmd', 'debug_cmd', 'start_cmd'];
  const dirs = (ANY.some((k) => own('', k)) ? [''] : []).concat(Object.keys(cfg.modules).filter((d) => ANY.some((k) => own(d, k))));
  for (const dir of dirs) {
    const m = known.find((x) => x.dir === dir) || { stack: '', ops: { cmds: {}, notes: [], env: {}, vars: {}, pre: [], lintPre: [], locks: [], runner: 'linux', ask: '¿qué imagen trae las herramientas de este proyecto?' } };
    const x = m.ops;
    const p = { slug: slug(slugOf(dir)), dir, stack: m.stack, image: x.image, runner: x.runner, vm: !!x.vm, ask: x.ask, out: x.out, native: x.native, env: x.env, vars: x.vars, locks: x.locks, steps: {} };
    if (p.runner === 'none') {
      notes.push(...x.notes.map((n) => p.slug + ': ' + n));
      continue;
    }
    const cmds = Object.fromEntries(['build_cmd', 'test_cmd', 'lint_cmd', 'release_cmd'].map((k) => [k, own(dir, k) && portable(own(dir, k))]));
    p.debugDir = x.debugDir;
    const setup = own(dir, 'setup_cmd') || (/^none$/i.test((dir ? cfg.modules[dir] : cfg).setup_cmd || '') ? '' : x.cmds.setup_cmd);
    // Para la máquina del humano, sin contenedor: los comandos tal cual están en el CLAUDE.md.
    const mine = { setup, compile: own(dir, 'build_cmd'), test: own(dir, 'test_cmd'), lint: /^clang-tidy\b/.test(own(dir, 'lint_cmd')) || own(dir, 'lint_cmd') === own(dir, 'build_cmd') ? '' : own(dir, 'lint_cmd'), debug: own(dir, 'debug_cmd') || x.cmds.debug_cmd, release: own(dir, 'release_cmd') };
    if (P.SERVICES.includes(P.typeOf(cfg, dir))) mine.start = own(dir, 'start_cmd') || (m.serve && m.serve.cmd);
    p.host = Object.fromEntries(Object.entries(mine).filter(([, v]) => v && !/^none$/i.test(v)).map(([k, v]) => [k, whole(v)]));
    if (p.host.debug) p.debugHint = debugHint(p.host.debug);
    else if (!/^none$/i.test((dir ? cfg.modules[dir] : cfg).debug_cmd || '')) p.noDebug = true;
    p.steps.setup = x.pre.concat(setup ? portable(setup) : []);
    if (/^clang-tidy\b/.test(cmds.lint_cmd)) notes.push(p.slug + ': clang-tidy necesita la lista de archivos; el lint queda fuera de la CI');
    else if (cmds.lint_cmd && cmds.lint_cmd !== cmds.build_cmd) p.steps.lint = x.lintPre.concat(cmds.lint_cmd);
    if (cmds.build_cmd) p.steps.build = [cmds.build_cmd];
    if (cmds.test_cmd) p.steps.test = [cmds.test_cmd];
    if (cmds.release_cmd) p.steps.release = [cmds.release_cmd];
    // Solo un servicio queda andando. Sin tipo declarado no se supone: se compila y se cierra.
    p.type = P.typeOf(cfg, dir);
    if (P.SERVICES.includes(p.type)) {
      const start = own(dir, 'start_cmd') || (m.serve && m.serve.cmd) || '';
      if (start) p.steps.start = [listen(portable(start))];
      p.port = (/(?:--port[ =]|-p |:)(\d{2,5})\b/.exec(start) || [])[1] || (m.serve && String(m.serve.port)) || '';
      p.prep = m.stack === 'js' && p.steps.release && !/\bdev\b/.test(start) ? ['setup', 'release'] : ['setup'];
    }
    const inBox = p.runner === 'linux' && p.host.debug && boxDebug(p.host.debug, p);
    if (inBox) Object.assign(p, { steps: Object.assign(p.steps, { debug: inBox.cmds }), debugPorts: inBox.ports });
    add(p);
    notes.push(...x.notes.map((n) => p.slug + ': ' + n));
    if (p.steps.release && !p.out) notes.push(p.slug + ': no sé qué deja release_cmd; sin --out ' + p.slug + '=<archivos> el resultado no se guarda');
  }
  browser(cfg, det, own, slug, add, notes);
  return { projects, ask, notes: [...new Set(notes)] };
}

// Dentro de un contenedor, escuchar en localhost no sirve: desde afuera no se llega.
function listen(cmd) {
  let c = cmd.replace(/\b(localhost|127\.0\.0\.1):(\d+)/g, '0.0.0.0:$2');
  if (/\buvicorn\b|\bflask run\b/.test(c) && !/--host\b/.test(c)) c += ' --host 0.0.0.0';
  else if (/manage\.py runserver (\d+)/.test(c)) c = c.replace(/runserver (\d+)/, 'runserver 0.0.0.0:$1');
  else if (/artisan serve/.test(c) && !/--host/.test(c)) c += ' --host=0.0.0.0';
  else if (/\brails\b.* server/.test(c) && !/ -b /.test(c)) c += ' -b 0.0.0.0';
  else if (/^(npx |pnpm exec |yarn |bunx )?(vite|astro)\b/.test(c) && !/--host/.test(c)) c += ' --host 0.0.0.0';
  return c;
}
// Depurar dentro del contenedor: { cmds, ports }, o null si ese depurador no sirve desde afuera.
function boxDebug(host, p) {
  const c = portable(host);
  if (p.debugDir) return { cmds: ['command -v gdb >/dev/null || install_pkgs gdb', c, 'open_debugger ' + p.debugDir + ' ' + (/^cargo\b/.test(c) ? 'rust-gdb' : 'gdb')], ports: [] };
  if (/--inspect(-brk)?(?![\w=-])/.test(c)) return { cmds: [c.replace(/--inspect(-brk)?(?![\w=-])/, '--inspect$1=0.0.0.0:9229')], ports: ['9229'] };
  if (/jdwp=[^"\s]*address=\d+/.test(c)) return { cmds: [c.replace(/address=(\d+)/, 'address=*:$1')], ports: [/address=(\d+)/.exec(c)[1]] };
  if (/-Dmaven\.surefire\.debug(?!=)/.test(c)) return { cmds: [c.replace('-Dmaven.surefire.debug', '-Dmaven.surefire.debug="-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=*:5005"')], ports: ['5005'] };
  if (/\b(pdb|rdbg|iex)\b/.test(c)) return { cmds: [listen(c)], ports: [] };
  return null;
}
const isService = (p) => !!((p.steps.start || []).length && p.port && p.image && p.runner === 'linux');

// Pruebas e2e y de API con Playwright: necesitan Node y también lo que use la app.
function browser(cfg, det, own, slug, add, notes) {
  for (const dir of [''].concat(Object.keys(cfg.modules))) {
    const cmds = ['e2e_cmd', 'api_test_cmd'].map((k) => own(dir, k)).filter(Boolean);
    if (!cmds.length) continue;
    const name = dir || 'la raíz';
    if (!cmds.every((c) => /\bplaywright test\b/.test(c))) {
      notes.push('las pruebas e2e de ' + name + ' quedan fuera de la CI: solo sé armarlas con Playwright en Node; devops puede sumarlas');
      continue;
    }
    const apps = det.filter((m) => m.dir !== dir && (m.web || m.api));
    const other = apps.find((m) => m.stack !== 'js');
    if (other) {
      notes.push('las pruebas e2e de ' + name + ' quedan fuera de la CI: la app usa ' + other.stack + ' y Playwright, Node; devops puede armar una imagen con los dos');
      continue;
    }
    const self = det.find((m) => m.dir === dir);
    const base = (self && self.ops) || (apps[0] && apps[0].ops);
    if (!base || !base.image) continue;
    const setup = apps.filter((m) => m.ops.cmds.setup_cmd).map((m) => '( cd "$ROOT/' + (m.dir || '.') + '" && ' + portable(own(m.dir, 'setup_cmd') || m.ops.cmds.setup_cmd) + ' )');
    const ui = !!own(dir, 'e2e_cmd');
    const mine = self ? portable(own(dir, 'setup_cmd') || self.ops.cmds.setup_cmd) : 'npm install --no-fund --no-audit';
    add({
      slug: slug(slugOf(dir) === 'e2e' ? 'e2e' : slugOf(dir) + '_e2e'), dir, stack: 'js', image: base.image, runner: 'linux', vm: true, out: '', env: base.env, vars: {}, locks: self ? self.ops.locks : ['package.json'],
      steps: { setup: base.pre.concat(setup, mine, ui ? 'npx playwright install --with-deps chromium' : []), test: [...new Set(cmds.map(portable))] },
    });
  }
}

// ------------------------------------------------------------------ ci/ci.sh
const ORDER = ['setup', 'lint', 'build', 'test'];
const main = (p) => ORDER.filter((s) => (p.steps[s] || []).length);
const fn = (p) => 'do_' + p.slug;

function script(projects) {
  const caches = {};
  const vars = {};
  for (const p of projects) {
    Object.assign(caches, p.env);
    Object.assign(vars, p.vars);
  }
  const L = ['#!/bin/sh',
    '# ' + MARK,
    '# Pasos de CI: los mismos en tu máquina, en un contenedor y en la nube.',
    '#   sh ci/ci.sh                      todos los proyectos',
    '#   sh ci/ci.sh ' + projects[0].slug + ' [paso…]' + ' '.repeat(Math.max(1, 14 - projects[0].slug.length)) + 'uno: ' + ORDER.join(' ') + ' release',
    '#   node ~/.claude/tools/pipeline.js --run    lo mismo, en el contenedor de la CI',
    '# Los comandos salen del CLAUDE.md. Si cambian ahí: pipeline.js --write --force'];
  for (const p of projects) L.push('# gdc-ci ' + p.slug + ' dir=' + (p.dir || '.') + ' image=' + (p.image || '-') + ' runner=' + p.runner + ' vm=' + (p.vm ? 'yes' : 'no') + ' out=' + (p.out || '-') + ' port=' + (p.port || '-'));
  L.push('set -eu', 'cd "$(dirname "$0")/.."', 'ROOT=$(pwd)', 'mkdir -p ci/.cache', '',
    'if [ -n "${CI:-}${TF_BUILD:-}" ]; then', '  export CI=true');
  for (const [k, v] of Object.entries(caches)) L.push('  export ' + k + '="' + CACHE + '/' + v + '"');
  for (const [k, v] of Object.entries(vars)) L.push('  export ' + k + '="' + v + '"');
  L.push('  export PATH="' + CACHE + '/tools/bin:$HOME/.local/bin:$PATH"',
    '  # El código lo baja otro usuario: sin esto, git se niega a leerlo dentro del contenedor.',
    '  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$ROOT"', 'fi', '');
  const all = projects.map((p) => Object.values(p.steps).flat().join('\n')).join('\n');
  if (/\binstall_pkgs\b/.test(all)) L.push('install_pkgs() {', '  sudo=', '  if [ "$(id -u)" != 0 ]; then sudo=sudo; fi', '  $sudo apt-get update -qq', '  $sudo apt-get install -y -qq --no-install-recommends "$@" >/dev/null', '}', '');
  if (projects.some((p) => (p.steps.debug || []).some((c) => /^open_debugger/.test(c)))) {
    L.push('# Abre el programa compilado en el depurador. Con varios: DEBUG_PROGRAM=<nombre>.', 'open_debugger() {',
      "  list=$(find \"$1\" -mindepth 1 \\( -name CMakeFiles -o -name _deps -o -name 'meson-*' -o -name test -o -name tests -o -name deps -o -name build -o -name incremental -o -name examples -o -name '.*' \\) -prune -o -type f -perm -u+x ! -name '*.so*' -name \"${DEBUG_PROGRAM:-*}\" -print)",
      '  if [ -z "$list" ]; then echo "no hay ningún programa para depurar en $1" >&2; exit 1; fi',
      '  if [ "$(echo "$list" | wc -l)" != 1 ]; then echo "hay varios programas, elegir uno:" >&2; echo "$list" >&2; exit 1; fi', '  "$2" -q --args "$list"', '}', '');
  }
  const outs = projects.filter((p) => p.steps.release && p.out);
  if (outs.some((p) => p.out.startsWith('bin:'))) {
    L.push('start=$(mktemp)', '',
      '# Deja en ci/out/<proyecto> los ejecutables y las bibliotecas de una carpeta de compilación, sin los tests.', '# Conserva las subcarpetas: así cada ejecutable sigue encontrando sus .so.', 'collect_bins() {', '  out="$ROOT/ci/out/$1"', '  rm -rf "$out"', '  mkdir -p "$out"',
      '  new=', '  if [ "$2" = . ]; then new="-newer $start"; fi', '  list=$(mktemp)', '  cd "$2"',
      '  # shellcheck disable=SC2086', "  find . \\( -name CMakeFiles -o -name _deps -o -name 'meson-*' -o -name test -o -name tests -o -name .git -o -path ./ci \\) -prune -o \\( -type f -o -type l \\) $new ! -name '*.o' -print >\"$list\"",
      '  while IFS= read -r f; do', '    if [ "$(head -c 4 "$f" 2>/dev/null | tail -c 3)" != ELF ]; then continue; fi',
      '    mkdir -p "$out/${f%/*}"', '    cp -P "$f" "$out/$f"', '  done <"$list"',
      '  # Sin ejecutables ni .so: es una biblioteca estática.', '  if [ -z "$(ls -A "$out")" ]; then', "    grep '\\.a$' \"$list\" | while IFS= read -r f; do mkdir -p \"$out/${f%/*}\"; cp \"$f\" \"$out/$f\"; done", '  fi',
      '  if [ -z "$(ls -A "$out")" ]; then echo "la compilación no dejó ningún binario en $2" >&2; exit 1; fi', '  (cd "$out" && find . ! -type d)', '}', '');
  }
  if (outs.some((p) => !p.out.startsWith('bin:'))) L.push('# Deja lo entregable en ci/out/<proyecto>. Falla si no hay nada que copiar.', 'collect() {', '  out="$ROOT/ci/out/$1"', '  shift', '  rm -rf "$out"', '  mkdir -p "$out"', '  cp -R "$@" "$out/"', '}', '');
  for (const p of projects) {
    L.push(fn(p) + '() (');
    if (p.dir) L.push('  cd "' + p.dir + '"');
    L.push('  case "$1" in');
    for (const s of ORDER.concat('release', 'start', 'debug')) {
      const cmds = (p.steps[s] || []).concat(s === 'release' && p.steps.release && p.out ? (p.out.startsWith('bin:') ? 'collect_bins ' + p.slug + ' ' + p.out.slice(4) : 'collect ' + p.slug + ' ' + p.out) : []);
      if (cmds.length) L.push('    ' + s + ')', ...cmds.map((c) => '      ' + line(c)), '      ;;');
    }
    L.push('    *) echo "' + p.slug + ' no tiene el paso $1" >&2; exit 2 ;;', '  esac', ')', '');
  }
  L.push('run() {', '  name=$1', '  shift', '  for step in "$@"; do', '    echo "== $name: $step"', '    "do_$name" "$step"', '  done', '}', '',
    'case "${1:-}" in', '  "")');
  for (const p of projects) L.push('    run ' + p.slug + ' ' + main(p).join(' '));
  L.push('    ;;');
  for (const p of projects) L.push('  ' + p.slug + ') shift; if [ $# = 0 ]; then set -- ' + main(p).join(' ') + '; fi; run ' + p.slug + ' "$@" ;;');
  L.push('  *) echo "proyecto desconocido: $1 (' + projects.map((p) => p.slug).join(' ') + ')" >&2; exit 2 ;;', 'esac', '');
  return L.join('\n');
}

// ------------------------------------------------------------------ plataformas
const locksOf = (p) => p.locks.map((f) => (p.dir ? p.dir + '/' : '') + f);
const rel = (p) => (p.steps.release ? ['setup', 'release'].filter((s) => (p.steps[s] || []).length).join(' ') : '');
const outDir = (p) => 'ci/out/' + p.slug;

function github(projects, branch, mods) {
  const L = ['# ' + MARK, 'name: CI', '', 'on:', '  push:', '    branches: [' + y(branch) + ']', "    tags: ['v*']", '  pull_request:', '',
    'permissions:', '  contents: read', '', 'concurrency:', '  group: ci-${{ github.ref }}', "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}", '', 'jobs:'];
  const os = { linux: 'ubuntu-latest', macos: 'macos-latest', windows: 'windows-latest' };
  const start = (p) => {
    const out = ['    runs-on: ' + os[p.runner]];
    if (p.image && p.runner === 'linux') out.push('    container: ' + y(p.image));
    out.push('    timeout-minutes: ' + TIMEOUT);
    if (p.runner === 'windows') out.push('    defaults:', '      run:', '        shell: bash');
    return out;
  };
  const checkout = ['      - uses: ' + ACTIONS.checkout, '        with:', '          persist-credentials: false'].concat(mods ? '          submodules: recursive' : []);
  for (const p of projects) {
    L.push('  ' + p.slug + ':', ...start(p), '    steps:', ...checkout);
    if (p.locks.length) {
      L.push('      - uses: ' + ACTIONS.cache, '        with:', '          path: ci/.cache',
        '          key: ' + p.slug + '-${{ runner.os }}-${{ hashFiles(' + locksOf(p).map((f) => "'" + f + "'").join(', ') + ') }}', '          restore-keys: ' + p.slug + '-${{ runner.os }}-');
    }
    L.push('      - run: sh ci/ci.sh ' + p.slug, '');
  }
  for (const p of projects.filter(rel)) {
    // Sin caché: lo que se entrega no sale de algo que pudo dejar otra corrida.
    L.push('  ' + p.slug + '_release:', "    if: startsWith(github.ref, 'refs/tags/v')", '    needs: [' + projects.map((x) => x.slug).join(', ') + ']', ...start(p), '    steps:', ...checkout, '      - run: sh ci/ci.sh ' + p.slug + ' ' + rel(p));
    if (p.out) {
      L.push('      - uses: ' + ACTIONS.upload, '        with:', '          name: ' + p.slug, '          path: ' + outDir(p), '          if-no-files-found: error');
      if (/(^|\/)\./.test(p.out)) L.push('          include-hidden-files: true');
    }
    L.push('');
  }
  return L.join('\n').replace(/\n+$/, '\n');
}

function gitlab(projects, branch, mods) {
  const L = ['# ' + MARK, 'workflow:', '  rules:', '    - if: $CI_PIPELINE_SOURCE == "merge_request_event"', '    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH', '    - if: $CI_COMMIT_TAG', '',
    'stages: [verify, release]', '', 'default:', '  timeout: ' + TIMEOUT + 'm', '  interruptible: true', ''].concat(mods ? ['variables:', '  GIT_SUBMODULE_STRATEGY: recursive', ''] : []);
  const list = projects.filter((p) => p.runner === 'linux' && p.image);
  for (const p of list) {
    L.push(p.slug + '_verify:', '  stage: verify', '  image: ' + y(p.image));
    if (p.locks.length) L.push('  cache:', '    key:', '      prefix: ' + p.slug, '      files:', ...locksOf(p).slice(0, 2).map((f) => '        - ' + y(f)), '    paths:', '      - ci/.cache/');
    L.push('  script:', '    - sh ci/ci.sh ' + p.slug, '');
  }
  for (const p of list.filter(rel)) {
    L.push(p.slug + '_release:', '  stage: release', '  image: ' + y(p.image), '  interruptible: false', '  rules:', '    - if: $CI_COMMIT_TAG =~ /^v/', '  script:', '    - sh ci/ci.sh ' + p.slug + ' ' + rel(p));
    if (p.out) L.push('  artifacts:', '    paths:', '      - ' + outDir(p) + '/', '    expire_in: 4 weeks');
    L.push('');
  }
  return L.join('\n').replace(/\n+$/, '\n');
}

function azure(projects, branch, mods) {
  const L = ['# ' + MARK, '# Con el repo en Azure Repos, "pr" no tiene efecto: las PR se validan con una política de rama.',
    'trigger:', '  branches:', '    include: [' + y(branch) + ']', '  tags:', "    include: ['v*']", 'pr:', '  branches:', "    include: ['*']", '', 'jobs:'];
  const vm = { linux: 'ubuntu-latest', macos: 'macOS-latest', windows: 'windows-latest' };
  const start = (p) => {
    const out = ['    timeoutInMinutes: ' + TIMEOUT, '    pool:', '      vmImage: ' + vm[p.runner]];
    if (p.image && !p.vm && p.runner === 'linux') out.push('    container: ' + y(p.image));
    return out.concat('    steps:', '      - checkout: self', '        fetchDepth: 1', '        persistCredentials: false', mods ? '        submodules: recursive' : []);
  };
  const sh = (p, args) => '      - ' + (p.runner === 'windows' ? 'bash' : 'script') + ': sh ci/ci.sh ' + args;
  for (const p of projects) {
    L.push('  - job: ' + p.slug, ...start(p));
    if (p.locks.length) {
      const key = p.slug + ' | "$(Agent.OS)"';
      L.push('      - task: Cache@2', '        inputs:', "          key: '" + key + ' | ' + locksOf(p).join(' | ') + "'", "          restoreKeys: '" + key + "'", '          path: $(Build.SourcesDirectory)/ci/.cache');
    }
    L.push(sh(p, p.slug), '');
  }
  for (const p of projects.filter(rel)) {
    L.push('  - job: ' + p.slug + '_release', '    dependsOn: [' + projects.map((x) => x.slug).join(', ') + ']', "    condition: and(succeeded(), startsWith(variables['Build.SourceBranch'], 'refs/tags/v'))", ...start(p), sh(p, p.slug + ' ' + rel(p)));
    if (p.out) L.push('      - publish: ' + outDir(p), '        artifact: ' + p.slug);
    L.push('');
  }
  return L.join('\n').replace(/\n+$/, '\n');
}

// Lo que nunca se copia al contenedor: binarios y dependencias de esta máquina, que adentro no sirven (una
// carpeta build/ con el CMakeCache de afuera ni siquiera deja configurar). Si el repo versiona una, se copia.
const JUNK = ['.git', 'node_modules', 'build', 'build-*', 'cmake-build-*', 'out', 'dist', 'target', 'bin', 'obj', '.venv', 'venv', '__pycache__', '.gradle', '.pio', '.next'];
function copyIn(root) {
  const names = new Set(files(root).flatMap((f) => f.split('/').slice(0, -1)));
  const skip = JUNK.filter((j) => (j.endsWith('*') ? ![...names].some((n) => n.startsWith(j.slice(0, -1))) : !names.has(j)));
  return ['      # Trabaja sobre una copia: tu carpeta se monta de solo lectura.',
    '      tar -C /src ' + skip.map((j) => "--exclude='" + j + "'").concat('--exclude=./ci/out', '--exclude=./ci/.cache').join(' ') + ' -cf /tmp/src.tar .',
    '      tar -C /w -xf /tmp/src.tar'];
}
const nameOf = (root, end) => 'name: ' + (path.basename(root).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+/, '') || 'proyecto') + end;

// ci/compose.yaml: contenedores que compilan y se cierran.
function compose(root, projects) {
  const list = projects.filter((p) => p.runner === 'linux' && p.image);
  const cmd = (s) => 'docker compose -f ci/compose.yaml run --rm ' + s;
  const L = ['# ' + MARK, '# Compila en un contenedor Linux y deja el resultado en ci/out/. Solo hace falta Docker.', '# El contenedor se cierra y se borra al terminar, ande o falle. Lo que queda andando va en ci/services.yaml.',
    '# Lo más cómodo: npm run docker:compile, o node ci/run.cjs. A mano:', '#   ' + cmd(list[0].slug), '#   ' + cmd(list[0].slug + ' ' + main(list[0]).join(' ')) + '   (otros pasos)', '#   docker compose -f ci/compose.yaml down -v   (borra la caché)',
    nameOf(root, '-ci'), '',
    'x-job: &job', '  init: true', "  restart: 'no'", '  network_mode: bridge', "  user: '0'", '  working_dir: /w', '  entrypoint:', '    - sh', '    - -ec', '    - |',
    ...copyIn(root), '      # Depurar necesita la terminal: se cierra al salir del depurador.', '      if [ -n "$${INTERACTIVE:-}" ]; then exec sh ci/ci.sh "$$PROJECT" "$$@"; fi', '      # En segundo plano y con wait, para que Ctrl-C corte al instante en vez de esperar a que termine.',
    '      timeout ' + JOB_LIMIT + ' sh ci/ci.sh "$$PROJECT" "$$@" &', '      job=$$!', '      trap \'kill "$$job"; exit 130\' INT TERM', '      wait "$$job"', '      if [ -d "ci/out/$$PROJECT" ]; then', '        rm -rf "/out/$$PROJECT"', '        cp -R "ci/out/$$PROJECT" /out/',
    '        # Que los archivos queden a tu nombre y no al de root.', '        chown -R "$$(stat -c %u:%g /src)" /out', '        echo "Listo: ci/out/$$PROJECT"', '      fi', '    - ci', '', 'services:'];
  for (const p of list) {
    L.push('  ' + p.slug + ':', '    <<: *job', '    image: ' + y(p.image), '    environment:', "      CI: 'true'", '      PROJECT: ' + p.slug, '    command: [' + (rel(p) || main(p).join(' ')).split(' ').join(', ') + ']',
      '    volumes:', '      - ..:/src:ro', '      - ./out:/out', '      - ' + p.slug + '_cache:/w/ci/.cache', '');
  }
  return L.concat('volumes:', list.map((p) => '  ' + p.slug + '_cache:'), '').join('\n');
}

// ci/services.yaml: webapp, webapi y webservice. Compilan y quedan andando hasta que alguien los baje.
function services(root, projects) {
  const list = projects.filter(isService);
  const L = ['# ' + MARK, '# Servicios del proyecto: quedan andando hasta que los bajes. Lo que solo compila va en ci/compose.yaml.',
    '#   docker compose -f ci/services.yaml up -d      levantarlos', '#   docker compose -f ci/services.yaml logs -f    ver qué hacen', '#   docker compose -f ci/services.yaml down       bajarlos',
    '# Corren sobre una copia: después de cambiar el código, up -d --force-recreate.', nameOf(root, '-services'), '',
    'x-service: &service', '  init: true', '  # Si se cae, vuelve; si ni siquiera compila, deja de insistir.', '  restart: on-failure:3', "  user: '0'", '  working_dir: /w', '  entrypoint:', '    - sh', '    - -ec', '    - |', ...copyIn(root),
    '      exec sh ci/ci.sh "$$PROJECT" "$$@"', '    - ci', '', 'services:'];
  for (const p of list) {
    const steps = p.prep.filter((s) => (p.steps[s] || []).length).concat('start');
    L.push('  ' + p.slug + ':', '    <<: *service', '    image: ' + y(p.image), '    environment:', "      CI: 'true'", '      PROJECT: ' + p.slug, '      HOST: 0.0.0.0', "      PORT: '" + p.port + "'", '    command: [' + steps.join(', ') + ']',
      '    ports:', '      # Solo desde esta máquina. Para abrirlo a la red, quitar 127.0.0.1.', "      - '127.0.0.1:" + p.port + ':' + p.port + "'", '    volumes:', '      - ..:/src:ro', '      - ' + p.slug + '_cache:/w/ci/.cache', '');
  }
  return L.concat('volumes:', list.map((p) => '  ' + p.slug + '_cache:'), '').join('\n');
}

// Archivos que ve git, con los de los submódulos.
function files(root) {
  const a = P.git(root, ['ls-files', '-z', '--cached', '--recurse-submodules']);
  if (a === null) return D.listFiles(root);
  return [...new Set((a + (P.git(root, ['ls-files', '-z', '--others', '--exclude-standard']) || '')).split('\0').filter(Boolean))];
}

// Lo que necesita el lanzador de cada proyecto. Los de e2e no son proyectos: los corre qa.
function launchable(projects) {
  return projects.filter((p) => p.host && Object.keys(p.host).length).map((p) => Object.assign({}, p, {
    box: p.runner === 'linux' && p.image && (p.steps.release || main(p).some((s) => s !== 'setup')) ? ['setup', 'build', 'test'].filter((s) => (p.steps[s] || []).length) : null,
    service: isService(p),
    boxDebug: p.runner === 'linux' && p.image && p.steps.debug ? { ports: [...new Set(p.debugPorts.concat(p.port || []))], steps: ['setup', 'debug'].filter((s) => (p.steps[s] || []).length) } : null,
  }));
}
function launcher(root, projects) {
  const list = launchable(projects);
  if (!list.length) return null;
  const n = R.npm(root, list, MARK);
  return { script: R.script(list, MARK, n.names), npm: n };
}

const DEPENDABOT = '# ' + MARK + '\nversion: 2\nupdates:\n  # Mantiene al día las acciones, que van fijadas por hash.\n  - package-ecosystem: github-actions\n    directory: /\n    schedule:\n      interval: weekly\n    # Espera una semana: una versión comprometida suele retirarse antes.\n    cooldown:\n      default-days: 7\n';

// Archivos que corresponden: { ruta: contenido }.
function render(root, projects, targets) {
  // Un proyecto que solo se levanta o se depura no tiene nada que correr en la nube.
  const built = projects.filter((p) => p.steps.release || main(p).some((s) => s !== 'setup'));
  if (!built.length && targets.some((t) => t !== 'local')) throw new Error('el CLAUDE.md no tiene build_cmd, test_cmd ni release_cmd: no hay nada que correr en la nube');
  const out = { 'ci/ci.sh': script(projects), 'ci/.gitignore': 'out/\n.cache/\n', 'ci/.gitattributes': '*.sh text eol=lf\n' };
  const b = branchOf(root);
  const mods = fs.existsSync(path.join(root, '.gitmodules'));
  if (targets.includes('github')) {
    out[FILES.github] = github(built, b, mods);
    if (!['yml', 'yaml'].some((x) => fs.existsSync(path.join(root, '.github/dependabot.' + x))) || read(root, '.github/dependabot.yml').includes(MARK)) out['.github/dependabot.yml'] = DEPENDABOT;
  }
  if (targets.includes('gitlab')) out[FILES.gitlab] = gitlab(built, b, mods);
  if (targets.includes('azure')) out[FILES.azure] = azure(built, b, mods);
  if (targets.includes('local') && projects.some((p) => p.runner === 'linux' && p.image)) out[FILES.local] = compose(root, projects);
  if (targets.includes('local') && projects.some(isService)) out[SERVE_FILE] = services(root, projects);
  const l = targets.includes('local') && launcher(root, projects);
  if (l) out[R.FILE] = l.script;
  return out;
}

function branchOf(root) {
  const r = (P.git(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']) || '').trim().replace(/^origin\//, '');
  if (r) return r;
  const l = (P.git(root, ['branch', '--format=%(refname:short)']) || '').split('\n');
  return ['main', 'master', 'develop'].find((x) => l.includes(x)) || 'main';
}

// Plataformas que ya usa el proyecto, por sus archivos o por el remoto.
function targetsOf(root) {
  const t = [];
  const wf = path.join(root, '.github/workflows');
  if (fs.existsSync(wf) && fs.readdirSync(wf).some((f) => /\.ya?ml$/.test(f))) t.push('github');
  if (read(root, FILES.gitlab)) t.push('gitlab');
  if (read(root, FILES.azure)) t.push('azure');
  if (read(root, FILES.local).includes(MARK) || read(root, R.FILE).includes(MARK)) t.push('local');
  if (t.length) return t;
  const url = P.git(root, ['remote', '-v']) || '';
  return [[/github\./, 'github'], [/gitlab/, 'gitlab'], [/dev\.azure\.com|visualstudio\.com/, 'azure']].filter(([re]) => re.test(url)).map(([, x]) => x);
}

// ------------------------------------------------------------------ revisión
const kindOf = (f) => (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f) ? 'github' : /(^|\/)\.gitlab-ci\.yml$|^\.gitlab\/.*\.ya?ml$/.test(f) ? 'gitlab'
  : /(^|\/)azure-pipelines[^/]*\.ya?ml$|^\.azure(devops|-pipelines)\/.*\.ya?ml$/.test(f) ? 'azure' : /(^|\/)(Dockerfile|Containerfile)[^/]*$|\.(Dockerfile|Containerfile)$/i.test(f) ? 'docker'
    : f === FILES.local ? 'job' : /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(f) || f === SERVE_FILE ? 'compose' : '');
// Datos que escribe cualquiera desde una PR o un issue: dentro de run se ejecutan como código.
const TAINT_RE = /\$\{\{[^}]*\b(github\.(head_ref|ref_name|event\.(issue|pull_request|comment|review|review_comment|discussion|head_commit|commits|inputs|workflow_run)\b)|inputs\.)[^}]*\}\}/;
const LITERAL_RE = /\b[\w-]*(password|passwd|secret|token|api_?key|connection_?string)[\w-]*["']?\s*[:=]\s*["']?(?![$"'\s]|\{\{|true\b|false\b|none\b|read\b|write\b)[^\s"'#]{8,}/i;

// Reglas sobre el texto: [nivel, línea, mensaje]. nivel 'ERROR' | 'AVISO'.
function rules(kind, txt, has) {
  const out = [];
  const add = (lvl, i, msg) => out.push([lvl, i + 1, msg]);
  const lines = txt.split(/\r?\n/);
  let block = -1;
  let user = false;
  const stages = new Set(['scratch']);
  lines.forEach((raw, i) => {
    const line = raw.replace(/(^|\s)#.*$/, '');
    if (!line.trim()) return;
    if (kind !== 'docker' && /^\s*\t/.test(raw)) add('ERROR', i, 'YAML no acepta tabulaciones');
    if (LITERAL_RE.test(line) && !/\bsecrets?\.|\$\(|\$\{|\$[A-Z]|^\s*(uses|id-token|persist)/.test(line)) add('ERROR', i, 'parece un secreto escrito en el archivo: va en los secretos de la plataforma');
    if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(line)) add('AVISO', i, 'baja un script y lo ejecuta sin controlarlo');
    if (/\|\|\s*(true|:|exit 0)\s*$|continue-on-error:\s*true|allow_failure:\s*true|continueOnError:\s*true/.test(line)) add('AVISO', i, 'tapa la falla: este paso nunca pone el pipeline en rojo');
    if (/docker\.sock|--privileged|privileged:\s*true/.test(line)) add('AVISO', i, 'el contenedor controla la máquina que lo corre');
    if (/\bsleep\s+(infinity|\d{5,})|\btail\s+-[fF]\s+\/dev\/null/.test(line)) add(kind === 'job' ? 'ERROR' : 'AVISO', i, 'deja el contenedor andando sin hacer nada');
    if (kind === 'job' && /^\s*restart:(?!\s*["']?no["']?\s*$)/.test(line)) add('ERROR', i, 'un contenedor que compila tiene que cerrarse al terminar: restart: no. Los servicios van en ' + SERVE_FILE);
    if (kind === 'job' && /^\s*(tty|stdin_open):\s*true/.test(line)) add('AVISO', i, 'puede quedar esperando entrada y no cerrarse');
    if (kind === 'docker') {
      const f = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
      if (f) {
        user = false;
        if (!stages.has(f[1].toLowerCase()) && !f[1].includes('$') && !f[1].includes('@sha256:') && (!/:[^/]+$/.test(f[1]) || /:latest$/.test(f[1]))) add('ERROR', i, 'imagen sin versión fija: ' + f[1]);
        if (f[2]) stages.add(f[2].toLowerCase());
      }
      const u = /^\s*USER\s+(\S+)/i.exec(line);
      if (u) user = !/^(root|0)(:|$)/.test(u[1]);
      if (/^\s*(ENV|ARG)\s+\S*(password|secret|token|api_?key)\S*[= ]\s*\S/i.test(line) && !/=\s*$/.test(line)) add('ERROR', i, 'el secreto queda guardado en la imagen: usar RUN --mount=type=secret');
      if (/^\s*COPY\s+(--\S+\s+)*\.\/?\s/i.test(line) && !/--from/.test(line) && !has('.dockerignore')) add('AVISO', i, 'copia toda la carpeta y no hay .dockerignore');
      if (/^\s*ADD\s+https?:/i.test(line) && !/--checksum/.test(line)) add('AVISO', i, 'ADD desde internet sin --checksum');
      return;
    }
    const img = /^\s*(?:-\s+)?(?:image|container|name):\s*["']?([a-z0-9][\w./-]*(?::[\w.-]+)?)["']?\s*$/i.exec(line);
    if (img && /latest$|\/[^:]+$/.test(img[1]) && !/^\s*(-\s+)?name:/.test(line) && !/:(?!latest)[\w.-]+$/.test(img[1])) add('AVISO', i, 'imagen sin versión fija: ' + img[1]);
    if (kind !== 'github') return;
    const use = /^\s*(?:-\s+)?uses:\s*["']?([^\s"']+)/.exec(line);
    if (use && !use[1].startsWith('./') && !/@[0-9a-f]{40}$|@sha256:[0-9a-f]{64}$/.test(use[1])) add('ERROR', i, 'acción sin fijar por hash: ' + use[1]);
    if (/permissions:\s*write-all/.test(line)) add('ERROR', i, 'write-all da todos los permisos del repo');
    if (/^\s*(-\s+)?(pull_request_target|workflow_run)\b/.test(line) || /^on:.*\b(pull_request_target|workflow_run)\b/.test(line)) add('AVISO', i, 'corre con secretos y permisos aunque la PR venga de afuera: no bajar ni ejecutar su código');
    const pad = line.search(/\S/);
    const m = /^\s*(-\s+)?(run|script):\s*(.*)$/.exec(line);
    if (m) {
      block = /^[|>][+-]?\d*$/.test(m[3].trim()) ? pad + (m[1] || '').length : -1;
      if (TAINT_RE.test(m[3])) add('ERROR', i, 'dato de afuera dentro de un comando: pasarlo por env y usar "$VARIABLE"');
    } else if (block >= 0 && pad > block) {
      if (TAINT_RE.test(line)) add('ERROR', i, 'dato de afuera dentro de un comando: pasarlo por env y usar "$VARIABLE"');
    } else block = -1;
  });
  if (kind === 'github' && !/^\s*permissions:/m.test(txt)) add('ERROR', 0, 'falta permissions: sin eso el token recibe los permisos por defecto del repo');
  if (kind === 'docker' && !user && /^\s*FROM\s/im.test(txt)) add('AVISO', 0, 'corre como root: agregar USER');
  return out;
}

// ¿ci.sh y las plataformas siguen diciendo lo mismo que el CLAUDE.md?
function drift(root, cfg) {
  const sh = read(root, 'ci/ci.sh');
  const old = header(root);
  if (!Object.keys(old).length) return [];
  const out = [];
  let p;
  try {
    p = plan(root, cfg);
  } catch (e) {
    return [['ERROR', 'ci/ci.sh', e.message]];
  }
  const lines = new Set(sh.split(/\r?\n/).map((l) => l.trim()));
  for (const x of p.projects) {
    if (!old[x.slug]) {
      out.push(['ERROR', 'ci/ci.sh', 'falta el proyecto ' + x.slug + ' (' + (x.dir || 'raíz') + ')']);
      continue;
    }
    for (const s of ['lint', 'build', 'test', 'release']) for (const c of x.steps[s] || []) if (!lines.has(line(c))) out.push(['ERROR', 'ci/ci.sh', x.slug + ' ' + s + ': no corre lo que dice el CLAUDE.md: ' + c]);
  }
  const js = read(root, R.FILE);
  if (js.includes(MARK)) {
    for (const x of launchable(p.projects)) for (const [s, c] of Object.entries(x.host)) if (!js.includes(JSON.stringify(s) + ': ' + JSON.stringify(c))) out.push(['ERROR', R.FILE, x.slug + ' ' + s + ': no corre lo que dice el CLAUDE.md: ' + c]);
  }
  for (const x of p.projects.filter(isService)) if (read(root, FILES.local).includes(MARK) && !new RegExp('PROJECT: ' + x.slug + '\\b').test(read(root, SERVE_FILE))) out.push(['AVISO', SERVE_FILE, 'falta el servicio ' + x.slug]);
  const run = read(root, SERVE_FILE);
  for (const m of run.includes(MARK) ? run.matchAll(/PROJECT: (\w+)/g) : []) {
    const x = p.projects.find((z) => z.slug === m[1]);
    if (x && !P.SERVICES.includes(x.type)) out.push(['ERROR', SERVE_FILE, m[1] + ' queda andando y es ' + (x.type || 'un proyecto sin project_type') + ': solo ' + P.SERVICES.join(', ')]);
  }
  if (/\r/.test(sh)) out.push(['ERROR', 'ci/ci.sh', 'tiene finales de línea de Windows: sh no lo puede correr (ci/.gitattributes lo evita)']);
  for (const [t, f] of Object.entries(FILES)) {
    const txt = read(root, f);
    if (!txt.includes('ci/ci.sh')) continue;
    for (const x of Object.values(old)) {
      const boxed = t === 'gitlab' || t === 'local';
      if (x.runner !== 'linux' && boxed) continue;
      if (!new RegExp((t === 'local' ? 'PROJECT: ' : 'ci/ci\\.sh ') + x.slug + '\\b').test(txt)) {
        if (!boxed || x.image) out.push(['AVISO', f, 'no corre ' + x.slug]);
      } else if (x.image && !(t === 'azure' && x.vm) && !txt.includes(x.image)) out.push(['ERROR', f, x.slug + ' no usa la imagen ' + x.image + ' que dice ci/ci.sh']);
    }
  }
  return out;
}

module.exports = { launcher, isService, SERVE_FILE, files, MARK, FILES, NAMES, ORDER, plan, render, header, targetsOf, kindOf, rules, drift, main, portable, slugOf };
