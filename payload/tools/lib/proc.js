'use strict';
/*
 * proc.js — corre procesos con tope de tiempo, sin dejar hijos vivos. Multiplataforma.
 */
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

const WIN = process.platform === 'win32';
const live = new Set();

function kill(child) {
  try {
    if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL'); // el grupo entero: shell + tests
  } catch (e) { /* ya terminó */ }
}

// cmd: string (por shell) o array (sin shell). La salida va a `log` (archivo, se agrega al final): un hijo
// que quede vivo no cuelga la lectura. Devuelve { code, out }; code: número, 'timeout' o señal.
function run(cmd, { cwd, ms, log }) {
  return new Promise((resolve) => {
    const from = fs.existsSync(log) ? fs.statSync(log).size : 0;
    const fd = fs.openSync(log, 'a');
    const env = Object.assign({}, process.env, { NO_COLOR: '1' });
    delete env.FORCE_COLOR;
    const opts = { cwd, env, stdio: ['ignore', fd, fd], windowsHide: true, detached: !WIN };
    const child = Array.isArray(cmd) ? spawn(cmd[0], cmd.slice(1), opts) : spawn(cmd, Object.assign({ shell: true }, opts));
    live.add(child);
    let late = false;
    let ended = false;
    const timer = setTimeout(() => {
      late = true;
      kill(child);
    }, Math.max(1000, ms));
    const end = (code, err) => {
      if (ended) return;
      ended = true;
      live.delete(child);
      clearTimeout(timer);
      fs.closeSync(fd);
      const out = fs.readFileSync(log).slice(from).toString('utf8');
      resolve({ code: late ? 'timeout' : code, out: err ? out + '\n' + err.message : out });
    };
    child.on('error', (e) => end(127, e));
    child.on('exit', (code, sig) => end(code === null ? sig : code));
  });
}

// Si cortan la corrida (Esc, tope del Bash de Claude Code), no dejar procesos andando.
function killOnSignal() {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      live.forEach(kill);
      process.exit(1);
    });
  }
}

module.exports = { run, killOnSignal };
