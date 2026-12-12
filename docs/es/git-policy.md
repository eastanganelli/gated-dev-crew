# Política de git: los commits son del desarrollador

[English](../en/git-policy.md) · **Español** · [Índice](README.md)

Por defecto ningún agente hace staging, commit ni push. Cada proyecto elige su política con `commit_policy` en su `CLAUDE.md` (o en `.gdc/config.json`).

## Políticas

| Política | Subagentes | Orquestador (`tech-leader` o `/pipeline`) |
|---|---|---|
| `human-only` (default) | Git de lectura | Git de lectura. Al cerrar un task escribe `COMMIT T-00N: <mensaje> — archivos: …` en "Para el humano" de `.gdc/plan.md` |
| `agent-as-dev` | Git de lectura | `git add <rutas del plan>` y `git commit --no-gpg-sign -m "<tipo>(<scope>): … [T-00N]"`, un commit por task, solo con el task en `done` |

**Git de lectura** = `status`, `diff`, `log`, `show`, `blame`, `ls-files`, `rev-parse`, `grep`, `fetch`, listar `branch`/`tag`/`stash`/`remote`, `config --get` y similares.

**Siempre bloqueado**, en las dos políticas: `push`, `pull`, `merge`, `rebase`, `reset`, `revert`, `cherry-pick`, `tag` (crear/borrar), `stash` (guardar), `checkout`, `switch`, `restore`, `clean`, `apply`, `rm`, `mv`, `--amend`, `--no-verify`, `--author`, `--date`, `-a`/`--all` en commit, `git add -A`/`.`/comodines, `git -c` (salvo opciones inocuas como `core.quotepath`), variables `GIT_*`, escrituras con `git config`, y `gh pr create`/`merge`, `gh release`, `gh api` con escritura.

## Autoría con `agent-as-dev`

- El commit usa la identidad de **tu** `git config` (`user.name`, `user.email`). Los agentes no la pueden cambiar: `--author`, `-c user.*`, `GIT_AUTHOR_*`/`GIT_COMMITTER_*` y `git config user.*` están bloqueados, y el git hook vuelve a verificar la identidad.
- Claude Code agrega su trailer `Co-Authored-By` salvo que lo desactives en `settings.json` (`attribution` o `includeCoAuthoredBy`, según tu versión). Conviene dejarlo: el historial muestra qué commits salieron del pipeline.
- `--no-gpg-sign` es obligatorio: los commits firmados siguen siendo prueba de que **vos** revisaste el cambio.
- `git add` solo acepta rutas explícitas que figuren en `.gdc/plan.md` (los `files`/`changed` del task, que incluyen los tests).

## Las tres capas de protección

1. **`guard.js` (PreToolUse sobre Bash).** Analiza cada comando, incluidos `;`, `&&`, `||`, pipes, `$(…)`, backticks, `bash -c`, `sh -c`, `pwsh -Command`, `cmd /c`, `eval`, `env`, `xargs`, `sudo`, `node -e`/`python -c` con git adentro, un programa guardado en una variable, `git -C`, `git -c` y las formas `git-<cmd>`. Es una lista blanca: un subcomando de git desconocido (o un alias como `git ci`) se bloquea. Aplica a los subagentes del equipo en cualquier proyecto, y a cualquier sesión de Claude Code en un proyecto con `.gdc/` o `commit_policy` declarado. Tus otros proyectos funcionan como siempre.
2. **`GDC_AGENT=1`.** El instalador lo agrega al `env` de `~/.claude/settings.json`, así que todo comando que lanza Claude Code lo lleva. Tu terminal no.
3. **Git hooks del proyecto** (opcional, recomendado): `node ~/.claude/tools/git-hooks.js install`. Con `GDC_AGENT=1`, `pre-push` rechaza siempre; `pre-commit` rechaza salvo `agent-as-dev`, y en ese caso exige que autor y committer coincidan con tu `git config` (ignora overrides con `-c` y variables `GIT_*`). Cubre lo que el análisis de comandos no ve, como un script que llama a git. Ver [git-hooks](tools/git-hooks.md).

Desde tu terminal commiteás y pusheás como siempre.

## Límites

- La capa 1 ve comandos, no lo que hace un script por dentro; la capa 3 lo cubre para commits y push.
- Quien tenga acceso a la terminal siempre puede quitar un hook local. Las capas protegen contra los agentes, no contra el dueño de la máquina.
