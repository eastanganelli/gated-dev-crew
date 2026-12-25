'use strict';
/*
 * ops.js (lib) — lo que hace falta para preparar, depurar, publicar y correr en CI cada tipo de proyecto.
 *
 * ops(stack, c, r, q) → {
 *   cmds     setup_cmd (dependencias), debug_cmd (depurar en tu máquina), release_cmd (compilar para entregar)
 *   out      lo que deja release_cmd, relativo a la carpeta del proyecto. "bin:<carpeta>" = los ejecutables y
 *            bibliotecas que haya ahí, en sus subcarpetas y sin los de los tests; "bin:." = los que se crearon en esta corrida
 *   debugDir donde deja debug_cmd un ejecutable con símbolos, si solo compila
 *   native   { cmake?: versión mínima } si el resultado depende de la glibc del sistema donde se compila
 *   image    imagen de contenedor para CI · runner 'macos' | 'windows' si no puede correr en un contenedor Linux
 *   ask      por qué no hay imagen, para preguntarla
 *   pre      líneas de sh que preparan el contenedor · lintPre: solo antes del lint
 *   env      cachés dentro de ci/.cache · locks: archivos que definen la clave de la caché
 *   vm       la imagen no cumple lo que pide Azure (glibc, bash, instalar sin root): ahí va en la máquina virtual
 *   notes }
 * Solo lee archivos. Las versiones por defecto se usan cuando el proyecto no declara la suya.
 */
const path = require('path');

const V = { node: '26', python: '3.14', go: '1.27', dotnet: '10.0', java: '25', ruby: '4.0', elixir: '1.20', swift: '6.4', debian: 'trixie' };
const CACHE = '$ROOT/ci/.cache';
const num = (s) => (/\d+(?:\.\d+)*/.exec(s || '') || [''])[0];
const minor = (s) => num(s).split('.').slice(0, 2).join('.');
const major = (s) => num(s).split('.')[0];
// "20.x", "^20" o "20.11" fijan la versión; ">=18" es un mínimo: va la actual.
const pinned = (s) => (s && !/^\s*>/.test(s) ? s : '');
const tool = (...pk) => 'npm install --silent --no-fund --no-audit --global --prefix "' + CACHE + '/tools" ' + pk.join(' ');
const apt = (probe, ...pk) => 'command -v ' + probe + ' >/dev/null || install_pkgs ' + pk.join(' ');

