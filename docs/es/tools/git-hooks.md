# git-hooks.js

[English](../../en/tools/git-hooks.md) · **Español** · [Tools](README.md)

Tercera capa de la [Política de git](../git-policy.md), a nivel git de cada proyecto.

```bash
node ~/.claude/tools/git-hooks.js install   [--project <dir>]   # instala pre-commit, commit-msg y pre-push en .git/hooks
node ~/.claude/tools/git-hooks.js uninstall [--project <dir>]   # los quita (restaura los hooks previos)
node ~/.claude/tools/git-hooks.js status    [--project <dir>]
```

## Cómo distingue a los agentes de vos

Claude Code exporta `GDC_AGENT=1` (el instalador lo agrega al `env` de `settings.json`). Tu terminal no la tiene.

| Hook | Con `GDC_AGENT=1` | Sin ella |
|---|---|---|
| `pre-push` | Rechaza siempre | Corre normal |
| `pre-commit` | Acepta solo commits hechos por [`commit.js`](commit.md) (pase de un solo uso en `.git/`), con exactamente el autor y committer que indica ese pase | Corre normal |
| `commit-msg` | Valida [Conventional Commits](../git-policy.md) | El mismo chequeo solo con `commit_lint: all` |

Si con `GDC_AGENT=1` falta node o la carpeta de tools, el hook rechaza (falla cerrado solo para agentes).

## Hooks existentes

- Un hook previo que no es nuestro se renombra a `<hook>.local` y se sigue ejecutando después de nuestro chequeo. `uninstall` lo restaura.
- Con `core.hooksPath` (husky, lefthook…) no escribe nada e imprime la línea a agregar al principio de cada uno de los tres hooks, por ejemplo:

```sh
[ -n "$GDC_AGENT" ] && { node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools/git-hooks.js" check pre-commit || exit 1; }
```

Los hooks son scripts `sh` comunes, así que funcionan también con Git for Windows.
