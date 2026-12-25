'use strict';
/*
 * runner.js (lib) — lanzador local del proyecto: ci/run.cjs y sus atajos de npm, para no tener que escribir
 * cmake, dotnet o docker compose a mano. "npm run compile" sirve en cualquier lenguaje.
 *
 * El archivo es .cjs para que funcione también en un proyecto Node con "type": "module".
 * Proyecto que no es Node: se crea un package.json que solo tiene los atajos (detect.js lo ignora).
 * Proyecto Node: su package.json es suyo. Solo se suman atajos con el prefijo "local:", sin tocar los que tiene.
 */
const fs = require('fs');
const path = require('path');

const FILE = 'ci/run.cjs';
const PREFIX = 'local:';
const TOP = '//';

// ¿Es un package.json que solo tiene atajos? Con dependencias ya es un proyecto Node.
function isShortcuts(json, mark) {
  return !!json && String(json[TOP] || '').includes(mark) && !json.dependencies && !json.devDependencies && !json.workspaces;
}

// npm los corre solo, al instalar o publicar: no son atajos.
const LIFECYCLE = /^(pre|post)?(install|prepare|prepublish|prepublishOnly|pack|publish|version|uninstall|dependencies)$/;
const ours = (v) => String(v).startsWith('node ' + FILE + ' ');

/*
 * ¿Un cambio al package.json toca solo los atajos? Devuelve '' o el motivo. before null = archivo nuevo.
 * En un proyecto Node, los scripts que ya tenía son del proyecto: se suman otros, no se cambian esos.
 */
function checkScripts(before, after, mark) {
  let a;
  let b = null;
  try { a = JSON.parse(String(after).replace(/^\uFEFF/, '')); } catch (e) { return 'el package.json quedaría con JSON inválido'; }
  try { b = before === null ? null : JSON.parse(before.replace(/^\uFEFF/, '')); } catch (e) { return 'el package.json actual no es JSON válido'; }
  const rest = (j) => JSON.stringify(Object.assign({}, j, { scripts: undefined }));
  if (!b && !isShortcuts(a, mark)) return 'un package.json nuevo solo lleva atajos: crearlo con pipeline.js --write --local';
  if (b && rest(a) !== rest(b)) return 'del package.json solo se cambia "scripts"; dependencias y lo demás son de dev-coder y del humano';
  const was = (b && b.scripts) || {};
  const now = a.scripts || {};
  for (const [k, v] of Object.entries(now)) {
    if (typeof v !== 'string' || !v.trim()) return 'el script ' + k + ' no tiene un comando';
    if (was[k] !== v && LIFECYCLE.test(k)) return k + ' lo corre npm solo, al instalar o publicar: no es un atajo';
  }
  if (!b || isShortcuts(b, mark)) return '';
  const own = Object.keys(was).find((k) => !k.startsWith(PREFIX) && !ours(was[k]) && now[k] !== was[k]);
  return own ? '"' + own + '" es un script del proyecto. Crear otro con el prefijo ' + PREFIX + ', o pedir al humano: autorizo devops codigo' : '';
}

// Pasos que tiene sentido ofrecer, según los proyectos. [atajo, argumentos de run.cjs]
function shortcuts(projects) {
  const any = (k) => projects.some((p) => p.host[k]);
  const out = ['setup', 'compile', 'test', 'lint', 'debug', 'release', 'start'].filter(any).map((k) => [k, k]);
  if (projects.some((p) => p.box)) out.push(['docker:compile', 'docker:compile']);
  if (projects.some((p) => p.box && p.host.test)) out.push(['docker:test', 'docker:test']);
  if (projects.some((p) => p.boxDebug)) out.push(['docker:debug', 'docker:debug']);
  if (projects.some((p) => p.service)) for (const k of ['docker:up', 'docker:logs', 'docker:down']) out.push([k, k]);
  return out;
}

/*
 * package.json de la raíz con los atajos. Devuelve { text, names: { compile: 'compile' | 'local:compile' }, notes },
 * o text null si no hay que escribirlo.
 */
