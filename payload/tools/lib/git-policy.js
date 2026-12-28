'use strict';
/*
 * git-policy.js — decide si un comando de shell puede tocar el repositorio.
 *
 * Git directo es solo de lectura para los agentes, con cualquier commit_policy. Los commits pasan por
 * tools/commit.js (orquestador), que decide si van como el agente o necesitan el OK del humano.
 * Push, merge, rebase, reset, tag, stash, checkout/switch/restore, clean, amend, --no-verify, cambios
 * de identidad y gh pr/release: siempre del humano.
 *
 * El análisis separa ; && || | & saltos de línea, $(…), `…`, <(…), y entra en bash -c, sh -c,
 * pwsh -Command, cmd /c, eval, env, xargs, sudo, etc. Es lista blanca: un subcomando de git
 * que no conoce, se bloquea.
 */

const READ_ONLY = new Set([
  'status', 'diff', 'log', 'show', 'blame', 'annotate', 'ls-files', 'ls-tree', 'ls-remote', 'rev-parse',
  'rev-list', 'describe', 'grep', 'shortlog', 'cat-file', 'diff-tree', 'diff-index', 'diff-files',
  'merge-base', 'name-rev', 'for-each-ref', 'show-ref', 'check-ignore', 'check-attr', 'version', 'help',
  'whatchanged', 'range-diff', 'count-objects', 'verify-commit', 'verify-tag', 'var', 'fetch', 'show-branch',
  'cherry', 'reflog', 'check-ref-format', 'get-tar-commit-id', 'difftool',
]);
// difftool abre una herramienta externa pero no modifica nada; reflog: solo "show"/"list" (ver abajo).

const SAFE_C = /^(core\.quotepath|color\.[\w.]+|i18n\.[\w.]+|core\.safecrlf|core\.autocrlf|diff\.noprefix|log\.showsignature|advice\.[\w.]+)=/i;
const SAFE_GIT_ENV = /^(GIT_PAGER=(cat)?|GIT_TERMINAL_PROMPT=0|GIT_OPTIONAL_LOCKS=0|GIT_FLUSH=\d)$/;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'ash', 'busybox', 'wsl', 'pwsh', 'powershell', 'cmd']);
const PREFIX = new Set(['env', 'command', 'builtin', 'exec', 'nohup', 'time', 'sudo', 'doas', 'nice', 'ionice', 'stdbuf', 'unbuffer', 'xargs', 'timeout', 'npx', 'call', 'start']);
const INLINE = { node: ['-e', '--eval', '-p', '--print'], python: ['-c'], python3: ['-c'], py: ['-c'], perl: ['-e', '-E'], ruby: ['-e'], php: ['-r'], deno: ['eval'], bun: ['-e', '--eval'] };
const GIT_WRITE_HINT = /\bgit(?:\.exe)?['"]?\s[^\n]*?\b(commit|push|add|reset|rebase|merge|tag|stash|checkout|switch|restore|clean|cherry-pick|revert|am|apply|rm|mv|update-ref|commit-tree|config|pull|branch|gc|prune)\b/i;

// ------------------------------------------------------------------ tokenizador
// Devuelve { segments: [[token]], subs: [string] } — subs = contenido de $(…), `…`, <(…).
function tokenize(cmd) {
  const s = String(cmd || '');
  const segments = [];
  const subs = [];
  let cur = [];
  let tok = '';
  let has = false;
  const push = () => {
    if (has) cur.push(tok);
    tok = '';
    has = false;
  };
  const end = () => {
    push();
    if (cur.length) segments.push(cur);
    cur = [];
  };
  const grab = (i, open, close) => {
    // i apunta al primer char después de open; devuelve [contenido, índice del close]
    let depth = 1;
    let j = i;
    let q = null;
    for (; j < s.length; j++) {
      const c = s[j];
      if (q) {
        if (c === q) q = null;
        else if (c === '\\' && q === '"') j++;
        continue;
      }
      if (c === "'" || c === '"') q = c;
      else if (c === '\\') j++;
      else if (open && s.startsWith(open, j)) depth++;
      else if (c === close && --depth === 0) break;
    }
    return [s.slice(i, j), j];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      tok += s.slice(i + 1, j < 0 ? s.length : j);
      has = true;
      i = j < 0 ? s.length : j;
    } else if (c === '"') {
      i++;
      for (; i < s.length && s[i] !== '"'; i++) {
        // Entre comillas dobles, la barra solo escapa esto: "C:\\Users" es una ruta de Windows.
        if (s[i] === '\\' && i + 1 < s.length && '"\\$`\n'.includes(s[i + 1])) tok += s[++i];
        else if (s[i] === '$' && s[i + 1] === '(') {
          const [inner, j] = grab(i + 2, '(', ')');
          subs.push(inner);
          tok += '$SUB';
          i = j;
        } else if (s[i] === '`') {
          const j = s.indexOf('`', i + 1);
          subs.push(s.slice(i + 1, j < 0 ? s.length : j));
          tok += '$SUB';
          i = j < 0 ? s.length : j;
        } else tok += s[i];
      }
      has = true;
    } else if (c === '\\' && i + 1 < s.length && s[i + 1] !== '\n') {
      tok += s[++i];
      has = true;
    } else if ((c === '$' || c === '<' || c === '>') && s[i + 1] === '(') {
      const [inner, j] = grab(i + 2, '(', ')');
      subs.push(inner);
      tok += '$SUB';
      has = true;
      i = j;
    } else if (c === '`') {
      const j = s.indexOf('`', i + 1);
      subs.push(s.slice(i + 1, j < 0 ? s.length : j));
      tok += '$SUB';
      has = true;
      i = j < 0 ? s.length : j;
    } else if (c === ';' || c === '|' || c === '&' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '{' || c === '}') {
      end();
    } else if (c === ' ' || c === '\t') {
      push();
    } else if (c === '#' && !has && (i === 0 || /\s/.test(s[i - 1]))) {
      const j = s.indexOf('\n', i);
      i = j < 0 ? s.length : j - 1;
    } else {
      tok += c;
      has = true;
    }
  }
  end();
  return { segments, subs };
}

