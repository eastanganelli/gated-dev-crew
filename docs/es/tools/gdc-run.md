# gdc-run.js

[English](../../en/tools/gdc-run.md) · **Español** · [Tools](README.md)

Dentro de un chat, Claude no puede hacer `/clear` ni abrir otro chat solo. `gdc-run.js` sí: corre cada fase del plan en una sesión nueva de Claude Code (`claude -p --agent tech-leader`), con contexto limpio y sin intervención.

```bash
node ~/.claude/tools/gdc-run.js "agregar login con OAuth"   # planifica y ejecuta
node ~/.claude/tools/gdc-run.js                             # continúa el plan
node ~/.claude/tools/gdc-run.js --approve                   # aprueba lo que espera (el plan, o commits: van con tu nombre) y sigue
node ~/.claude/tools/gdc-run.js --status                    # muestra el estado y sale
```

| Opción | Default | Efecto |
|---|---|---|
| `--max-phases N` | 5 | Sesiones como máximo en esta corrida |
| `--max-budget-usd X` | 5 | Tope de gasto por sesión (estimación de Claude Code) |
| `--permission-mode M` | `acceptEdits` | Modo de permisos de cada sesión |
| `--claude <cmd>` | `claude` | Ejecutable de Claude Code |
| `--dir <carpeta>` | la actual, o la que tenga `.gdc/` | Raíz del proyecto |
| `-- <args…>` | — | Argumentos extra que se pasan a `claude` tal cual |

- **Modo desatendido**: el Tech Leader nunca pregunta. Si el plan necesita tu OK (más de 3 tasks, ambigüedad o cambio de API) o un commit necesita tu review, el ejecutor frena; mirá `git diff` y corré `--approve`. Lo demás que necesite de vos se imprime al final.
- **Frena cuando**: el plan queda completo, bloqueado o esperando OK; una sesión no avanzó; `claude` sale con error; o se llega a `--max-phases`.
- **Permisos**: en modo no interactivo nadie puede aprobar comandos, así que los que corren los agentes (build, tests, `~/.claude/tools/`) tienen que estar en `permissions.allow` (ver [Configuración](../configuration.md#4-permisos)); si no, el agente reporta `BLOCKED` y el ejecutor frena por falta de avance. Nunca usa `bypassPermissions` por su cuenta.
- Los commits siguen la [Política de git](../git-policy.md) igual que en un chat.
