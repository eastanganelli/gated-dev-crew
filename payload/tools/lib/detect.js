'use strict';
/*
 * detect.js (lib) — qué lenguaje y herramientas usa un proyecto, y con qué comandos se compila y se prueba.
 *
 * Mira solo archivos (manifiestos, lockfiles, configs): no ejecuta nada. Lo que no se puede deducir queda
 * en `missing` para preguntarlo. Un lenguaje que no está en DETECTORS igual sirve si tiene Makefile, justfile,
 * Taskfile o CI: de ahí salen los comandos o las pistas.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ops } = require('./ops');
const { isShortcuts } = require('./runner');

const WIN = process.platform === 'win32';
const SKIP = /(^|\/)(node_modules|vendor|third_party|\.git|\.hg|\.gdc|\.claude|\.venv|venv|env|\.tox|dist|build|out|target|bin|obj|Library|Temp|Pods|\.dart_tool|\.pio|\.gradle|\.next|\.nuxt|coverage|__pycache__|deps|_build|\.build|DerivedData)(\/|$)/;
const MAX_FILES = 20000;

// Archivos del proyecto, relativos. Con git, los versionados y los nuevos; sin git, recorriendo.
function listFiles(root) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status === 0) return r.stdout.split('\0').filter((f) => f && !SKIP.test(f));
  const out = [];
  const walk = (d, depth) => {
    if (depth > 6 || out.length > MAX_FILES) return;
    let list = [];
    try { list = fs.readdirSync(path.join(root, d), { withFileTypes: true }); } catch (e) { return; }
    for (const e of list) {
      const rel = d ? d + '/' + e.name : e.name;
      if (SKIP.test(rel)) continue;
      if (e.isDirectory()) walk(rel, depth + 1);
      else if (e.isFile()) out.push(rel);
    }
  };
  walk('', 0);
  return out;
}

// ¿Está el programa en el PATH?
function have(bin) {
  if (/[\\/]/.test(bin)) return fs.existsSync(bin);
  const ext = WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && ext.some((x) => fs.existsSync(path.join(d, bin + x.toLowerCase())) || fs.existsSync(path.join(d, bin + x))));
}

// Nombres del repo que van a un comando. Con comillas, $ o similares no se arma el comando: se pregunta.
const q = (s) => {
  if (/["'`$%!\r\n]/.test(s) || s.startsWith('-')) throw new Error('nombre raro: ' + JSON.stringify(s));
  return /[^\w./\\:-]/.test(s) ? '"' + s + '"' : s;
};

const onlyShortcuts = (root, f) => {
  try { return isShortcuts(JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')), 'gated-dev-crew'); } catch (e) { return false; }
};

// Vista de una carpeta para los detectores.
function folder(root, dir, all) {
  const files = dir ? all.filter((f) => f.startsWith(dir + '/')).map((f) => f.slice(dir.length + 1)) : all;
  const cache = new Map();
  const abs = (f) => path.join(root, dir, f);
  const c = {
    dir, files,
    has: (f) => files.includes(f) || fs.existsSync(abs(f)),
    read(f) {
      if (!cache.has(f)) {
        let t = '';
        try { t = fs.readFileSync(abs(f), 'utf8'); } catch (e) { /* no está */ }
        cache.set(f, t);
      }
      return cache.get(f);
    },
    find: (re) => files.filter((f) => re.test(f)),
    top: (re) => files.find((f) => !f.includes('/') && re.test(f)),
    // ¿Algún archivo que cumple `re` contiene `txt`?
    grep: (re, txt) => files.filter((f) => re.test(f)).slice(0, 200).some((f) => txt.test(c.read(f))),
    json(f) {
      try { return JSON.parse(c.read(f).replace(/^\uFEFF/, '')); } catch (e) { return null; }
    },
  };
  return c;
}

