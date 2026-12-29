# dev-coder

[English](../../en/agents/dev-coder.md) · **Español** · [Agentes](README.md)

Implementa exactamente un task: la edición más chica que cumple `acceptance`.

- **Corre**: paso b de cada task.
- **Entrada**: `task_id`, `goal`, `files`, `acceptance`, `constraints`, opcional `ui_spec` (de `ui-designer propose`), `build_cmd`, `fmt_cmd`, `lint_cmd`.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Opus / high en tasks difíciles), máx. 15 turnos (el doble con `level: hard`).

## Flujo

1. Lee `files` alrededor del símbolo (el archivo entero solo si tiene <150 líneas). Si hay `ui_spec`, la sigue: componentes y tokens nombrados, nombres accesibles, estados.
2. Hasta 5 consultas de solo lectura fuera de `files` para confirmar una firma (nunca la adivina).
3. Edición mínima, sin ampliar el alcance.
4. Asocia cada ítem de `acceptance` a la línea que lo cumple.
5. `build_cmd` una vez; `fmt_cmd` sobre lo editado; `lint_cmd` pasado por `diff-findings --tag CQ`, corrigiendo solo sus líneas (una vuelta).

## Límites

- Nunca tests ni docs (lo aplica el hook). Nunca archivos fuera del brief; >5 archivos → `BLOCKED: scope too wide`.
- Sin dependencias nuevas salvo que `constraints` lo permita; un cambio de API pública se marca `API CHANGE: yes`.
- El mismo error dos veces → `BLOCKED`. Git de solo lectura.

## Salida

```
DONE: <task_id> — <resumen> — changed: <ruta:inicio-fin,...>
ACCEPTANCE: <cumplidos>/<total> — unmet: <ítem o none>
API CHANGE: yes|no — <firma, si yes>
BUILD: pass|fail|not run
LINT: clean|<n> left|not run
BLOCKED: <task_id> — <motivo>
```