const OPS = {
  js(c, r, q) {
    const p = c.json('package.json') || {};
    const deps = Object.assign({}, p.dependencies, p.devDependencies);
    const s = p.scripts || {};
    const [, pm = '', want = ''] = /^(pnpm|yarn|bun|npm)@([\w.-]+)/.exec(p.packageManager || '') || [];
    const use = pm || (c.up('pnpm-lock.yaml') ? 'pnpm' : c.up('yarn.lock') ? 'yarn' : c.up('bun.lock') || c.up('bun.lockb') ? 'bun' : 'npm');
    const run = use === 'npm' ? 'npm run --silent ' : use + ' run ';
    const berry = use === 'yarn' && (c.up('.yarnrc.yml') || (want && major(want) !== '1'));
    const o = { cmds: {}, notes: [], env: { npm_config_cache: 'npm' }, pre: [] };
    const node = major(c.read('.nvmrc')) || major(c.read('.node-version')) || major(pinned((p.engines || {}).node)) || V.node;
    o.image = use === 'bun' ? 'oven/bun:1' : 'node:' + node;
    if (use === 'npm') o.cmds.setup_cmd = c.up('package-lock.json') || c.up('npm-shrinkwrap.json') ? 'npm ci' : 'npm install';
    if (use === 'pnpm') {
      o.cmds.setup_cmd = 'pnpm install --frozen-lockfile';
      o.pre.push(tool('pnpm@' + (want || 'latest')));
      Object.assign(o.env, { npm_config_store_dir: 'pnpm', pnpm_config_store_dir: 'pnpm' });
    }
    if (use === 'yarn') {
      o.cmds.setup_cmd = berry ? 'yarn install --immutable' : 'yarn install --frozen-lockfile';
      o.pre.push(...(berry ? [tool('corepack'), 'corepack enable --install-directory "' + CACHE + '/tools/bin" yarn'] : [tool('yarn@1')]));
      o.env.YARN_CACHE_FOLDER = 'yarn';
    }
    if (use === 'bun') {
      o.cmds.setup_cmd = 'bun install --frozen-lockfile';
      o.env = { BUN_INSTALL_CACHE_DIR: 'bun' };
    }
    o.locks = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock'];
    const entry = /^node\s+([\w./-]+\.[cm]?js)\s*$/.exec(s.start || '');
    const dbg = ['debug', 'start:debug', 'dev:debug'].find((k) => s[k]);
    if (dbg) o.cmds.debug_cmd = run + dbg;
    else if (entry) o.cmds.debug_cmd = 'node --inspect-brk ' + entry[1];
    else if (s.dev || s.start) o.cmds.debug_cmd = run + (s.dev ? 'dev' : 'start');
    if (s.build) {
      o.cmds.release_cmd = run + 'build';
      const ts = (/"outDir"\s*:\s*"([^"]+)"/.exec(c.read('tsconfig.json')) || [])[1];
      o.out = 'next' in deps ? '.next' : 'nuxt' in deps ? '.output' : 'react-scripts' in deps || '@sveltejs/kit' in deps ? 'build' : /\btsc\b/.test(s.build) && !('vite' in deps) && ts ? ts.replace(/^\.\/|\/$/g, '') : 'dist';
    } else if (p.name && p.version && !p.private) Object.assign(o, { out: '*.tgz' }), (o.cmds.release_cmd = 'npm pack --silent');
    return o;
  },

  deno: (c) => ({ cmds: Object.assign({ setup_cmd: 'deno install' }, ['main.ts', 'main.js', 'mod.ts'].filter(c.has).slice(0, 1).reduce((o, f) => ({ debug_cmd: 'deno run -A --inspect-brk ' + f }), {})), image: 'denoland/deno:debian', env: { DENO_DIR: 'deno' }, locks: ['deno.lock'] }),

  dotnet(c, r, q) {
    const proj = c.find(/\.(cs|fs|vb)proj$/i);
    const all = proj.map(c.read).join('\n') + c.read('Directory.Build.props');
    const tfm = [...all.matchAll(/net(\d+\.\d+)(?=[;<-])/g)].map((m) => m[1]).sort((a, b) => a - b).pop();
    const target = c.top(/\.slnx?$/i) || c.top(/\.(cs|fs|vb)proj$/i) || '';
    const test = (f) => /Microsoft\.NET\.Test\.Sdk|TUnit|MSTest\.Sdk/i.test(c.read(f));
    const exe = proj.filter((f) => !test(f) && (/<OutputType>\s*(Win)?Exe/i.test(c.read(f)) || /Microsoft\.NET\.Sdk\.(Web|Worker|BlazorWebAssembly)/.test(c.read(f)))).slice(0, 4);
    const o = { cmds: { setup_cmd: 'dotnet restore' + (target ? ' ' + q(target) : '') }, notes: [], env: { NUGET_PACKAGES: 'nuget' }, locks: ['packages.lock.json', 'Directory.Packages.props'].concat(proj.slice(0, 1)) };
    if (/net\d+\.\d+-windows|<Use(WPF|WindowsForms|Maui)>\s*true|<TargetFrameworks?>\s*(net4|v4)/i.test(all)) o.runner = 'windows';
    else o.image = 'mcr.microsoft.com/dotnet/sdk:' + (minor((c.json('global.json') || { sdk: {} }).sdk.version) || tfm || V.dotnet);
    if (exe.length) {
      o.cmds.debug_cmd = 'dotnet run -c Debug --project ' + q(exe[0]);
      o.cmds.release_cmd = exe.map((f) => 'dotnet publish ' + q(f) + ' -c Release -nologo -v q -o ' + q('dist' + (exe.length > 1 ? '/' + path.posix.basename(f).replace(/\.\w+$/, '') : ''))).join(' && ');
      o.out = 'dist';
    } else if (/<(PackageId|GeneratePackageOnBuild)>/.test(all)) Object.assign(o, { out: 'dist' }), (o.cmds.release_cmd = 'dotnet pack' + (target ? ' ' + q(target) : '') + ' -c Release -nologo -v q -o dist');
    return o;
  },

  python(c, r, q) {
    const py = c.read('pyproject.toml');
    const uv = c.has('uv.lock');
    const poetry = c.has('poetry.lock') || /\[tool\.poetry\]/.test(py);
    const pipenv = !uv && !poetry && c.has('Pipfile');
    const base = Object.values(r.cmds).join(' ').includes('python3 ') ? 'python3' : 'python';
    const o = { cmds: {}, notes: [], pre: [], env: { PIP_CACHE_DIR: 'pip' }, locks: ['uv.lock', 'poetry.lock', 'Pipfile.lock', 'pyproject.toml'].concat(c.find(/^requirements[^/]*\.txt$/)) };
    o.image = 'python:' + (minor(c.read('.python-version')) || minor(pinned((/requires-python\s*=\s*["']([^"']+)/.exec(py) || [])[1]).replace(/^[~=^]+/, '')) || V.python);
    const pip = base + ' -m pip install ';
    const reqs = c.find(/^requirements[^/]*\.txt$/).concat(c.find(/^requirements\/[^/]*(dev|test)[^/]*\.txt$/));
    const extra = ['dev', 'test', 'tests'].find((x) => new RegExp('^' + x + '\\s*=\\s*\\[', 'm').test((/\[project\.optional-dependencies\]([\s\S]*?)(\n\[|$)/.exec(py) || [])[1] || ''));
    const group = ['dev', 'test', 'tests'].find((x) => new RegExp('^' + x + '\\s*=\\s*\\[', 'm').test((/\[dependency-groups\]([\s\S]*?)(\n\[|$)/.exec(py) || [])[1] || ''));
    if (uv) Object.assign(o.cmds, { setup_cmd: 'uv sync --locked' }), o.pre.push('python -m pip install --quiet uv'), (o.env.UV_CACHE_DIR = 'uv');
    else if (poetry) Object.assign(o.cmds, { setup_cmd: 'poetry install --no-interaction' }), o.pre.push('python -m pip install --quiet poetry'), (o.env.POETRY_CACHE_DIR = 'poetry');
    else if (pipenv) Object.assign(o.cmds, { setup_cmd: 'pipenv sync --dev' }), o.pre.push('python -m pip install --quiet pipenv');
    else if (reqs.length) o.cmds.setup_cmd = pip + reqs.map((f) => '-r ' + q(f)).join(' ');
    else if (/^\[project\]/m.test(py) || c.has('setup.py')) o.cmds.setup_cmd = pip + '-e ' + (extra ? '".[' + extra + ']"' : '.') + (group ? ' --group ' + group : '');
    const main = ['main.py', 'app.py'].find(c.has);
    if (r.serve && / -m | manage\.py/.test(r.serve.cmd)) o.cmds.debug_cmd = r.serve.cmd.replace(/\b(python3?) /, '$1 -m pdb ');
    else if (main) o.cmds.debug_cmd = (uv ? 'uv run python' : poetry ? 'poetry run python' : pipenv ? 'pipenv run python' : base) + ' -m pdb ' + main;
    if (/^\[build-system\]/m.test(py) || c.has('setup.py')) {
      o.cmds.release_cmd = uv ? 'uv build' : poetry ? 'poetry build' : base + ' -m pip wheel . --no-deps -w dist';
      o.out = 'dist';
    }
    return o;
  },

  go(c) {
    const main = c.find(/(^|\/)main\.go$/)[0];
    const o = { cmds: { setup_cmd: 'go mod download' }, image: 'golang:' + V.go, env: { GOMODCACHE: 'go/mod', GOCACHE: 'go/build' }, vars: { GOFLAGS: '-modcacherw' }, locks: ['go.sum', 'go.mod'] };
    if (main) {
      o.cmds.debug_cmd = 'dlv debug ' + (main.includes('/') ? './' + path.posix.dirname(main) : '.');
      o.cmds.release_cmd = 'go build -trimpath -o dist/ ./...';
      o.out = 'dist';
    }
    return o;
  },

  rust(c) {
    const ch = (/channel\s*=\s*"([^"]+)"/.exec(c.read('rust-toolchain.toml')) || [])[1] || c.read('rust-toolchain').trim();
    const name = (/^\[package\][^[]*?^name\s*=\s*"([\w-]+)"/m.exec(c.read('Cargo.toml')) || [])[1];
    const lock = c.has('Cargo.lock') ? ' --locked' : '';
    const o = { cmds: { setup_cmd: 'cargo fetch' + lock }, notes: [], image: 'rust:' + (num(ch) && !/nightly/.test(ch) ? num(ch) : '1'), env: { CARGO_HOME: 'cargo' }, locks: ['Cargo.lock'], lintPre: ['rustup component add clippy'], native: {} };
    if (/nightly/.test(ch)) o.notes.push('rust-toolchain pide nightly: rustup lo baja en cada corrida; se puede evitar con una imagen propia');
    if (name && c.has('src/main.rs')) {
      o.cmds.debug_cmd = 'cargo build';
      o.debugDir = 'target/debug';
      o.cmds.release_cmd = 'cargo build --release' + lock;
      o.out = 'target/release/' + name;
    }
    return o;
  },

  gradle(c, r) {
    const g = c.has('gradlew');
    const all = c.find(/(^|\/)(build\.gradle(\.kts)?|libs\.versions\.toml)$/).map(c.read).join('\n');
    const gv = parseFloat((/gradle-(\d+\.\d+)/.exec(c.read('gradle/wrapper/gradle-wrapper.properties')) || [])[1]) || 9.9;
    const jv = (/JavaLanguageVersion\.of\((\d+)\)|jvmToolchain\((\d+)\)/.exec(all) || []).slice(1).find(Boolean) || major(c.read('.java-version')) || (gv >= 9.1 ? V.java : gv >= 8.5 ? '21' : '17');
    const cmd = (r.cmds.build_cmd || 'gradle -q x').replace(/ \S+( testClasses)?$/, ' ');
    const o = { cmds: {}, notes: [], env: { GRADLE_USER_HOME: 'gradle' }, vars: { GRADLE_OPTS: '-Dorg.gradle.daemon=false' }, locks: ['gradle/libs.versions.toml', 'gradle/wrapper/gradle-wrapper.properties'].concat(c.find(/(^|\/)build\.gradle(\.kts)?$/).slice(0, 1)) };
    if (/com\.android\.(application|library)/.test(all)) {
      o.vm = true;
      o.ask = 'no hay una imagen oficial con el SDK de Android. En GitHub y Azure no hace falta: su máquina virtual ya lo trae. Para GitLab o correrlo en tu máquina, ¿qué imagen usás?';
      o.cmds.release_cmd = cmd + 'assembleRelease';
      o.cmds.debug_cmd = cmd + 'installDebug';
      o.out = 'app/build/outputs/apk/release/*.apk';
      o.notes.push('el APK de release sale sin firmar: la clave va en los secretos de la plataforma, nunca en el repo');
      return o;
    }
    o.image = g ? 'eclipse-temurin:' + jv + '-jdk' : 'gradle:jdk' + jv;
    if (/org\.springframework\.boot/.test(all)) Object.assign(o.cmds, { debug_cmd: cmd + 'bootRun --debug-jvm', release_cmd: cmd + 'bootJar' });
    else {
      if (/^\s*(id\s*\(?["']application|application\s*$)/m.test(all)) o.cmds.debug_cmd = cmd + 'run --debug-jvm';
      o.cmds.release_cmd = cmd + 'assemble';
    }
    if (c.find(/^src\/main\//).length) o.out = 'build/libs/*.jar';
    return o;
  },

  maven(c, r) {
    const pom = c.read('pom.xml');
    const jv = (/<(?:maven\.compiler\.(?:release|source|target)|java\.version|release)>\s*(?:1\.)?(\d+)/.exec(pom) || [])[1] || V.java;
    const m = (r.cmds.build_cmd || 'mvn -q -B x').replace(/ \S+$/, ' ');
    const o = { cmds: { release_cmd: m + 'package -DskipTests' }, image: c.has('mvnw') ? 'eclipse-temurin:' + jv + '-jdk' : 'maven:3-eclipse-temurin-' + jv, vars: { MAVEN_ARGS: '-Dmaven.repo.local=' + CACHE + '/m2' }, locks: ['pom.xml'] };
    o.cmds.debug_cmd = /spring-boot/.test(pom)
      ? m + 'spring-boot:run -Dspring-boot.run.jvmArguments="-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=5005"'
      : m + 'test -Dmaven.surefire.debug';
    if (!/<modules>/.test(pom)) o.out = 'target/*.jar';
    return o;
  },

  php(c) {
    const o = { cmds: { setup_cmd: 'composer install --no-interaction --no-progress' }, image: 'composer:2', vm: true, env: { COMPOSER_CACHE_DIR: 'composer' }, locks: ['composer.lock', 'composer.json'], notes: ['PHP: composer:2 trae la última versión de PHP y pocas extensiones; si la app pide otras, elegir la imagen con --image'] };
    if (c.has('artisan')) o.cmds.debug_cmd = 'php -d xdebug.mode=debug -d xdebug.start_with_request=yes artisan serve --no-reload';
    return o;
  },

  ruby(c, r) {
    const g = c.read('Gemfile');
    const o = { cmds: { setup_cmd: 'bundle install' }, image: 'ruby:' + (minor(c.read('.ruby-version')) || minor(pinned((/^\s*ruby\s+["']([^"']+)/m.exec(g) || [])[1])) || V.ruby), env: { BUNDLE_PATH: 'bundle' }, locks: ['Gemfile.lock'] };
    if (r.serve) o.cmds.debug_cmd = /^\s*gem\s+["']debug["']/m.test(g) ? 'bundle exec rdbg -c -- ' + r.serve.cmd : r.serve.cmd;
    const rb = ['main.rb', 'app.rb'].find(c.has);
    if (!o.cmds.debug_cmd && rb) o.cmds.debug_cmd = 'bundle exec rdbg ' + rb;
    const spec = c.top(/\.gemspec$/);
    if (spec) Object.assign(o, { out: '*.gem' }), (o.cmds.release_cmd = 'gem build ' + spec);
    return o;
  },

  swift: (c) => ({ cmds: Object.assign({ setup_cmd: 'swift package resolve' }, c.find(/(^|\/)main\.swift$/).length || c.grep(/\.swift$/, /@main\b/) ? { debug_cmd: 'swift run --debugger' } : {}), image: 'swift:' + V.swift, locks: ['Package.resolved'] }),
  xcode: () => ({ cmds: {}, runner: 'macos', notes: ['Xcode: archivar y firmar para la App Store necesita certificados; se cargan como secretos de la plataforma'] }),
  elixir: () => ({ cmds: { setup_cmd: 'mix deps.get', debug_cmd: 'iex -S mix' }, image: 'elixir:' + V.elixir, pre: ['mix local.hex --force --if-missing', 'mix local.rebar --force --if-missing'], env: { HEX_HOME: 'hex' }, locks: ['mix.lock'] }),

  flutter(c, r, q) {
    if (r.platform !== 'flutter') return { cmds: Object.assign({ setup_cmd: 'dart pub get' }, ['bin/' + ((/^name:\s*(\w+)/m.exec(c.read('pubspec.yaml')) || [])[1] || 'main') + '.dart', 'bin/main.dart'].filter(c.has).slice(0, 1).reduce((o, f) => ({ debug_cmd: 'dart run --observe ' + q(f) }), {})), image: 'dart:stable', env: { PUB_CACHE: 'pub' }, locks: ['pubspec.lock', 'pubspec.yaml'] };
    const o = { cmds: { setup_cmd: 'flutter pub get', debug_cmd: 'flutter run --debug' }, ask: 'Flutter no publica una imagen oficial y las más usadas (cirruslabs) ya no se mantienen: ¿qué imagen usás? devops puede armar una propia', env: { PUB_CACHE: 'pub' }, locks: ['pubspec.lock', 'pubspec.yaml'], notes: [] };
    if (c.find(/^web\//).length) Object.assign(o, { out: 'build/web' }), (o.cmds.release_cmd = 'flutter build web --release');
    else if (c.find(/^android\//).length) Object.assign(o, { out: 'build/app/outputs/flutter-apk/*.apk' }), (o.cmds.release_cmd = 'flutter build apk --release');
    return o;
  },

  cmake(c) {
    const inst = c.grep(/(^|\/)CMakeLists\.txt$/, /^\s*install\s*\(/im);
    // Con rutas relativas, el ejecutable encuentra sus .so también fuera del contenedor.
    const shared = !inst && c.grep(/(^|\/)CMakeLists\.txt$/, /\bSHARED\b|BUILD_SHARED_LIBS/);
    const conf = (d, t) => 'cmake -S . -B ' + d + ' -DCMAKE_BUILD_TYPE=' + t + (t === 'Release' && c.grep(/(^|\/)CMakeLists\.txt$/, /include\s*\(\s*CTest|BUILD_TESTING/i) ? ' -DBUILD_TESTING=OFF' : '') + (t === 'Release' && shared ? ' -DCMAKE_BUILD_RPATH_USE_ORIGIN=ON' : '') + ' && cmake --build ' + d + (t === 'Release' ? ' --config Release' : '');
    return ({ cmds: { debug_cmd: conf('build-debug', 'Debug'), release_cmd: conf('build-release', 'Release') + (inst ? ' && cmake --install build-release --prefix dist' : '') }, native: { cmake: minor((/cmake_minimum_required\s*\(\s*VERSION\s+([\d.]+)/i.exec(c.read('CMakeLists.txt')) || [])[1]) }, out: inst ? 'dist' : 'bin:build-release', debugDir: 'build-debug', image: 'debian:' + V.debian, vm: true, pre: [apt('cmake', 'cmake', 'g++', 'make', 'git', 'ca-certificates')], lintPre: [apt('clang-tidy', 'clang-tidy')] });
  },
  meson: () => ({ cmds: { debug_cmd: 'meson setup build-debug --buildtype=debug && meson compile -C build-debug', release_cmd: 'meson setup build-release --buildtype=release && meson compile -C build-release' }, image: 'debian:' + V.debian, vm: true, pre: [apt('meson', 'meson', 'ninja-build', 'g++', 'pkg-config', 'git', 'ca-certificates')], native: {}, out: 'bin:build-release', debugDir: 'build-debug' }),

  platformio(c, r) {
    const env = (/ run -e (\S+)/.exec(r.cmds.build_cmd || '') || [])[1];
    const o = { cmds: {}, image: 'python:3.13', pre: ['command -v pio >/dev/null || python -m pip install --quiet platformio'], env: { PLATFORMIO_CORE_DIR: 'pio', PIP_CACHE_DIR: 'pip' }, locks: ['platformio.ini'] };
    if (env) Object.assign(o, { cmds: { debug_cmd: 'pio debug -e ' + env, release_cmd: 'pio run -e ' + env }, out: '.pio/build/' + env + '/firmware.*' });
    return o;
  },
  'esp-idf': () => ({ cmds: { debug_cmd: 'idf.py openocd gdb', release_cmd: 'idf.py build' }, out: 'build/*.bin', pre: ['. "$IDF_PATH/export.sh" >/dev/null'], ask: '¿qué versión de ESP-IDF usás? La imagen oficial es espressif/idf:v<versión>' }),
  haskell: (c) => ({ cmds: Object.assign({}, c.has('stack.yaml') ? {} : { setup_cmd: 'cabal update' }), image: 'haskell:9', env: { STACK_ROOT: 'stack', CABAL_DIR: 'cabal' }, locks: ['stack.yaml.lock', 'cabal.project.freeze'] }),
  terraform: () => ({ cmds: { setup_cmd: 'terraform init -backend=false -input=false' }, ask: '¿qué versión de Terraform? La imagen oficial es hashicorp/terraform:<versión>', vm: true }),
  zig: () => ({ cmds: { release_cmd: 'zig build -Doptimize=ReleaseSafe' }, out: 'zig-out', ask: 'Zig no publica una imagen oficial: ¿cuál usás?' }),
  unity: () => ({ cmds: {}, runner: 'none', notes: ['Unity en CI necesita una licencia activada en la máquina: no se arma solo; pedírselo a devops con el tipo de licencia'] }),
  tareas: (c, r) => (c.find(/\.(c|cc|cpp|cxx)$/i).length ? { cmds: r.cmds.build_cmd ? { release_cmd: r.cmds.build_cmd } : {}, out: 'bin:.', native: {}, image: 'buildpack-deps:' + V.debian } : { cmds: {}, ask: '¿qué imagen trae las herramientas de este proyecto?' }),
};

const NONE = { cmds: {}, notes: [], env: {}, vars: {}, pre: [], lintPre: [], locks: [], out: '', image: '', runner: 'linux', vm: false, ask: '', native: null };
function ops(stack, c, r, q) {
  const o = Object.assign({}, NONE, OPS[stack] ? OPS[stack](c, r, q) : { ask: '¿qué imagen trae las herramientas de ' + stack + '?' });
  if (!o.image && !o.ask && o.runner === 'linux') o.ask = '¿qué imagen trae las herramientas de este proyecto?';
  o.locks = [...new Set(o.locks)].filter(c.has);
  return o;
}

// Un binario pide la glibc del sistema donde se compiló, o una más nueva. [nombre, glibc 2.x, cmake, imagen]
const GLIBC = [['trixie', 41, 3.31, 'debian:trixie'], ['noble', 39, 3.28, 'ubuntu:24.04'], ['bookworm', 36, 3.25, 'debian:bookworm'], ['jammy', 35, 3.22, 'ubuntu:22.04'], ['bullseye', 31, 3.18, 'debian:bullseye']];
function glibcOf(image) {
  const row = GLIBC.find(([n, , , img]) => image === img || new RegExp('[:-]' + n + '$').test(image));
  return row ? row[1] : /^rust:[\d.]+$/.test(image) ? 41 : 0;
}
// La imagen más nueva cuyo binario corre en un sistema con glibc 2.<host>. '' si ninguna sirve.
function imageFor(image, host, native) {
  const need = parseFloat(String(native.cmake || '0').replace(/\.(\d)$/, '.0$1'));
  const [repo, tag] = image.split(':');
  const row = GLIBC.find(([n, g, cm, img]) => g <= host && cm >= need && (repo !== 'rust' || img.startsWith('debian:')));
  return !row ? '' : repo === 'debian' ? row[3] : repo === 'rust' ? 'rust:' + tag + '-' + row[0] : repo + ':' + row[0];
}

// Qué pasa al correr debug_cmd y cómo se sigue. Sale del comando, así que vale también para uno escrito a mano.
const DEBUG_HINTS = [
  [/--inspect(-brk)?\b/, 'espera un depurador de JavaScript: chrome://inspect en Chrome, o "Attach" en tu editor (puerto 9229)'],
  [/\bstart:debug\b|\bdev:debug\b|\brun( --silent)? debug\b/, 'usa el script de debug del proyecto; si dice "Debugger listening", conectar el editor a ese puerto'],
  [/\b(vite|next|nuxt|astro|ng serve|react-scripts)\b|\brun( --silent)? (dev|start)\b/, 'app con interfaz: los puntos de corte van en el navegador (F12 → Sources), o en tu editor con "Launch Chrome"'],
  [/\bpdb\b/, 'consola de pdb: b archivo:línea pone un punto de corte, c sigue, n avanza, p variable la muestra, q sale'],
  [/\bdotnet run\b/, 'corre con símbolos de depuración. Para puntos de corte: Visual Studio → Depurar → Asociar al proceso, o ".NET: Attach" en VS Code'],
  [/jdwp|--debug-jvm|surefire\.debug/, 'espera un depurador de Java en el puerto 5005: "Remote JVM Debug" en IntelliJ, o "Attach" en VS Code'],
  [/xdebug/, 'necesita Xdebug instalado y tu editor escuchando en el puerto 9003'],
  [/\brdbg\b/, 'consola de rdbg: b archivo:línea pone un punto de corte, c sigue, p variable la muestra, q sale'],
  [/\bbin\/rails\b/, 'para frenar en una línea, escribir "debugger" ahí (gema debug) y repetir el pedido'],
  [/\biex\b/, 'consola de Elixir: IEx.pry() en el código frena ahí; :debugger.start() abre el depurador gráfico'],
  [/\bflutter run\b/, 'muestra la dirección de DevTools para depurar en el navegador; r recarga, q sale'],
  [/--observe\b/, 'muestra la dirección de DevTools para depurar en el navegador'],
  [/--debugger\b/, 'abre lldb con el programa: b función, run, bt, quit'],
  [/\binstallDebug\b/, 'instala la versión de depuración en el teléfono o emulador; conectar desde Android Studio con "Attach Debugger"'],
  [/\bpio debug\b|openocd/, 'necesita la placa conectada con una sonda de depuración (JTAG o SWD)'],
];
const debugHint = (cmd) => (DEBUG_HINTS.find(([re]) => re.test(cmd || '')) || ['', ''])[1];

module.exports = { ops, debugHint, V, CACHE, glibcOf, imageFor };