// ------------------------------------------------------------------ detectores
// Cada uno: { stack, marks (archivos que lo delatan), nested (true = una subcarpeta con su propio manifiesto es
// otro proyecto aunque la raíz sea del mismo stack), run(c) → { cmds, platform, web, api, serve, notes, missing } }
const DETECTORS = [
  {
    stack: 'unity', marks: /(^|\/)ProjectSettings\/ProjectVersion\.txt$/, up: 2,
    run(c) {
      const v = (/m_EditorVersion:\s*(\S+)/.exec(c.read('ProjectSettings/ProjectVersion.txt')) || [])[1] || '';
      const home = { win32: 'C:/Program Files/Unity/Hub/Editor/' + v + '/Editor/Unity.exe', darwin: '/Applications/Unity/Hub/Editor/' + v + '/Unity.app/Contents/MacOS/Unity' }[process.platform] || path.posix.join(process.env.HOME || '~', 'Unity/Hub/Editor', v, 'Editor/Unity');
      const sln = c.top(/\.slnx?$/i);
      const out = { platform: 'unity', cmds: {}, notes: ['Unity ' + v + ': la ruta del editor es de esta máquina; en otra puede cambiar', 'el proyecto no puede estar abierto en el editor mientras corren los tests'], missing: [] };
      if (sln) out.cmds.build_cmd = out.cmds.lint_cmd = 'dotnet build ' + q(sln) + ' -nologo -v q -clp:NoSummary';
      else out.missing.push(['build_cmd', 'Unity todavía no generó el .sln (Preferences → External Tools → Regenerate project files) y volver a correr init.js']);
      out.cmds.test_cmd = '"' + home + '" -batchmode -nographics -projectPath . -runTests -testPlatform EditMode -testResults TestResults/editmode.xml -logFile -';
      if (!fs.existsSync(home)) out.missing.push(['test_cmd', 'no encontré el editor en ' + home + ': ¿dónde está instalado?']);
      return out;
    },
  },
  {
    stack: 'platformio', marks: /(^|\/)platformio\.ini$/,
    run(c) {
      const envs = [...c.read('platformio.ini').matchAll(/^\[env:([^\]]+)\]/gm)].map((m) => m[1]);
      const native = envs.find((e) => /native|desktop/i.test(e));
      const board = envs.find((e) => e !== native);
      const out = { platform: 'other', cmds: {}, notes: [], missing: [] };
      if (board) {
        out.cmds.build_cmd = 'pio run -e ' + board;
        out.cmds.lint_cmd = 'pio check -e ' + board + ' --skip-packages --pattern {files}';
      }
      if (native) out.cmds.test_cmd = 'pio test -e ' + native + ' -f <test_dir>';
      else out.missing.push(['test_cmd', 'para probar sin placa hace falta un entorno [env:native] en platformio.ini']);
      if (c.has('.clang-format')) out.cmds.fmt_cmd = 'clang-format -i {files}';
      return out;
    },
  },
  {
    stack: 'flutter', marks: /(^|\/)pubspec\.yaml$/,
    run(c) {
      const y = c.read('pubspec.yaml');
      const flutter = /^\s*sdk:\s*flutter/m.test(y);
      const cmds = flutter
        ? { build_cmd: 'flutter analyze --no-pub --no-fatal-infos --no-fatal-warnings', test_cmd: 'flutter test {files}', cov_cmd: 'flutter test --coverage {files}' }
        : { build_cmd: 'dart analyze', test_cmd: 'dart test {files}' };
      Object.assign(cmds, { fmt_cmd: 'dart format {files}', lint_cmd: 'dart analyze --format=machine', sast_cmd: 'none' });
      if (c.find(/^integration_test\/.*\.dart$/).length) cmds.e2e_cmd = 'flutter test integration_test/{files}';
      return { platform: flutter ? 'flutter' : 'other', cmds, notes: flutter && !cmds.e2e_cmd ? ['e2e en Flutter: carpeta integration_test/ con el paquete integration_test'] : [] };
    },
  },
  {
    stack: 'deno', marks: /(^|\/)deno\.jsonc?$/,
    run: () => ({ platform: 'other', cmds: { build_cmd: 'deno check .', test_cmd: 'deno test -A {files}', fmt_cmd: 'deno fmt {files}' } }),
  },
  {
    stack: 'js', marks: /(^|\/)package\.json$/, nested: true,
    run(c) {
      const p = c.json('package.json') || {};
      const deps = Object.assign({}, p.dependencies, p.devDependencies);
      const d = (n) => n in deps;
      const s = p.scripts || {};
      const pm = (/^(pnpm|yarn|bun|npm)@/.exec(p.packageManager || '') || [])[1] || (c.up('pnpm-lock.yaml') ? 'pnpm' : c.up('yarn.lock') ? 'yarn' : c.up('bun.lock') || c.up('bun.lockb') ? 'bun' : 'npm');
      const x = { npm: 'npx ', pnpm: 'pnpm exec ', yarn: 'yarn ', bun: 'bunx ' }[pm];
      const run = pm === 'npm' ? 'npm run --silent ' : pm + ' run ';
      const cmds = {};
      const notes = [];
      const ts = c.top(/^tsconfig\.json$/);
      const check = ['typecheck', 'type-check', 'check-types', 'tsc'].find((k) => s[k]);
      if (check) cmds.build_cmd = run + check;
      else if (ts && d('vue-tsc')) cmds.build_cmd = x + (/"references"/.test(c.read(ts)) ? 'vue-tsc -b' : 'vue-tsc --noEmit');
      else if (d('svelte-check')) cmds.build_cmd = x + 'svelte-check --output machine';
      else if (ts && (d('typescript') || c.up('tsconfig.base.json'))) cmds.build_cmd = x + (/"references"/.test(c.read(ts)) ? 'tsc -b --pretty false' : 'tsc --noEmit -p . --pretty false');
      else if (s.build) cmds.build_cmd = run + 'build';
      const t = s.test || '';
      if (d('vitest')) cmds.test_cmd = x + 'vitest run {files}';
      else if (d('react-scripts')) cmds.test_cmd = x + 'react-scripts test --watchAll=false {files}';
      else if (d('jest') || p.jest) cmds.test_cmd = x + 'jest {files}';
      else if (d('mocha')) cmds.test_cmd = x + 'mocha {files}';
      else if (d('ava')) cmds.test_cmd = x + 'ava {files}';
      else if (/\bbun test\b/.test(t)) cmds.test_cmd = 'bun test {files}';
      else if (/\bnode\b.*--test\b/.test(t)) cmds.test_cmd = 'node --test {files}';
      else if (d('@angular/cli')) cmds.test_cmd = x + 'ng test --watch=false --browsers=ChromeHeadless';
      else if (t && !/no test specified/.test(t)) cmds.test_cmd = (pm === 'npm' ? 'npm test --silent' : pm + ' run test');
      if (d('@vitest/coverage-v8') || d('@vitest/coverage-istanbul')) cmds.cov_cmd = x + 'vitest run --coverage --coverage.reporter=json {files}';
      else if (d('jest')) cmds.cov_cmd = x + 'jest --coverage --coverageReporters=json {files}';
      if (d('eslint')) {
        if (d('@microsoft/eslint-formatter-sarif')) cmds.lint_cmd = x + 'eslint -f @microsoft/eslint-formatter-sarif {files}';
        else notes.push('lint: ESLint necesita un formato que se pueda filtrar: agregar la dependencia de desarrollo @microsoft/eslint-formatter-sarif y volver a correr init.js');
      } else if (d('oxlint')) cmds.lint_cmd = x + 'oxlint --format=unix {files}';
      if (d('prettier')) cmds.fmt_cmd = x + 'prettier --write {files}';
      else if (d('@biomejs/biome')) cmds.fmt_cmd = x + 'biome format --write {files}';
      if (d('@playwright/test')) cmds.e2e_cmd = x + 'playwright test --reporter=line {files}';
      else if (d('cypress')) cmds.e2e_cmd = x + 'cypress run';
      if (d('@playwright/test') && /name:\s*['"]api['"]/.test(c.read(c.top(/^playwright\.config\.\w+$/) || ''))) cmds.api_test_cmd = x + 'playwright test --reporter=line --project=api {files}';
      const web = !d('react-native') && ['react', 'vue', 'svelte', '@angular/core', 'solid-js', 'preact', 'next', 'nuxt', 'astro', 'lit', 'vite', '@remix-run/react'].some(d);
      const api = ['express', 'fastify', '@nestjs/core', 'koa', 'hono', '@hapi/hapi', 'next', 'nuxt'].some(d);
      const start = ['start', 'preview', 'dev'].find((k) => s[k]);
      const port = d('vite') && start === 'dev' ? 5173 : d('vite') && start === 'preview' ? 4173 : d('astro') ? 4321 : d('@angular/core') ? 4200 : 3000;
      return { platform: web ? 'web' : 'other', web, api, cmds, notes, serve: start && { cmd: run + start, port } };
    },
  },
  {
    stack: 'dotnet', marks: /(^|\/)[^/]+\.(slnx?|csproj|fsproj|vbproj)$/i,
    run(c) {
      const proj = /\.(cs|fs|vb)proj$/i;
      const target = c.top(/\.slnx?$/i) || c.top(proj) || '';
      const base = (n) => 'dotnet ' + n + (target ? ' ' + q(target) : '');
      const cmds = { build_cmd: base('build') + ' -nologo -v q -clp:NoSummary' };
      cmds.lint_cmd = cmds.build_cmd;
      cmds.fmt_cmd = base('format') + ' --include {files}';
      const tests = c.find(proj).filter((f) => /Microsoft\.NET\.Test\.Sdk|TUnit|MSTest\.Sdk/i.test(c.read(f)));
      const e2e = tests.filter((f) => /Microsoft\.Playwright/i.test(c.read(f)));
      const unit = tests.filter((f) => !e2e.includes(f));
      const filter = ' -nologo -v q --filter "FullyQualifiedName~<Clase>"';
      if (unit.length) cmds.test_cmd = 'dotnet test ' + q(unit.length === 1 || !target ? unit[0] : target) + filter;
      if (e2e.length) cmds.e2e_cmd = 'dotnet test ' + q(e2e[0]) + filter;
      if (c.grep(proj, /coverlet\.collector/i)) cmds.cov_cmd = 'dotnet test' + (target ? ' ' + q(target) : '') + ' -nologo -v q --collect:"XPlat Code Coverage"';
      const sdkWeb = c.find(proj).find((f) => /Microsoft\.NET\.Sdk\.(Web|BlazorWebAssembly)/.test(c.read(f)));
      const platform = c.grep(proj, /<UseMaui>true/i) ? 'maui' : c.grep(proj, /<UseWPF>true/i) ? 'wpf' : sdkWeb && c.find(/\.(razor|cshtml)$/i).length ? 'web' : 'other';
      return { platform, web: platform === 'web', api: !!sdkWeb, cmds, serve: sdkWeb && { cmd: 'dotnet run --project ' + q(sdkWeb) + ' --urls http://localhost:5000', port: 5000 } };
    },
  },
  {
    stack: 'python', marks: /(^|\/)(pyproject\.toml|setup\.py|setup\.cfg|requirements[^/]*\.txt|Pipfile|manage\.py)$/,
    run(c) {
      const conf = ['pyproject.toml', 'setup.cfg', 'setup.py', 'Pipfile', 'tox.ini', 'pytest.ini'].concat(c.find(/^requirements[^/]*\.txt$/)).map(c.read).join('\n');
      const has = (n) => new RegExp('(^|["\'\\s\\[])' + n + '\\b', 'im').test(conf);
      const pre = c.has('uv.lock') ? 'uv run ' : c.has('poetry.lock') || /\[tool\.poetry\]/.test(conf) ? 'poetry run ' : c.has('Pipfile') ? 'pipenv run ' : '';
      const py = pre + (pre || WIN || have('python') ? 'python' : 'python3');
      const src = c.has('src') ? ['src'] : [...new Set(c.find(/^[^/]+\/__init__\.py$/).map((f) => f.split('/')[0]))].filter((x) => !/^tests?$/.test(x));
      const cmds = { build_cmd: py + ' -m compileall -q ' + (src.length ? src.map(q).join(' ') : c.find(/^[^/]+\.py$/).map(q).join(' ') || '.') };
      if (has('mypy') && /\[(tool\.)?mypy\]/.test(conf)) cmds.build_cmd = py + ' -m mypy ' + (src.length ? src.map(q).join(' ') : '.');
      const tests = c.find(/(^|\/)(test_[^/]*|[^/]*_test)\.py$/);
      if (has('pytest') || c.find(/(^|\/)conftest\.py$/).length) cmds.test_cmd = py + ' -m pytest -q {files}';
      else if (c.has('manage.py')) cmds.test_cmd = py + ' manage.py test';
      else if (tests.length) cmds.test_cmd = c.grep(/(^|\/)(test_[^/]*|[^/]*_test)\.py$/, /\bunittest\b/) ? py + ' -m unittest -q {files}' : py + ' -m pytest -q {files}';
      if (has('pytest-cov')) cmds.cov_cmd = py + ' -m pytest -q --cov --cov-report=json {files}';
      if (has('ruff') || c.has('ruff.toml')) Object.assign(cmds, { lint_cmd: pre + 'ruff check --output-format concise {files}', fmt_cmd: pre + 'ruff format {files}' });
      else if (has('flake8') || c.has('.flake8')) cmds.lint_cmd = pre + 'flake8 {files}';
      if (!cmds.fmt_cmd && has('black')) cmds.fmt_cmd = pre + 'black -q {files}';
      const dj = c.has('manage.py');
      const asgi = has('fastapi') && c.find(/\.py$/).find((f) => /^\s*app\s*(:\s*\w+\s*)?=\s*FastAPI\(/m.test(c.read(f)));
      const serve = dj ? { cmd: py + ' manage.py runserver 8000 --noreload', port: 8000 } : asgi ? { cmd: py + ' -m uvicorn ' + asgi.replace(/\.py$/, '').replace(/\//g, '.') + ':app --port 8000', port: 8000 } : has('flask') ? { cmd: py + ' -m flask run --port 5000', port: 5000 } : undefined;
      const web = dj || c.find(/(^|\/)templates\/.*\.html$/).length > 0;
      return { platform: web ? 'web' : 'other', web, api: dj || has('fastapi') || has('flask'), cmds, serve };
    },
  },
  {
    stack: 'go', marks: /(^|\/)go\.mod$/, nested: true,
    run(c) {
      const main = c.find(/(^|\/)main\.go$/)[0];
      const api = c.grep(/\.go$/, /"net\/http"|gin-gonic|labstack\/echo|gofiber|go-chi/);
      return { platform: 'other', api, cmds: { build_cmd: 'go build -o ' + (WIN ? 'NUL' : '/dev/null') + ' ./...', test_cmd: 'go test ./...', lint_cmd: 'go vet ./...', fmt_cmd: 'gofmt -w {files}' }, serve: api && main && { cmd: 'go run ' + (main.includes('/') ? './' + path.posix.dirname(main) : '.'), port: 8080 } };
    },
  },
  {
    stack: 'rust', marks: /(^|\/)Cargo\.toml$/,
    run: (c) => ({ platform: 'other', api: c.grep(/(^|\/)Cargo\.toml$/, /^\s*(actix-web|axum|rocket|warp)\b/m), cmds: { build_cmd: 'cargo check --all-targets --message-format short', test_cmd: 'cargo test -q', lint_cmd: 'cargo clippy --all-targets --message-format short', fmt_cmd: 'cargo fmt' }, serve: c.grep(/(^|\/)Cargo\.toml$/, /^\s*(actix-web|axum|rocket|warp)\b/m) && { cmd: 'cargo run', port: 8080 } }),
  },
  {
    stack: 'gradle', marks: /(^|\/)(build|settings)\.gradle(\.kts)?$/,
    run(c) {
      const g = c.has('gradlew') ? (WIN ? 'gradlew.bat -q ' : './gradlew -q ') : 'gradle -q ';
      const files = /(^|\/)(build\.gradle(\.kts)?|libs\.versions\.toml)$/;
      const android = c.grep(files, /com\.android\.(application|library)/);
      const boot = c.grep(files, /org\.springframework\.boot/);
      const cmds = android
        ? { build_cmd: g + 'assembleDebug', test_cmd: g + 'testDebugUnitTest --tests "*<Clase>"' }
        : { build_cmd: g + 'classes testClasses', test_cmd: g + 'test --tests "*<Clase>"' };
      if (android && c.find(/(^|\/)src\/androidTest\//).length) cmds.e2e_cmd = g + 'connectedDebugAndroidTest';
      return { platform: 'other', api: boot, cmds, serve: boot && { cmd: g + 'bootRun', port: 8080 }, notes: android ? ['las pruebas de src/androidTest necesitan un emulador o un dispositivo conectado'] : [] };
    },
  },
  {
    stack: 'maven', marks: /(^|\/)pom\.xml$/,
    run(c) {
      const m = c.has('mvnw') ? (WIN ? 'mvnw.cmd -q -B ' : './mvnw -q -B ') : 'mvn -q -B ';
      const boot = c.grep(/(^|\/)pom\.xml$/, /spring-boot/);
      return { platform: 'other', api: boot, cmds: { build_cmd: m + 'test-compile', test_cmd: m + 'test -Dsurefire.failIfNoSpecifiedTests=false -Dtest=<Clase>' }, serve: boot && { cmd: m + 'spring-boot:run', port: 8080 } };
    },
  },
  {
    stack: 'php', marks: /(^|\/)composer\.json$/,
    run(c) {
      const p = c.json('composer.json') || {};
      const deps = Object.assign({}, p.require, p['require-dev']);
      const d = (n) => n in deps;
      const stan = d('phpstan/phpstan') || d('larastan/larastan') || d('nunomaduro/larastan');
      const cmds = { build_cmd: stan ? 'php vendor/bin/phpstan analyse --no-progress --error-format=raw' : 'composer validate --no-check-publish --quiet' };
      if (stan) cmds.lint_cmd = cmds.build_cmd;
      const laravel = d('laravel/framework');
      if (laravel) cmds.test_cmd = 'php artisan test {files}';
      else if (d('pestphp/pest')) cmds.test_cmd = 'php vendor/bin/pest {files}';
      else if (d('phpunit/phpunit') || d('symfony/phpunit-bridge')) cmds.test_cmd = 'php vendor/bin/phpunit {files}';
      if (d('laravel/pint')) cmds.fmt_cmd = 'php vendor/bin/pint {files}';
      else if (d('friendsofphp/php-cs-fixer')) cmds.fmt_cmd = 'php vendor/bin/php-cs-fixer fix {files}';
      const web = laravel || Object.keys(deps).some((k) => /^symfony\/(framework-bundle|twig-bundle)$/.test(k));
      return { platform: web ? 'web' : 'other', web, api: web || d('slim/slim'), cmds, serve: laravel ? { cmd: 'php artisan serve --port=8000', port: 8000 } : c.has('public/index.php') && { cmd: 'php -S localhost:8000 -t public', port: 8000 }, notes: stan ? [] : ['build_cmd de PHP solo valida composer.json: con phpstan detectaría errores de tipos'] };
    },
  },
  {
    stack: 'ruby', marks: /(^|\/)(Gemfile|[^/]+\.gemspec)$/,
    run(c) {
      const g = c.read('Gemfile') + c.read('Gemfile.lock') + c.find(/^[^/]+\.gemspec$/).map(c.read).join('');
      const rails = c.has('bin/rails') || /^\s*gem\s+['"]rails['"]/m.test(g);
      const rb = WIN ? 'ruby bin/rails ' : 'bin/rails ';
      const cmds = { build_cmd: rails ? rb + 'zeitwerk:check' : 'bundle check' };
      if (/\brspec\b/.test(g) || c.find(/_spec\.rb$/).length) cmds.test_cmd = 'bundle exec rspec {files}';
      else if (rails) cmds.test_cmd = rb + 'test {files}';
      else if (c.has('Rakefile') && c.find(/^test\//).length) cmds.test_cmd = 'bundle exec rake test';
      if (/\brubocop\b/.test(g)) Object.assign(cmds, { lint_cmd: 'bundle exec rubocop --format emacs {files}', fmt_cmd: 'bundle exec rubocop -a {files}' });
      return { platform: rails ? 'web' : 'other', web: rails, api: rails || /\bsinatra\b/.test(g), cmds, serve: rails && { cmd: rb + 'server -p 3000', port: 3000 } };
    },
  },
  {
    stack: 'swift', marks: /(^|\/)Package\.swift$/,
    run: (c) => ({ platform: 'other', cmds: Object.assign({ build_cmd: 'swift build -q', test_cmd: 'swift test -q' }, c.has('.swiftlint.yml') ? { lint_cmd: 'swiftlint lint --quiet {files}' } : {}, c.has('.swiftformat') ? { fmt_cmd: 'swiftformat {files}' } : {}) }),
  },
  {
    stack: 'xcode', marks: /(^|\/)[^/]+\.(xcodeproj|xcworkspace)\//, up: 2,
    run(c) {
      const w = c.find(/\.xcworkspace\//).find((f) => !/\.xcodeproj\//.test(f));
      const p = c.find(/\.xcodeproj\//)[0];
      const flag = w ? '-workspace ' + q(w.split('.xcworkspace')[0] + '.xcworkspace') : '-project ' + q(p.split('.xcodeproj')[0] + '.xcodeproj');
      const scheme = (/\/xcschemes\/([^/]+)\.xcscheme$/.exec(c.find(/\/xcschemes\/[^/]+\.xcscheme$/)[0] || '') || [])[1] || path.posix.basename((w || p).split('.xc')[0]);
      const sim = " -destination 'platform=iOS Simulator,name=iPhone 17'";
      return { platform: 'other', cmds: { build_cmd: 'xcodebuild -quiet ' + flag + ' -scheme ' + q(scheme) + sim + ' build', test_cmd: 'xcodebuild -quiet ' + flag + ' -scheme ' + q(scheme) + sim + ' test' }, notes: ['Xcode: confirmar el scheme (' + scheme + ') y el simulador; solo corre en macOS'] };
    },
  },
  {
    stack: 'elixir', marks: /(^|\/)mix\.exs$/,
    run: (c) => ({ platform: /:phoenix\b/.test(c.read('mix.exs')) ? 'web' : 'other', web: /:phoenix_live_view|:phoenix_html/.test(c.read('mix.exs')), api: /:phoenix\b/.test(c.read('mix.exs')), cmds: Object.assign({ build_cmd: 'mix compile', test_cmd: 'mix test {files}', fmt_cmd: 'mix format {files}' }, /:credo\b/.test(c.read('mix.exs')) ? { lint_cmd: 'mix credo --format flycheck {files}' } : {}), serve: /:phoenix\b/.test(c.read('mix.exs')) && { cmd: 'mix phx.server', port: 4000 } }),
  },
  {
    stack: 'esp-idf', marks: /(^|\/)(sdkconfig(\.defaults)?|idf_component\.yml)$/,
    run: () => ({ platform: 'other', cmds: { build_cmd: 'idf.py build' }, missing: [['test_cmd', 'ESP-IDF: ¿hay tests que corran en la PC (target linux) o con pytest-embedded?']] }),
  },
  {
    stack: 'cmake', marks: /(^|\/)CMakeLists\.txt$/,
    run(c) {
      const cmds = { build_cmd: 'cmake -S . -B build && cmake --build build' };
      if (c.grep(/(^|\/)CMakeLists\.txt$/, /\b(enable_testing|add_test|gtest_discover_tests|catch_discover_tests|include\s*\(\s*CTest)\b/i)) cmds.test_cmd = 'ctest --test-dir build --output-on-failure';
      if (c.has('.clang-format')) cmds.fmt_cmd = 'clang-format -i {files}';
      if (c.has('.clang-tidy')) cmds.lint_cmd = 'clang-tidy -p build --quiet {files}';
      return { platform: 'other', cmds, notes: cmds.lint_cmd ? ['clang-tidy necesita CMAKE_EXPORT_COMPILE_COMMANDS=ON'] : [] };
    },
  },
  { stack: 'meson', marks: /(^|\/)meson\.build$/, run: (c) => ({ platform: 'other', cmds: Object.assign({ build_cmd: 'meson setup build && meson compile -C build' }, c.grep(/(^|\/)meson\.build$/, /\btest\s*\(/) ? { test_cmd: 'meson test -C build' } : {}) }) },
  { stack: 'zig', marks: /(^|\/)build\.zig$/, run: () => ({ platform: 'other', cmds: { build_cmd: 'zig build', test_cmd: 'zig build test', fmt_cmd: 'zig fmt {files}' } }) },
  { stack: 'sbt', marks: /(^|\/)build\.sbt$/, run: () => ({ platform: 'other', cmds: { build_cmd: 'sbt -batch Test/compile', test_cmd: 'sbt -batch test' } }) },
  { stack: 'haskell', marks: /(^|\/)(stack\.yaml|cabal\.project|[^/]+\.cabal)$/, run: (c) => ({ platform: 'other', cmds: c.has('stack.yaml') ? { build_cmd: 'stack build --test --no-run-tests', test_cmd: 'stack test' } : { build_cmd: 'cabal build all', test_cmd: 'cabal test all' } }) },
  { stack: 'ocaml', marks: /(^|\/)dune-project$/, run: () => ({ platform: 'other', cmds: { build_cmd: 'dune build', test_cmd: 'dune test' } }) },
  { stack: 'terraform', marks: /(^|\/)[^/]+\.tf$/, run: () => ({ platform: 'other', cmds: { build_cmd: 'terraform validate', fmt_cmd: 'terraform fmt' }, notes: ['terraform validate necesita terraform init -backend=false una vez'] }) },
  {
    stack: 'arduino', marks: /(^|\/)[^/]+\.ino$/,
    run(c) {
      const y = c.read('sketch.yaml');
      return /default_fqbn|default_profile/.test(y) ? { platform: 'other', cmds: { build_cmd: 'arduino-cli compile' } } : { platform: 'other', cmds: {}, missing: [['build_cmd', 'Arduino: ¿qué placa? El comando es arduino-cli compile --fqbn <paquete:arquitectura:placa>']] };
    },
  },
  // Cualquier otro lenguaje: alcanza con un archivo de tareas (los comandos los agrega taskFile).
  { stack: 'tareas', marks: /(^|\/)((GNU)?[Mm]akefile|\.?justfile|[Tt]askfile\.ya?ml|mise\.toml)$/, run: () => ({}) },
];

// ------------------------------------------------------------------ comandos genéricos
const WANT = [
  ['build_cmd', /^(build|compile|all|check)$/], ['test_cmd', /^(test|tests|unit|unit-?test|test-?unit)$/], ['lint_cmd', /^lint$/],
  ['e2e_cmd', /^(e2e|test-?e2e|e2e-?test)$/],
  ['setup_cmd', /^(setup|deps|install-?deps|bootstrap)$/], ['debug_cmd', /^debug$/], ['release_cmd', /^(release|dist|package)$/],
];
// Tareas de Makefile, justfile, Taskfile y similares: valen para cualquier lenguaje.
function taskFile(c) {
  const list = [
    [/^(GNU)?[Mm]akefile$/, 'make -s ', /^([A-Za-z][\w-]*)\s*:(?!=)/gm],
    [/^\.?justfile$/i, 'just ', /^@?([A-Za-z][\w-]*)(?:[ \t]+[^:\n]*)?:(?!=)/gm],
    [/^[Tt]askfile\.ya?ml$/, 'task -s ', /^ {2}([A-Za-z][\w-]*):/gm],
    [/^mise\.toml$/, 'mise run ', /^\[tasks\.["']?([\w-]+)["']?\]/gm],
  ];
  const cmds = {};
  for (const [name, run, re] of list) {
    const f = c.top(name);
    if (!f) continue;
    const names = [...c.read(f).matchAll(re)].map((m) => m[1]);
    for (const [key, want] of WANT) {
      const n = names.find((x) => want.test(x));
      if (n && !cmds[key]) cmds[key] = run + n;
    }
  }
  return cmds;
}

// Comandos que corre la CI: no se adoptan solos, se muestran como pista para lo que falte.
function ciHints(c) {
  const out = [];
  const noise = /^(echo|sh\s+ci\/ci\.sh|cd|mkdir|rm|cp|mv|sudo|apt(-get)?|brew|choco|curl|wget|export|set|if|then|else|fi|for|done|git|docker|(npm|pnpm|yarn|bun)\s+(ci|install|i)\b|pip3?\s|python3?\s+-m\s+pip|bundle\s+install|composer\s+install|dotnet\s+restore|chmod|ls|cat|source|\.)(\s|$)/;
  for (const f of c.find(/^(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|azure-pipelines\.yml|\.circleci\/config\.yml|bitbucket-pipelines\.yml|Jenkinsfile)$/)) {
    let block = -1; // sangría del bloque "run: |" en el que estamos
    for (const line of c.read(f).split(/\r?\n/)) {
      if (!line.trim()) continue;
      const pad = line.search(/\S/);
      const m = /^\s*(?:-\s+)?(?:run|script|before_script|command|bash|sh)\s*(?::|\s)\s*(.*)$/.exec(line);
      let t = '';
      if (m) {
        block = /^[|>]?[+-]?$/.test(m[1]) ? pad : -1;
        t = block < 0 ? m[1] : '';
      } else if (block >= 0 && (pad > block || (pad === block && /^\s*-\s+(?![\w-]+:(\s|$))/.test(line)))) t = line.trim().replace(/^-\s+/, '');
      else block = -1;
      t = t.replace(/^(['"])(.*)\1$/, '$2').trim();
      if (t && !noise.test(t) && !t.startsWith('#') && t.length < 160) out.push(t);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

const EXT = { py: 'Python', js: 'JavaScript', ts: 'TypeScript', cs: 'C#', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust', php: 'PHP', rb: 'Ruby', c: 'C', cpp: 'C++', cc: 'C++', swift: 'Swift', dart: 'Dart', lua: 'Lua', r: 'R', jl: 'Julia', pl: 'Perl', sh: 'Shell', ps1: 'PowerShell', gd: 'Godot', hs: 'Haskell', ex: 'Elixir', scala: 'Scala', nim: 'Nim', pas: 'Pascal', f90: 'Fortran', vb: 'Visual Basic', sol: 'Solidity', erl: 'Erlang', clj: 'Clojure', cr: 'Crystal', v: 'V o Verilog', vhd: 'VHDL', cob: 'COBOL', adb: 'Ada', groovy: 'Groovy' };
function languages(files) {
  const n = {};
  for (const f of files) {
    const l = EXT[(/\.([A-Za-z0-9]+)$/.exec(f) || [])[1]];
    if (l) n[l] = (n[l] || 0) + 1;
  }
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l, k]) => l + ' (' + k + ')');
}

// Código de cada stack, para decidir cuál es el principal cuando hay varios en la misma carpeta (Laravel o
// Django con un package.json, por ejemplo). Los de FIRST mandan siempre: contienen a los otros.
const FIRST = ['unity', 'platformio', 'flutter', 'esp-idf', 'xcode'];
const CODE = {
  js: /\.([mc]?[jt]sx?|vue|svelte|astro)$/i, dotnet: /\.(cs|fs|vb|razor|cshtml|xaml)$/i, python: /\.py$/i, go: /\.go$/, rust: /\.rs$/, gradle: /\.(java|kts?|groovy)$/i, maven: /\.(java|kt|scala)$/i,
  php: /\.php$/i, ruby: /\.(rb|erb)$/i, swift: /\.swift$/i, elixir: /\.(ex|exs|heex)$/i, cmake: /\.(c|cc|cpp|cxx|h|hpp)$/i, meson: /\.(c|cc|cpp|h|hpp|vala)$/i, terraform: /\.tf$/, arduino: /\.(ino|cpp|h)$/i,
};

// ------------------------------------------------------------------ detección
/*
 * Devuelve { known, modules: [{ dir, stack, cmds, platform, web, api, serve, notes, missing }], hints, languages }.
 * dir '' = la raíz. Una subcarpeta aparece solo si es otro proyecto: otro stack, o uno con vida propia.
 */
function detect(root) {
  const all = listFiles(root);
  const found = [];
  for (const d of DETECTORS) {
    const dirs = new Set();
    for (const f of all) {
      const m = d.marks.exec(f);
      if (!m) continue;
      if (d.stack === 'js' && onlyShortcuts(root, f)) continue; // package.json con los atajos de ci/run.cjs
      let dir = path.posix.dirname(f.slice(0, m.index) + m[0].replace(/\/$/, ''));
      for (let i = 1; i < (d.up || 1); i++) if (/ProjectSettings$/.test(dir)) dir = path.posix.dirname(dir);
      dir = dir.replace(/(^|\/)[^/]+\.xcodeproj$/, '').replace(/^\.$/, '');
      if (dir.split('/').length <= 4) dirs.add(dir);
    }
    for (const dir of [...dirs].sort((a, b) => a.length - b.length)) found.push({ d, dir });
  }
  const under = (dir, parent) => parent === '' ? dir !== '' : dir.startsWith(parent + '/');
  const keep = [];
  const depth = (x) => (x.dir ? x.dir.split('/').length : 0);
  const size = (x) => (FIRST.includes(x.d.stack) ? 1e9 - FIRST.indexOf(x.d.stack) : all.filter((f) => (!x.dir || f.startsWith(x.dir + '/')) && (CODE[x.d.stack] || /$^/).test(f)).length);
  for (const x of found) Object.assign(x, { n: size(x), also: [] });
  for (const x of found.sort((a, b) => depth(a) - depth(b) || b.n - a.n)) {
    const same = keep.find((k) => k.dir === x.dir);
    if (same) {
      if (x.d.stack !== 'tareas') same.also.push(x.d.stack);
      continue;
    }
    const parent = keep.find((k) => under(x.dir, k.dir) && k.d.stack === x.d.stack);
    if (x.d.stack === 'tareas' && keep.some((k) => under(x.dir, k.dir))) continue; // make recursivo, scripts de deploy…
    if (parent && !x.d.nested) continue; // proyecto de la solución, workspace, submódulo…
    if (/(^|\/)(examples?|samples?|fixtures?|testdata|templates?|docs)(\/|$)/i.test(x.dir)) continue;
    if (keep.some((k) => under(x.dir, k.dir) && FIRST.includes(k.d.stack))) continue; // android/, ios/, componentes
    if (/(^|\/)(android|ios)$/.test(x.dir) && keep.some((k) => under(x.dir, k.dir) && k.d.stack === 'js')) continue; // React Native, Capacitor
    keep.push(x);
  }
  let modules = keep.map(({ d, dir, also }) => {
    const c = folder(root, dir, all);
    c.up = (f) => {
      for (let p = dir; ; p = path.posix.dirname(p).replace(/^\.$/, '')) {
        if (fs.existsSync(path.join(root, p, f))) return true;
        if (!p) return false;
      }
    };
    const none = { cmds: {}, notes: [], missing: [], platform: 'other' };
    let r;
    try {
      r = Object.assign({}, none, d.run(c));
    } catch (e) {
      r = Object.assign({}, none, { missing: [['build_cmd', 'no pude armar el comando (' + e.message + ')']] });
    }
    if (also.length) r.notes = r.notes.concat('en la misma carpeta también hay ' + also.join(', ') + ': si se compila aparte, sumarlo al build_cmd con &&');
    const extra = taskFile(c);
    for (const [k, v] of Object.entries(extra)) if (!r.cmds[k] && !r.missing.some(([m]) => m === k && r.cmds[m])) r.cmds[k] = v;
    r.missing = r.missing.filter(([k]) => !extra[k]);
    try {
      r.ops = ops(d.stack, c, r, q);
    } catch (e) {
      r.ops = ops('', c, r, q);
    }
    if (r.serve) r.ops.cmds = Object.assign({ start_cmd: r.serve.cmd }, r.ops.cmds);
    for (const [k, v] of Object.entries(r.ops.cmds)) if (!r.cmds[k]) r.cmds[k] = v;
    return Object.assign(r, { dir, stack: d.stack });
  });
  const known = modules; // para la CI: el humano pudo ponerle comandos a uno de los que se descartan abajo
  // Un paquete del monorepo sin comandos propios no aporta nada.
  modules = modules.filter((m) => m.cmds.build_cmd || m.cmds.test_cmd || m.missing.length || (m.dir === '' && m.stack !== 'tareas'));
  // Raíz de monorepo que solo agrupa: sin comandos ni código propios.
  if (modules.length > 1) modules = modules.filter((m) => m.dir !== '' || Object.keys(m.cmds).some((k) => !/^(fmt|sast|setup|debug|release|start)_cmd$/.test(k)));
  return { modules, known, hints: ciHints(folder(root, '', all)), languages: languages(all), files: all };
}

module.exports = { detect, have, listFiles };
