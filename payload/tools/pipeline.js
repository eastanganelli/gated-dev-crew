#!/usr/bin/env node
/*
 * pipeline.js — arma, revisa y corre los pipelines del proyecto: en tu máquina (Docker Compose), GitHub Actions,
 * GitLab CI y Azure Pipelines, siempre en contenedores cuando se puede.
 *
 *   node pipeline.js                          muestra qué armaría, sin escribir nada
 *   node pipeline.js --write --local          crea ci/run.cjs y sus atajos: npm run compile, test, debug, release…
 *                                             Un proyecto Node conserva sus scripts: los atajos van con local:
 *                                             y ci/compose.yaml: compila en un contenedor Linux y devuelve el
 *                                             resultado a tu máquina, en ci/out/. Después solo hace falta Docker.
 *                                             Ese contenedor se cierra al terminar. Si project_type es webapp,
 *                                             webapi o webservice, crea también ci/services.yaml, que queda andando
 *   node pipeline.js --write --github         crea ci/ci.sh y el archivo de esa plataforma
 *                    --gitlab --azure         (varias a la vez; sin ninguna: las que ya usa el proyecto)
 *        --image <proyecto>=<imagen>          elige la imagen · --out <proyecto>=<archivos>: lo que entrega
 *        --port <proyecto>=<puerto>           en el que escucha un servicio
 *        --force                              actualiza los archivos generados por esta tool
 *   node pipeline.js --script "docker:debug=<comando>"   crea o cambia lo que ejecuta "npm run docker:debug"
 *                                             (sin comando, lo borra; se puede repetir). Lo cambiado se conserva al
 *                                             regenerar. No toca los scripts propios de un proyecto Node
 *   node pipeline.js --check [archivo…]       revisa seguridad, versiones sin fijar y diferencias con el CLAUDE.md
 *   node pipeline.js --run [proyecto] [paso…] corre la CI en tu máquina, en el mismo contenedor que la nube
 *        --timeout <segundos>                 tope de la corrida (default 540)
 *
 * Los comandos salen del CLAUDE.md (init.js). Todas las plataformas llaman a ci/ci.sh, así que lo que pasa en
 * tu máquina es lo que pasa en la nube. --run trabaja sobre una copia, sin tocar tu carpeta: como en la nube,
 * no ve los archivos ignorados por git. Los entregables de "release" quedan en ci/out/.
 * Nunca pisa un archivo que no haya creado esta tool. Nunca publica ni despliega nada.
 *
 * Exit: 0 ok · 1 hallazgos o falla · 2 error.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const P = require('./lib/project');
const D = require('./lib/detect');
const V = require('./lib/verify');
const Y = require('./lib/pipeline');
const R = require('./lib/runner');
const { run, killOnSignal } = require('./lib/proc');

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const print = (s) => process.stdout.write(s + '\n');
const WITH_VALUE = ['--image', '--out', '--port', '--timeout', '--script'];
const KNOWN = ['--write', '--force', '--check', '--run', '--github', '--gitlab', '--azure', '--local', '--help', '-h'].concat(WITH_VALUE);
const rest = args.filter((a, i) => !a.startsWith('-') && !WITH_VALUE.includes(args[i - 1]));
const pairs = (flag) => {
  const out = {};
  args.forEach((a, i) => {
    if (a !== flag) return;
    const m = /^([^=]+)=(.+)$/.exec(args[i + 1] || '');
    if (!m) throw new Error(flag + ' espera <proyecto>=<valor>');
    out[m[1].replace(/\\/g, '/').replace(/\/+$/, '')] = m[2].trim();
  });
  return out;
};

// glibc de esta máquina: 35 = 2.35. 0 fuera de Linux: ahí un binario de Linux no corre de ningún modo.
function hostGlibc() {
  if (process.platform !== 'linux') return 0;
  try {
    return parseInt(process.report.getReport().header.glibcVersionRuntime.split('.')[1], 10) || 0;
  } catch (e) {
    return 0; // Alpine y otros sin glibc
  }
}

function load(root, cfg) {
  const image = pairs('--image');
  const out = pairs('--out');
  const port = pairs('--port');
  const p = Y.plan(root, cfg, { image, out, port, glibc: chosen(root).includes('local') ? hostGlibc() : 0 });
  if (!p.projects.length) throw new Error('el CLAUDE.md no tiene comandos que correr. Primero: init.js (o /gdc-init)' + (p.notes.length ? '. ' + p.notes.join('. ') : ''));
  for (const k of Object.keys(image).concat(Object.keys(out), Object.keys(port))) if (!p.projects.some((x) => x.slug === k || (x.dir || '.') === k)) throw new Error('no hay un proyecto ' + k + '; hay: ' + p.projects.map((x) => x.slug).join(', '));
  return p;
}
const chosen = (root) => {
  const t = Object.keys(Y.FILES).filter((x) => has('--' + x));
  return t.length ? t : Y.targetsOf(root);
};
const group = (title, rows) => rows.length && print(title + '\n' + rows.map((r) => '  ' + r).join('\n'));

function show(root, cfg) {
  const p = load(root, cfg);
  const targets = chosen(root);
  group('PROYECTOS:', p.projects.map((x) => x.slug + ' (' + (x.dir || 'raíz') + (x.stack ? ', ' + x.stack : '') + ') — ' + (x.runner !== 'linux' ? 'máquina ' + x.runner : x.image || 'sin imagen') + ' — ' + Y.main(x).join(' ') + (x.steps.release ? ' · release' + (x.out ? ' → ' + x.out.replace(/^bin:/, 'binarios de ') : '') : '') + (Y.isService(x) ? ' · servicio en el puerto ' + x.port : '')));
  const where = (t) => (t === 'gitlab' ? p.projects.filter((x) => x.runner !== 'linux') : []).map((x) => x.slug + ' queda fuera de GitLab: sus máquinas ' + x.runner + ' dependen del plan; sumarlo a mano');
  group('FALTA SABER:', p.ask.map(([s, why]) => s + ': ' + why + ' (--image ' + s + '=<imagen>)').concat(p.projects.filter((x) => P.SERVICES.includes(x.type) && !Y.isService(x) && x.image).map((x) => x.slug + ': es ' + x.type + ' y no sé ' + (x.steps.start ? 'en qué puerto escucha (--port ' + x.slug + '=<puerto>)' : 'cómo se levanta (start_cmd en el CLAUDE.md, con init.js)')), P.unknown(cfg).includes('project_type') ? ['project_type: sin eso no sé si es un servicio; por ahora todo compila y se cierra (init.js)'] : [], targets.length ? [] : ['plataforma: --local (tu máquina), --github, --gitlab o --azure']));
  const here = !targets.includes('local') ? [] : p.projects.filter((x) => x.runner !== 'linux').map((x) => x.slug + ' queda fuera del pipeline local: no compila en un contenedor Linux')
    .concat(process.platform !== 'linux' && p.projects.some((x) => x.native) ? ['el resultado es un binario de Linux: no corre en este sistema. Para uno de Windows hay que compilar cruzado (MinGW); pedírselo a devops'] : []);
  group('NOTAS:', p.notes.concat(targets.flatMap(where), here));
  return { p, targets };
}

// Una imagen que falta solo frena si alguna plataforma elegida no puede ir sin contenedor.
const blocked = (p, targets) => p.ask.filter(([s]) => {
  const x = p.projects.find((z) => z.slug === s);
  // En la máquina se trabaja igual sin contenedor: para local no frena.
  if (targets.every((t) => t === 'local')) return false;
  return !x.vm || targets.every((t) => t === 'gitlab' || t === 'local');
});

function write(root, cfg) {
  const { p, targets } = show(root, cfg);
  if (!targets.length) return 1;
  if (blocked(p, targets).length) {
    print('SIGUE: elegir la imagen que falta con --image');
    return 1;
  }
  const files = Y.render(root, p.projects, targets);
  const rows = [];
  let differ = 0;
  for (const [f, txt] of Object.entries(files)) {
    const abs = path.join(root, f);
    const cur = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    const mine = cur !== null && (cur.includes(Y.MARK) || f === 'ci/.gitignore' || f === 'ci/.gitattributes');
    if (cur === txt) continue;
    if (cur !== null && !(mine && has('--force'))) {
      differ++;
      rows.push(f + ': ' + (mine ? 'cambió; --force lo actualiza (se pierde lo editado a mano)' : 'ya existe y no lo hizo esta tool: no lo toco. Sumarle: sh ci/ci.sh <proyecto>'));
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, txt);
    rows.push(f + (cur === null ? ': creado' : ': actualizado'));
  }
  const l = targets.includes('local') && Y.launcher(root, p.projects);
  const notes = l ? l.npm.notes.slice() : [];
  if (l && l.npm.text !== null) {
    const f = path.join(root, 'package.json');
    const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    if (cur !== l.npm.text) {
      fs.writeFileSync(f, l.npm.text);
      rows.push('package.json: ' + (cur === null ? 'creado, solo con los atajos' : l.npm.node ? 'sumé los atajos local:…, sin tocar tus scripts' : 'actualizado'));
    }
  }
  if (l) for (const x of p.projects.filter((z) => z.noDebug)) notes.push(x.slug + ': no sé cómo se depura' + (x.stack ? ' (' + x.stack + ')' : '') + ', así que no hay atajo debug. init.js --set "debug_cmd' + (x.dir ? '[' + x.dir + ']' : '') + '=…", o none si no hace falta');
  if (l && !p.projects.some((x) => x.image && x.runner === 'linux')) notes.push('sin contenedor: falta la imagen o no compila en Linux. Los atajos usan lo que tenés instalado');
  group('ARCHIVOS:', rows.length ? rows : ['sin cambios']);
  group('NOTAS:', notes);
  if (l) {
    const names = Object.entries(l.npm.names);
    group('ATAJOS:', names.length ? names.map(([, n]) => 'npm run ' + n) : ['node ci/run.cjs   (muestra los pasos)']);
  }
  print('SIGUE: ' + (differ ? 'resolver los archivos que no toqué; ' : '') + 'pipeline.js --check, y ' + (l ? (l.npm.names.compile ? 'npm run ' + l.npm.names.compile : 'node ci/run.cjs') : 'pipeline.js --run para probarlo en tu máquina'));
  return 0;
}

// ------------------------------------------------------------------ --script
function setScripts(root) {
  const f = path.join(root, 'package.json');
  if (!fs.existsSync(f)) throw new Error('no hay package.json. Primero: pipeline.js --write --local');
  const raw = fs.readFileSync(f, 'utf8');
  const json = JSON.parse(raw.replace(/^\uFEFF/, ''));
  const scripts = Object.assign({}, json.scripts);
  const done = [];
  args.forEach((a, i) => {
    if (a !== '--script') return;
    const m = /^([\w:.-]+)=([^\r\n]*)$/.exec(args[i + 1] || '');
    if (!m) throw new Error('--script espera "nombre=comando"');
    if (m[2].trim()) scripts[m[1]] = m[2].trim();
    else delete scripts[m[1]];
    done.push(m[1]);
  });
  const pad = (/^([ \t]+)"/m.exec(raw) || [, '  '])[1];
  const eol = /\r\n/.test(raw) ? '\r\n' : '\n';
  const next = (raw.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(Object.assign({}, json, { scripts }), null, pad).replace(/\n/g, eol) + (/\n$/.test(raw) ? eol : '');
  const bad = R.checkScripts(raw, next, Y.MARK);
  if (bad) throw new Error(bad);
  fs.writeFileSync(f, next);
  done.forEach((n) => print(scripts[n] === undefined ? 'borrado: ' + n : 'npm run ' + n + '  →  ' + scripts[n]));
  return 0;
}

// ------------------------------------------------------------------ --check
const tool = (name) => ['', '.exe', '.cmd'].map((x) => path.join(__dirname, 'bin', name + x)).find((f) => fs.existsSync(f)) || (D.have(name) ? name : '');
function external(root, files) {
  const lines = [];
  const skip = [];
  const pick = (k) => files.filter((f) => Y.kindOf(f) === k);
  const runs = [
    ['actionlint', pick('github'), ['-no-color', '-oneline'], true],
    ['hadolint', pick('docker'), ['--no-color'], false],
  ];
  for (const [name, list, opts, wanted] of runs) {
    if (!list.length) continue;
    const exe = tool(name);
    if (!exe) {
      if (wanted) skip.push(name + ' no está instalado: la sintaxis de los workflows queda sin controlar (ensure-tools.js ' + name + ')');
      continue;
    }
    const r = spawnSync(exe, opts.concat(list), { cwd: root, encoding: 'utf8', windowsHide: true, shell: /\.cmd$/.test(exe) });
    if (r.status === 0) continue;
    const out = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.status === 1 && out.length) lines.push(...out.map((l) => [name === 'actionlint' || / error:/.test(l) ? 'ERROR' : 'AVISO', name, l]));
    else skip.push(name + ' no corrió bien (exit ' + r.status + ')');
  }
  if (pick('gitlab').length) skip.push('GitLab: la sintaxis completa solo la valida GitLab (Build → Pipeline editor → Validate)');
  if (pick('azure').length) skip.push('Azure: la sintaxis completa solo la valida Azure (editor del pipeline → Validate)');
  return { lines, skip };
}

function check(root, cfg) {
  const all = rest.length ? rest.map((f) => P.toRel(root, path.resolve(f))) : tracked(root);
  const files = all.filter((f) => Y.kindOf(f) && fs.existsSync(path.join(root, f)));
  const found = [];
  for (const f of files) {
    const dir = path.dirname(path.join(root, f));
    const near = (n) => fs.existsSync(path.join(root, n)) || fs.existsSync(path.join(dir, n)) || fs.existsSync(path.join(root, f + n));
    for (const [lvl, n, msg] of Y.rules(Y.kindOf(f), fs.readFileSync(path.join(root, f), 'utf8'), near)) found.push([lvl, f + ':' + n, msg]);
  }
  const ext = external(root, files);
  found.push(...Y.drift(root, cfg), ...ext.lines);
  const bad = found.filter(([l]) => l === 'ERROR');
  if (!files.length && !fs.existsSync(path.join(root, 'ci/ci.sh'))) {
    print('No hay pipelines ni contenedores que revisar.');
    return 0;
  }
  bad.concat(found.filter(([l]) => l !== 'ERROR')).slice(0, 40).forEach(([l, at, msg]) => print(l + ' ' + at + ' ' + msg));
  ext.skip.forEach((s) => print('SALTADO ' + s));
  print((bad.length ? 'FAIL' : 'OK') + ' — ' + files.length + (files.length === 1 ? ' archivo' : ' archivos') + ', ' + bad.length + (bad.length === 1 ? ' error' : ' errores') + ', ' + (found.length - bad.length) + (found.length - bad.length === 1 ? ' aviso' : ' avisos'));
  return bad.length ? 1 : 0;
}

// ------------------------------------------------------------------ --run
const tracked = Y.files;
function copyTree(root, dest) {
  for (const f of tracked(root)) {
    const from = path.join(root, f);
    const to = path.join(dest, f);
    let st;
    try { st = fs.lstatSync(from); } catch (e) { continue; } // borrado sin commitear
    if (st.isDirectory()) continue; // submódulo sin bajar
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
    else fs.copyFileSync(from, to);
  }
}

async function local(root) {
  const known = Y.header(root);
  if (!Object.keys(known).length) throw new Error('falta ci/ci.sh. Primero: pipeline.js --write');
  const sel = rest.filter((a) => known[a]);
  const steps = rest.filter((a) => !known[a]);
  const odd = steps.find((s) => !Y.ORDER.concat('release').includes(s));
  if (odd) throw new Error('no conozco ' + odd + '. Proyectos: ' + Object.keys(known).join(' ') + '. Pasos: ' + Y.ORDER.join(' ') + ' release');
  const engine = ['docker', 'podman'].find((e) => D.have(e) && spawnSync(e, ['info'], { stdio: 'ignore', windowsHide: true, timeout: 20000 }).status === 0);
  if (!engine) throw new Error('hace falta Docker o Podman, instalado y andando. Sin contenedor: sh ci/ci.sh');
  const i = args.indexOf('--timeout');
  const secs = i >= 0 ? parseInt(args[i + 1], 10) : 540;
  if (!(secs > 0)) throw new Error('--timeout espera segundos');
  const deadline = Date.now() + secs * 1000;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gdc-ci-'));
  const src = path.join(tmp, 'src');
  const log = path.join(os.tmpdir(), 'gdc-ci-' + path.basename(root).replace(/[^\w.-]/g, '_') + '.log');
  fs.writeFileSync(log, '');
  fs.mkdirSync(src);
  copyTree(root, src);
  const x = (a) => spawnSync(engine, a, { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const volume = 'gdc-ci-' + crypto.createHash('sha1').update(root).digest('hex').slice(0, 12);
  const alive = new Set();
  const clean = () => {
    alive.forEach((id) => x(['rm', '-f', id]));
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  ['SIGINT', 'SIGTERM', 'SIGHUP'].forEach((s) => process.on(s, () => { clean(); process.exit(1); }));
  let bad = 0;
  try {
    for (const p of sel.length ? sel.map((s) => known[s]) : Object.values(known)) {
      if (p.runner !== 'linux' || !p.image) {
        print('SALTADO ' + p.slug + ': ' + (p.runner !== 'linux' ? 'necesita una máquina ' + p.runner : 'sin imagen (--write --image ' + p.slug + '=<imagen>)'));
        continue;
      }
      const t0 = Date.now();
      const name = 'gdc-ci-' + process.pid + '-' + p.slug;
      alive.add(name);
      // Se copia en vez de montar la carpeta: no deja archivos de root ni binarios de Linux en tu proyecto.
      let r = await run([engine, 'create', '--name', name, '--user', '0', '-w', '/w', '-e', 'CI=true', '-v', volume + ':/w/ci/.cache', '--entrypoint', 'sh', p.image, 'ci/ci.sh', p.slug].concat(steps), { cwd: tmp, log, ms: deadline - Date.now() });
      if (r.code === 0) {
        const cp = x(['cp', src + '/.', name + ':/w']);
        r = cp.status === 0 ? await run([engine, 'start', '-a', name], { cwd: tmp, log, ms: deadline - Date.now() }) : { code: cp.status, out: cp.stderr };
      }
      const took = Math.round((Date.now() - t0) / 1000) + 's';
      if (r.code === 0) {
        print('ok     ' + p.slug + ' ' + took + ' (' + p.image + ')');
        if (steps.includes('release') && p.out) {
          fs.mkdirSync(path.join(root, 'ci/out'), { recursive: true });
          fs.rmSync(path.join(root, 'ci/out', p.slug), { recursive: true, force: true });
          if (x(['cp', name + ':/w/ci/out/' + p.slug, path.join(root, 'ci/out')]).status === 0) print('       entregable en ci/out/' + p.slug);
        }
      } else {
        bad++;
        const at = (r.out.match(/^== \w+: (\w+)/gm) || []).pop();
        print('FALLA  ' + p.slug + (at ? ' en ' + at.split(': ')[1] : ' al crear el contenedor') + ' (' + (r.code === 'timeout' ? 'pasó los ' + secs + ' s: --timeout' : 'exit ' + r.code) + ')\n' + V.digest(r.out, 30).replace(/^/gm, '       ') + '\n       log: ' + log);
      }
      x(['rm', '-f', name]);
      alive.delete(name);
    }
  } finally {
    clean();
  }
  return bad ? 1 : 0;
}

async function main() {
  if (has('--help') || has('-h')) {
    print(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\n?/, '').replace(/^ \* ?/gm, ''));
    return 0;
  }
  const odd = args.find((a) => a.startsWith('-') && !KNOWN.includes(a));
  if (odd) throw new Error('opción desconocida: ' + odd + ' (--help)');
  const root = P.projectRoot(process.cwd());
  const cfg = P.loadConfig(root);
  if (has('--run')) return local(root);
  if (has('--script')) return setScripts(root);
  if (has('--check')) return check(root, cfg);
  if (has('--write')) return write(root, cfg);
  const { targets } = show(root, cfg);
  print('SIGUE: pipeline.js --write' + (targets.length ? targets.map((t) => ' --' + t).join('') : ' con la plataforma'));
  return 0;
}

killOnSignal();
main().then((c) => {
  process.exitCode = c;
}, (e) => {
  process.stderr.write('ERROR: ' + e.message + '\n');
  process.exitCode = 2;
});