function npm(root, projects, mark) {
  const f = path.join(root, 'package.json');
  const list = shortcuts(projects);
  let old = {}; // atajos que ya había en un package.json nuestro: lo cambiado a mano se respeta
  const direct = (note) => ({ text: null, names: {}, notes: note ? [note] : [] });
  if (!fs.existsSync(f)) {
    // Deno cambia cómo resuelve los módulos si aparece un package.json.
    if (['deno.json', 'deno.jsonc'].some((x) => fs.existsSync(path.join(root, x)))) return direct('proyecto Deno: sin package.json, para no cambiarle la resolución de módulos. Usar node ' + FILE);
  } else {
    const raw = fs.readFileSync(f, 'utf8');
    let json;
    try { json = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch (e) { return direct('package.json no es JSON válido: no lo toco. Usar node ' + FILE); }
    if (!isShortcuts(json, mark)) {
      const scripts = Object.assign({}, json.scripts);
      const names = {};
      const taken = [];
      for (const [k, a] of list) {
        const name = PREFIX + k;
        const cmd = 'node ' + FILE + ' ' + a;
        if (scripts[name] !== undefined && scripts[name] !== cmd) taken.push(name);
        else {
          scripts[name] = cmd;
          names[k] = name;
        }
      }
      // Atajos nuestros que ya no corresponden.
      for (const [k, v] of Object.entries(scripts)) if (k.startsWith(PREFIX) && ours(v) && !Object.values(names).includes(k)) delete scripts[k];
      const pad = (/^([ \t]+)"/m.exec(raw) || [, '  '])[1];
      const eol = /\r\n/.test(raw) ? '\r\n' : '\n';
      const text = (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(Object.assign(json, { scripts }), null, pad).replace(/\n/g, eol) + (/\n$/.test(raw) ? eol : '');
      return { text, names, node: true, notes: taken.length ? ['package.json ya tiene ' + taken.join(', ') + ': no los toco'] : [] };
    }
    old = json.scripts || {};
  }
  const name = path.basename(root).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'proyecto';
  const mine = Object.fromEntries(list.map(([k, a]) => [k, 'node ' + FILE + ' ' + a]));
  const scripts = Object.fromEntries(Object.entries(old).filter(([k, v]) => mine[k] || !ours(v)));
  const custom = Object.keys(mine).filter((k) => scripts[k] !== undefined && !ours(scripts[k]));
  for (const k of Object.keys(mine)) if (!custom.includes(k)) scripts[k] = mine[k];
  const json = { name: name + '-atajos', private: true, [TOP]: mark + ' — solo atajos (npm run compile). No es un proyecto Node: no hace falta npm install.', scripts };
  return { text: JSON.stringify(json, null, 2) + '\n', names: Object.fromEntries(list.map(([k]) => [k, k])), notes: custom.length ? ['conservo lo que cambiaron a mano en ' + custom.join(', ')] : [] };
}

function script(projects, mark, names) {
  const table = projects.map((p) => '  ' + p.slug + ': ' + JSON.stringify({ dir: p.dir || '.', steps: p.host, out: p.out || undefined, debugDir: p.debugDir || undefined, debugHint: p.debugHint || undefined, docker: p.box || undefined, dockerDebug: p.boxDebug || undefined, service: p.service || undefined, port: p.service ? p.port : undefined }, null, 2).replace(/\n/g, '\n  ') + ',').join('\n');
  const how = names.compile || names['docker:compile'] ? 'npm run ' + (names.compile || names['docker:compile']) : 'node ' + FILE + ' compile';
  return `#!/usr/bin/env node
// ${mark}
// Un solo comando para cada cosa, en cualquier sistema: ${how}
// Sin argumentos muestra todo lo que se puede hacer. Los comandos salen del CLAUDE.md; si cambian ahí:
//   node ~/.claude/tools/pipeline.js --write --local --force
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PROJECTS = {
${table}
};
const HELP = {
  setup: 'instala las dependencias',
  compile: 'compila, o verifica si el lenguaje no se compila',
  test: 'corre los tests',
  lint: 'revisa el código',
  debug: 'depura con la herramienta del lenguaje de cada proyecto',
  release: 'compila la versión para entregar',
  start: 'levanta el servicio (Ctrl-C lo corta)',
  'docker:compile': 'compila en un contenedor Linux y deja el resultado en ci/out/; el contenedor se cierra',
  'docker:test': 'corre los tests en ese contenedor; se cierra al terminar',
  'docker:debug': 'depura dentro de un contenedor; se cierra al salir del depurador',
  'docker:up': 'levanta el servicio en un contenedor y lo deja andando',
  'docker:logs': 'muestra qué hace el servicio (Ctrl-C deja de mirar)',
  'docker:down': 'baja el servicio',
};

const ROOT = path.join(__dirname, '..');
const WIN = process.platform === 'win32';
const INTERACTIVE = ['debug', 'start', 'docker:debug'];
const fail = (msg) => {
  console.error('ERROR: ' + msg);
  process.exit(2);
};

function has(program) {
  const ext = WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  return (process.env.PATH || '').split(path.delimiter).some((d) => d && ext.some((x) => fs.existsSync(path.join(d, program + x.toLowerCase())) || fs.existsSync(path.join(d, program + x))));
}

// Lo que cambia entre Windows y el resto: el mismo repo sirve para todos.
function native(cmd) {
  let c = cmd
    .replace(/(^|[\\s(&|;])(?:\\.\\/)?gradlew(?:\\.bat)?(?=\\s)/g, WIN ? '$1gradlew.bat' : '$1./gradlew')
    .replace(/(^|[\\s(&|;])(?:\\.\\/)?mvnw(?:\\.cmd)?(?=\\s)/g, WIN ? '$1mvnw.cmd' : '$1./mvnw');
  const py = /(^|[\\s(&|;])(python3?)(?=\\s)/.exec(c);
  if (py && !has(py[2])) {
    const other = py[2] === 'python' ? 'python3' : 'python';
    if (has(other)) c = c.replace(/(^|[\\s(&|;])python3?(?=\\s)/g, '$1' + other);
  }
  return c;
}

// Corre algo con la terminal conectada y espera. Con Ctrl-C decide el programa, no este lanzador.
function run(cmd, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args || [], { cwd, stdio: 'inherit', shell: !args, env: Object.assign({}, process.env, env) });
    const ignore = () => {};
    process.on('SIGINT', ignore);
    const term = () => child.kill('SIGTERM');
    process.on('SIGTERM', term);
    const end = (code) => {
      process.removeListener('SIGINT', ignore);
      process.removeListener('SIGTERM', term);
      resolve(code);
    };
    child.on('error', (e) => {
      console.error('ERROR: no se pudo correr ' + cmd + ' (' + e.code + ')');
      end(127);
    });
    child.on('exit', (code, sig) => end(code === null ? (sig === 'SIGINT' ? 130 : 1) : code));
  });
}

// Ejecutables de una carpeta de compilación, sin los de los tests ni los que usa CMake por dentro.
function programs(dir) {
  const out = [];
  const walk = (d, depth) => {
    for (const e of fs.existsSync(d) && depth < 6 ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!/^(CMakeFiles|_deps|tests?|meson-.*|deps|build|incremental|examples|\\..*|.*\\.dSYM|.*\\.p)$/.test(e.name)) walk(f, depth + 1);
      } else if (e.isFile() && (WIN ? /\\.exe$/i.test(e.name) : !/\\.(o|a|so|dylib|sh|cmake|py)(\\.|$)/.test(e.name) && fs.statSync(f).mode & 0o111)) out.push(f);
    }
  };
  walk(dir, 0);
  return out;
}

async function host(step, name, extra) {
  const p = PROJECTS[name];
  const cwd = path.join(ROOT, p.dir);
  const cmd = native(p.steps[step]);
  console.log('> ' + (p.dir === '.' ? '' : p.dir + ': ') + cmd);
  if (step === 'debug' && p.debugHint) console.log('  ' + p.debugHint);
  let code = await run(cmd, null, cwd);
  if (code !== 0) return code;
  if (step === 'release' && p.out) {
    const made = /^bin:(?!\\.$)/.test(p.out) ? programs(path.join(cwd, p.out.slice(4))).map((f) => path.relative(ROOT, f)) : [];
    console.log('Listo: ' + (made.join(', ') || path.join(p.dir, p.out.replace(/^bin:/, ''))));
  }
  if (step !== 'debug' || !p.debugDir) return 0;
  // Lenguajes que dejan un ejecutable (C, C++, Rust…): abrirlo en el depurador, si se sabe cuál es y hay uno.
  const list = programs(path.join(cwd, p.debugDir)).filter((f) => !extra.length || path.basename(f).replace(/\\.exe$/i, '') === extra[0]);
  const debuggers = [['rust-gdb', ['-q', '--args']], ['gdb', ['-q', '--args']], ['lldb', ['--']]];
  const d = debuggers.find(([x]) => has(x) && (x !== 'rust-gdb' || /cargo/.test(cmd)));
  const shown = list.map((f) => '  ' + path.relative(ROOT, f)).join('\\n');
  if (!list.length) return console.error(extra.length ? 'No encontré el programa ' + extra[0] : 'No hay ningún ejecutable en ' + p.debugDir + ' (¿es una biblioteca?)'), 1;
  if (!d || !process.stdin.isTTY) {
    console.log('Compilado con símbolos:\\n' + shown + (d ? '' : '\\nPara depurar en la terminal hace falta gdb o lldb; en un editor, abrir ese archivo.'));
    return 0;
  }
  if (list.length > 1) return console.log('Hay varios programas:\\n' + shown + '\\nElegir uno: node ci/run.cjs debug ' + name + ' <programa>'), 1;
  console.log('> ' + d[0] + ' ' + path.relative(ROOT, list[0]));
  code = await run(d[0], d[1].concat(list[0], extra.slice(1)), cwd);
  return code;
}

function engine() {
  const e = ['docker', 'podman'].find((x) => has(x) && spawnSync(x, ['info'], { stdio: 'ignore', timeout: 20000 }).status === 0);
  if (!e) fail('hace falta Docker (o Podman) instalado y andando. ¿Está abierto Docker Desktop?');
  return e;
}
function docker(step, names, args) {
  const compose = (file, a) => run(engine(), ['compose', '-f', path.join('ci', file)].concat(a), ROOT);
  if (step === 'docker:up') {
    return compose('services.yaml', ['up', '-d', '--force-recreate'].concat(names)).then((c) => {
      if (c === 0) names.forEach((n) => console.log(n + ': http://localhost:' + PROJECTS[n].port + ' (los primeros segundos puede estar compilando: docker:logs)'));
      return c;
    });
  }
  if (step === 'docker:debug') {
    const p = PROJECTS[names[0]];
    if (p.debugHint && !p.debugDir) console.log('  ' + p.debugHint);
    const env = ['INTERACTIVE=1', 'HOST=0.0.0.0'].concat(p.port ? 'PORT=' + p.port : [], args[0] ? 'DEBUG_PROGRAM=' + args[0] : []);
    return compose('compose.yaml', ['run', '--rm'].concat(env.flatMap((e) => ['-e', e]), p.dockerDebug.ports.flatMap((x) => ['-p', '127.0.0.1:' + x + ':' + x]), names[0], p.dockerDebug.steps));
  }
  if (step === 'docker:logs') return compose('services.yaml', ['logs', '-f', '--tail', '100'].concat(names));
  if (step === 'docker:down') return compose('services.yaml', args.length ? ['rm', '-sf'].concat(names) : ['down']);
  return names.reduce((prev, n) => prev.then((c) => c || compose('compose.yaml', ['run', '--rm', n].concat(step === 'docker:test' ? PROJECTS[n].docker : []))), Promise.resolve(0));
}

const can = (step, n) => {
  const p = PROJECTS[n];
  if (step === 'docker:compile') return !!p.docker;
  if (step === 'docker:debug') return !!p.dockerDebug;
  if (step === 'docker:test') return !!(p.docker && p.steps.test);
  return step.startsWith('docker:') ? !!p.service : !!p.steps[step];
};

async function main() {
  const [step, ...args] = process.argv.slice(2);
  const all = Object.keys(PROJECTS);
  if (!step || step === '--help' || step === '-h' || !HELP[step]) {
    if (step && !/^(--help|-h)$/.test(step)) console.error('No conozco "' + step + '".');
    console.log('Uso: node ci/run.cjs <paso>' + (all.length > 1 ? ' [proyecto]   proyectos: ' + all.join(' ') : '') + '\\n');
    for (const s of Object.keys(HELP)) if (all.some((n) => can(s, n))) console.log('  ' + s.padEnd(16) + HELP[s]);
    return step && !/^(--help|-h)$/.test(step) ? 2 : 0;
  }
  const picked = args.length && PROJECTS[args[0]] ? args.shift() : '';
  if (args.length && !/debug$/.test(step)) fail('no hay un proyecto "' + args[0] + '". Hay: ' + all.join(', '));
  const names = (picked ? [picked] : all).filter((n) => can(step, n));
  if (!names.length) fail((picked || 'este repo') + ' no tiene ' + step);
  if (names.length > 1 && INTERACTIVE.includes(step)) fail('elegir uno: node ci/run.cjs ' + step + ' <' + names.join('|') + '>');
  if (step.startsWith('docker:')) return docker(step, names, step === 'docker:debug' ? args : picked ? [picked] : []);
  // Si el comando del proyecto vuelve a llamar a este atajo, no terminaría nunca.
  const trail = (process.env.GDC_RUN_TRAIL || '').split(',').filter(Boolean);
  for (const n of names) if (trail.includes(n + ':' + step)) fail('"' + step + '" se llama a sí mismo: el comando de ' + n + ' en el CLAUDE.md no puede ser este atajo');
  process.env.GDC_RUN_TRAIL = trail.concat(names.map((n) => n + ':' + step)).join(',');
  for (const n of names) {
    const code = await host(step, n, args);
    if (code !== 0) return code;
  }
  return 0;
}

main().then((c) => {
  process.exitCode = c;
}, (e) => fail(e.message));
`;
}

module.exports = { checkScripts, FILE, PREFIX, isShortcuts, shortcuts, npm, script };