const base = (t) => String(t || '').replace(/\\/g, '/').split('/').pop().replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
const isAssign = (t) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(t);

// ------------------------------------------------------------------ git
function checkGit(args, ctx, envAssigns) {
  const deny = (why) => ({ ok: false, reason: why });
  for (const e of envAssigns) {
    if (/^GIT_/i.test(e) && !SAFE_GIT_ENV.test(e)) return deny('variable ' + e.split('=')[0] + ' en un comando git');
  }
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-C' || a === '--namespace') { i++; continue; }
    if (a === '-c' || a === '--config-env') {
      const v = args[++i] || '';
      if (a === '--config-env' || !SAFE_C.test(v)) return deny('git -c ' + v.split('=')[0] + ' no permitido');
      continue;
    }
    if (/^--config-env=/.test(a)) return deny('git --config-env no permitido');
    if (/^-c./.test(a) && !a.startsWith('--')) {
      if (!SAFE_C.test(a.slice(2))) return deny('git -c no permitido');
      continue;
    }
    if (/^--(git-dir|work-tree|exec-path)/.test(a)) return deny(a.split('=')[0] + ' no permitido');
    if (a.startsWith('-')) continue; // --no-pager, -p, -P, --bare, --literal-pathspecs…
    break;
  }
  const sub = (args[i] || '').toLowerCase();
  const rest = args.slice(i + 1);
  if (!sub) return { ok: true };
  if (READ_ONLY.has(sub)) {
    if (sub === 'reflog' && rest[0] && !/^(show|list|exists)$/.test(rest[0]) && !rest[0].startsWith('-')) return deny('git reflog ' + rest[0]);
    if (sub === 'reflog' && /^(expire|delete)$/.test(rest[0] || '')) return deny('git reflog ' + rest[0]);
    return { ok: true };
  }
  const has = (...f) => rest.some((a) => f.includes(a) || f.some((x) => x.startsWith('--') && a.startsWith(x + '=')));
  const positional = rest.filter((a) => !a.startsWith('-'));
  switch (sub) {
    case 'branch':
      if (has('-d', '-D', '-m', '-M', '-c', '-C', '-f', '--delete', '--move', '--copy', '--force', '--set-upstream-to', '-u', '--unset-upstream', '--edit-description', '--track', '-t')) break;
      if (positional.length && !has('--list', '-l', '--contains', '--merged', '--no-merged', '--points-at')) break;
      return { ok: true };
    case 'tag':
      if (!rest.length || has('-l', '--list', '-v', '--verify', '--contains', '--points-at', '--merged', '--no-merged')) {
        if (!has('-d', '--delete', '-a', '-s', '-f', '--force', '-m', '-F')) return { ok: true };
      }
      break;
    case 'remote':
      if (!rest.length || (rest.length === 1 && rest[0] === '-v') || /^(show|get-url)$/.test(rest[0] || '')) return { ok: true };
      break;
    case 'config':
      if (has('--get', '--get-all', '--get-regexp', '--get-urlmatch', '--list', '-l', '--show-origin', '--show-scope') &&
          !has('--add', '--unset', '--unset-all', '--replace-all', '--rename-section', '--remove-section', '-e', '--edit')) return { ok: true };
      if (positional.length === 1 && !has('--add', '--unset', '--unset-all', '-e', '--edit')) return { ok: true };
      break;
    case 'stash':
      if (/^(list|show)$/.test(rest[0] || '')) return { ok: true };
      break;
    case 'worktree':
      if ((rest[0] || '') === 'list') return { ok: true };
      break;
    case 'notes':
      if (/^(list|show)$/.test(rest[0] || '')) return { ok: true };
      break;
    case 'symbolic-ref':
      if (positional.length <= 1 && !has('-d', '--delete', '-m')) return { ok: true };
      break;
    case 'add':
    case 'commit':
      return deny('git ' + sub + ' directo no permitido');
    default:
      break;
  }
  return deny('git ' + sub + ' (solo lo hace el humano)');
}

