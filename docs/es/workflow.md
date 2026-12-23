# Flujo de trabajo

[English](../en/workflow.md) · **Español** · [Índice](README.md)

## Arrancar

```bash
claude --agent tech-leader      # CLI: sesión con el orquestador
```

En Desktop o en cualquier sesión: `/pipeline <tarea>`. Las dos usan las mismas reglas (`payload/shared/tech-leader-core.md`).

## El pipeline

1. **Plan.** El Tech Leader extrae requerimientos funcionales y criterios de aceptación verificables, y escribe una lista de tasks `T-001…` en `.gdc/plan.json`. Un task = un commit. Cada task lleva:
   - `title` — ya en formato de commit, `feat(api): add login`. Su tipo decide qué agentes corren
   - `files` y `accept` (criterios de aceptación)
   - `level` — cuánto modelo y effort necesita ([Configuración](configuration.md#potencia-por-task))
   - `sensitive: yes|no` — autenticación, criptografía, secretos, parsing de entrada externa, deserialización, consultas a BD con datos del usuario, I/O de red/archivos expuesto
   - `surface` — `ui`, `api`, `both`, `none`
2. **Checkpoint.** Más de 3 tasks, requerimientos ambiguos o cambio de API pública / esquema de datos → muestra el plan (≤15 líneas) y espera tu OK.
3. **Por task**, en orden:

| Paso | Agente | Corre cuando |
|---|---|---|
| a | `ui-designer` `propose` | `surface` ui/both y tipo `feat` (pantalla nueva o rediseño). Su spec va a dev-coder como `ui_spec`. |
| b | `dev-coder` | Siempre, salvo tipos `test` y `docs`. |
| c | `unit-tester` | `write+run` para `feat`/`fix`/`test` (el hook lo verifica con `change-detect`); `run` en Haiku para `perf`/`refactor`/`build`/`ci`/`chore`; no corre en `style`/`docs`. |
| d | `qa` | Solo con `surface` ui/api/both. `write+run` si esa superficie cambió de comportamiento; si no, `run` en Haiku. |
| e | `ui-designer` `review` → `apply` | `surface` ui/both y `a11y` del proyecto ≠ `none`. Los errores los corrige `apply`; después `qa` vuelve a correr. |
| f | `sec-review` | `sensitive: yes`. |
| — | `debugger` | Cualquier FAIL / PROD BUG / hallazgo de seguridad. Máx. 2 ciclos por task (debugger y ui-designer apply juntos); después escala a vos. |
| g | commit | [`commit.js`](tools/commit.md): cambio chico → commitea como el agente; grande o crítico → frena hasta que escribas `aprobar T-00N` y commitea con tu nombre ([Política de git](git-policy.md)). El task sale del plan. |

4. **Cierre del plan** (una vez, última fase): `sec-review` sobre todos los `changed` (SCA solo si cambiaron manifiestos); los errores van a `debugger`; las vulnerabilidades de dependencias se listan para que decidas vos; los secretos encontrados se marcan para rotar; un `documenter` si cambió algo visible o la API; el archivo del plan se borra y lo pendiente para vos se dice en el chat.

## Trabajo justo

El equipo está pensado para no trabajar de más, y los hooks lo hacen cumplir:

- Sin funciones/métodos nuevos o modificados no hay tests unitarios nuevos ([`change-detect`](tools/change-detect.md)).
- Tope de tests: 3 por símbolo, máximo 10 unitarios por task; máximo 8 e2e/API. Se cuenta en cada Edit/Write.
- `qa` nunca se invoca con `surface: none`.
- Los agentes reciben un brief corto, nunca el historial, y leen solo los rangos cambiados.
- Las herramientas de análisis reportan solo hallazgos en líneas cambiadas ([`diff-findings`](tools/diff-findings.md)).

## El plan: `.gdc/plan.json`

Escrito para Claude, no para personas: una línea por task abierto, manejado solo con [`plan.js`](tools/plan.md). Un task commiteado se borra (el historial está en git) y el plan se borra al cerrar. Para verlo: `estado` en el chat, o `plan.js status`.

```json
{"id":"P-20261223-1","title":"login con OAuth","base":"76404e9…","phase":1,"phases":2,"closed":["T-001"],
"tasks":[
{"id":"T-002","title":"feat(ui): add login button","status":"todo","phase":1,"files":["src/Login.tsx"],"accept":["click → /oauth"],"surface":"ui"}
]}
```

## Fases y chats nuevos

- Una fase tiene hasta 4 tasks. Se cierra antes si el hook avisa que el contexto del Tech Leader pasó los 80k tokens (`GUARD_CTX_LIMIT`) o que lanzó 15 subagentes en la conversación (`GUARD_PHASE_AGENTS`).
- Al cerrar una fase te pide `/clear` y `continuar`. Al abrir un chat, un hook le avisa que hay un plan en curso.
- Comandos en el chat:
  - `continuar` — sigue desde la primera task abierta; si una quedó a medias, `dev-coder` revisa el diff antes de editar.
  - `estado` — resumen, no ejecuta nada.
  - `retomar T-00N <info>` — reabre una task bloqueada con información nueva.
  - `aprobar T-00N` — aprueba un commit en review.
  - `autorizo <agente> <modo|modelo|zona> [T-00N]` — permiso temporal, solo esta sesión ([Hooks](hooks.md#autorizaciones-temporales)).
  - Con la skill: `/pipeline continuar`.

## Sin intervención

`gdc-run.js` corre cada fase en una sesión nueva de Claude Code. Ver [gdc-run](tools/gdc-run.md). Para un orquestador en código, ver [Harness](harness.md).

## Qué te devuelve

Como mucho 10 líneas: tasks cerradas, estado de tests unitarios y e2e/API, accesibilidad, seguridad (secret/SAST/SCA/CQ), secretos a rotar, docs, commits (hechos o sugeridos), escalados y la línea de fase.
