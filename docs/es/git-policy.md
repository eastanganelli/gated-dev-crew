# Política de git: quién commitea y con qué nombre

[English](../en/git-policy.md) · **Español** · [Índice](README.md)

Los agentes nunca ejecutan `git add`, `git commit` ni otro git de escritura. El orquestador commitea por una sola vía, [`commit.js`](tools/commit.md): un task del plan = un commit. El push es siempre tuyo.

## Políticas (`commit_policy` en el `CLAUDE.md` del proyecto o en `.gdc/config.json`)

| Política | Cambio chico | Cambio grande o crítico |
|---|---|---|
| `gated` (default) | Commitea solo, como el agente (`agent_name` / `agent_email`) | Frena y te pregunta. Con tu OK commitea con **tu** `user.name` y `user.email` |
| `human-only` | Imprime el mensaje sugerido | Igual |

`agent-as-dev` (nombre viejo) ahora significa `gated`. Un valor desconocido cae en `human-only`.

La identidad por defecto del agente es `Claude (gated-dev-crew) <noreply@anthropic.com>`. GitHub asocia ese correo a su cuenta de Claude, así que aparece como colaborador. Si tenés una cuenta bot, poné su correo en `agent_email`.

## Qué es grande o crítico

Lo decide el código, no el modelo. Cualquiera de estos pide tu review:

- Más de `review_max_lines` (150) líneas cambiadas, sin contar tests, o más de `review_max_files` (8) archivos.
- Archivos de `review_globs`: manifiestos y lockfiles, CI, Docker, Terraform, migraciones, SQL, reglas de seguridad, `auth/`, `security/`, `crypto/`, `CLAUDE.md`, `.claude/`, `.gdc/`.
- El task es `sensitive`, `level: hard|max`, cambia la API pública o su título lleva `!` (breaking change).
- Borra archivos, o toca archivos que ya tenías modificados antes de empezar el task.
- Es el primer commit del repo.
- `verify.js` encontró un posible secreto, código inseguro o una dependencia vulnerable.
- No se pudo verificar nada: el proyecto no tiene `build_cmd` ni tests que correr.

Antes de todo esto, los commits del equipo necesitan evidencia vigente de [`verify.js`](tools/verify.md): build y tests en verde sobre ese contenido exacto. `verify: off` quita el requisito.

## Aprobar

El chat muestra título, motivos, archivos y el resultado de [`code-reviewer`](agents/code-reviewer.md). Revisá con el `git diff HEAD -- <archivos>` que te da (sin los archivos, `git diff` muestra también los tasks que otros agentes tienen en curso) y escribí:

| Escribís | Efecto |
|---|---|
| `aprobar T-003` | Aprueba ese commit |
| `aprobar todo` | Aprueba todos los que están en review |
| `ok`, `sí`, `dale` | Lo mismo, solo si hay exactamente un commit en review y ese es todo el mensaje |

Lo registra el hook `UserPromptSubmit`, así que el modelo no puede aprobar por vos. La aprobación queda atada al contenido exacto que revisaste: si un archivo cambia después, vence y te vuelve a preguntar. Se usa una vez y dura 24 h como mucho.

Desde tu terminal también podés correr `node ~/.claude/tools/commit.js T-003`: sin `GDC_AGENT` commitea directo como vos, esté verificado o no.

## Mensajes: Conventional Commits 1.0.0

```
<tipo>(<scope>)!: <descripción>        ≤72 caracteres, minúscula, imperativo, sin punto final

<por qué, opcional>

BREAKING CHANGE: <qué se rompe>        solo con "!"
Refs: P-20261223-1/T-003               lo agrega commit.js
```

Tipos: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `style`, `build`, `ci`, `chore`, `revert`.

El título del task en el plan **es** el título del commit. Nombra el task, decide qué agentes corren (ver [Flujo de trabajo](workflow.md)) y, una vez commiteado, el historial de git reemplaza al registro del task.

## Las tres capas de protección

1. **`guard.js` (PreToolUse sobre Bash).** Analiza cada comando, incluidos `;`, `&&`, pipes, `$(…)`, `bash -c`, `pwsh -Command`, `eval`, `xargs`, `node -e` con git adentro, `git -C`, `git -c` y las formas `git-<cmd>`. Lista blanca de git de lectura: lo demás se bloquea. También bloquea quitar `GDC_AGENT` y escribir archivos de aprobación o de evidencia. Aplica a los subagentes del equipo en cualquier proyecto, y a cualquier sesión de Claude Code en un proyecto con `.gdc/` o `commit_policy` declarado.
2. **`GDC_AGENT=1`.** El instalador lo agrega al `env` de `~/.claude/settings.json`, así que todo comando que lanza Claude Code lo lleva. Tu terminal no.
3. **Git hooks del proyecto** (opcional, recomendado): `node ~/.claude/tools/git-hooks.js install`. Con `GDC_AGENT=1`, `pre-push` rechaza siempre, `pre-commit` acepta solo a `commit.js` y `commit-msg` valida el mensaje. Ver [git-hooks](tools/git-hooks.md).

## Límites

- La capa 1 ve comandos, no lo que hace un script por dentro; la capa 3 lo cubre para commits y push. Un script escrito a propósito para falsificar el pase podría pasar: las capas protegen contra errores y atajos, no contra código malicioso corriendo con tu usuario.
- `UserPromptSubmit` también dispara en turnos que Claude Code inicia solo (tareas programadas, reportes en segundo plano), y la entrada del hook no los distingue. Solo cuentan las órdenes al principio del mensaje, lo que deja afuera a los reportes envueltos en etiquetas, pero una tarea programada cuyo texto sea literalmente `aprobar T-003` contaría.
- Los commits de `commit.js` no van firmados (`--no-gpg-sign`), tampoco los que llevan tu nombre. Si tu rama exige firma, usá `human-only`.