function checkGh(args) {
  const [a, b] = [(args[0] || '').toLowerCase(), (args[1] || '').toLowerCase()];
  const ro = {
    pr: ['view', 'list', 'diff', 'checks', 'status'],
    issue: ['view', 'list', 'status'],
    run: ['view', 'list'],
    repo: ['view'],
    release: ['view', 'list'],
    workflow: ['view', 'list'],
    auth: ['status'],
  };
  if (a === 'api') {
    const bad = args.some((x, i) => /^(-f|-F|--field|--raw-field|--input)$/.test(x) || /^(--field|--raw-field|--input)=/.test(x) ||
      ((x === '-X' || x === '--method') && !/^get$/i.test(args[i + 1] || '')) || /^--method=(?!get$)/i.test(x) || /^-X(?!GET$)./i.test(x));
    return bad ? { ok: false, reason: 'gh api con escritura' } : { ok: true };
  }
  if (!a || a === '--version' || a === 'version' || a === 'help' || a === '--help') return { ok: true };
  if (ro[a] && ro[a].includes(b)) return { ok: true };
  return { ok: false, reason: 'gh ' + a + (b ? ' ' + b : '') + ' (solo lo hace el humano)' };
}

// ------------------------------------------------------------------ comando completo
function check(cmd, ctx, depth) {
  ctx = ctx || {};
  depth = depth || 0;
  if (depth > 6) return { ok: false, reason: 'anidamiento de shell demasiado profundo' };
  const { segments, subs } = tokenize(cmd);
  for (const s of subs) {
    const r = check(s, ctx, depth + 1);
    if (!r.ok) return r;
  }
  for (const seg of segments) {
    const r = checkSegment(seg, ctx, depth);
    if (!r.ok) return r;
  }
  return { ok: true };
}

function checkSegment(seg, ctx, depth) {
  let toks = seg.slice();
  const envAssigns = [];
  for (let guard = 0; guard < 20 && toks.length; guard++) {
    const t = toks[0];
    if (isAssign(t)) { envAssigns.push(t); toks.shift(); continue; }
    const b = base(t);
    if (b === '&' || b === '.' || b === 'source') {
      toks.shift();
      continue;
    }
    if (PREFIX.has(b)) {
      toks.shift();
      // opciones del prefijo (env -i, timeout 10, xargs -0 -n1, sudo -u x)
      while (toks.length && (toks[0].startsWith('-') || (b === 'timeout' && /^\d/.test(toks[0])))) {
        const o = toks.shift();
        if ((b === 'sudo' || b === 'xargs' || b === 'doas') && /^-[ugnIsLPdE]$/.test(o)) toks.shift();
      }
      continue;
    }
    if (b === 'eval' || b === 'iex' || b === 'invoke-expression') {
      return check(toks.slice(1).join(' '), ctx, depth + 1);
    }
    if (SHELLS.has(b)) {
      if ((b === 'pwsh' || b === 'powershell') && toks.some((x, k) => k > 0 && /^-(e|ec|en|enc|encodedcommand|encodedc\w*)$/i.test(x))) {
        return { ok: false, reason: 'comando codificado (-EncodedCommand) no permitido' };
      }
      const i = toks.findIndex((x, k) => k > 0 && /^(-c|-lc|-ic|-xc|-ec|-command|\/c|\/k|\/r)$/i.test(x));
      if (i > 0) return check(toks.slice(i + 1).join(' '), ctx, depth + 1);
      if (b === 'wsl' || b === 'busybox') { toks.shift(); continue; }
      return { ok: true }; // shell sin -c: corre un script (lo cubre el hook de git del proyecto)
    }
    if (b === 'start-process' || b === 'saps') {
      const joined = toks.slice(1).join(' ');
      if (/\b(git|gh)\b/i.test(joined)) return { ok: false, reason: 'Start-Process con git/gh no permitido' };
      return { ok: true };
    }
    if (INLINE[b]) {
      const i = toks.findIndex((x, k) => k > 0 && INLINE[b].includes(x));
      if (i > 0 && GIT_WRITE_HINT.test(toks.slice(i + 1).join(' '))) return { ok: false, reason: b + ' ' + toks[i] + ' ejecutando git de escritura' };
      return { ok: true };
    }
    break;
  }
  if (!toks.length) return { ok: true };
  const b = base(toks[0]);
  if (b === 'git') return checkGit(toks.slice(1), ctx, envAssigns);
  if (/^git-/.test(b)) return checkGit([b.slice(4)].concat(toks.slice(1)), ctx, envAssigns);
  if (b === 'gh') return checkGh(toks.slice(1));
  if (/^\$/.test(toks[0]) && GIT_WRITE_HINT.test('git ' + toks.slice(1).join(' '))) {
    return { ok: false, reason: 'programa en variable (' + toks[0] + ') con argumentos de git de escritura' };
  }
  return { ok: true };
}

module.exports = { check, tokenize };
