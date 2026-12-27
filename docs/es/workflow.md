# Flujo de trabajo

[English](../en/workflow.md) · **Español** · [Índice](README.md)

## Arrancar

```bash
claude --agent tech-leader      # CLI: sesión con el orquestador
```

En Desktop o en cualquier sesión: `/pipeline <tarea>`. Las dos usan las mismas reglas (`payload/shared/tech-leader-core.md`).

La primera vez en un proyecto, `/gdc-init` deja listos sus comandos ([init](tools/init.md)), y `/gdc-devops`, sus pipelines ([pipeline](tools/pipeline.md)).

## El pipeline

0. **Conocer el proyecto.** La primera vez, o al crear uno, el Tech Leader te pregunta tres cosas juntas: qué tipo es, cómo se estructura y su contexto. Se guardan en el `CLAUDE.md` cuando escribís `aprobar comandos`, y no vuelve a preguntar. Hasta entonces, el hook no deja arrancar a `dev-coder` ni a `devops`.
1. **Plan.** El Tech Leader extrae requerimientos funcionales y criterios de aceptación verificables, y escribe una lista de tasks `T-001…` en `.gdc/plan.json`. Un task = un commit. Cada task lleva:
   - `title` — ya en formato de commit, `feat(api): add login`. Su tipo decide qué agentes corren
   - `files` y `accept` (criterios de aceptación)
   - `level` — cuánto modelo y effort necesita ([Configuración](configuration.md#potencia-por-task))
   - `sensitive: yes|no` — autenticación, criptografía, secretos, parsing de entrada externa, deserialización, consultas a BD con datos del usuario, I/O de red/archivos expuesto
   - `surface` — `ui`, `api`, `both`, `none`
   - `deps` — tasks que tienen que estar commiteados antes ([más abajo](#trabajar-en-equipo))
2. **Checkpoint.** Más de 3 tasks, requerimientos ambiguos o cambio de API pública / esquema de datos → muestra el plan (≤15 líneas) y espera tu OK.
3. **Por task**, en orden (tasks distintos avanzan a la vez):

| Paso | Agente | Corre cuando |
|---|---|---|
| a | `ui-designer` `propose` | `surface` ui/both y tipo `feat` (pantalla nueva o rediseño). Su spec va a dev-coder como `ui_spec`. |
| b | `dev-coder` | Siempre, salvo tipos `test` y `docs`. Va a `devops` si el task es de pipelines, contenedores o comandos para depurar y entregar. |
| c | `unit-tester` | Tipos `feat`/`fix`/`test` (el hook lo verifica con `change-detect`). |
| d | `qa` | Solo con `surface` ui/api/both y tipo `feat`/`fix`. |
| e | `ui-designer` `review` → `apply` | `surface` ui/both y `a11y` del proyecto ≠ `none`. Los errores los corrige `apply`. |
| f | [`verify.js`](tools/verify.md) (sin agente) | Siempre. Build, tests relacionados, specs e2e/API relacionados, lint y seguridad; la suite unitaria completa en el último task. Imprime el próximo paso (`SIGUE`). Corre de nuevo después de cada fix. |
| g | `code-reviewer` | Cambios de código grandes o críticos, una vez por task. |
| — | `debugger` | Cualquier FAIL / PROD BUG / hallazgo de seguridad. Máx. 2 ciclos por task (debugger y ui-designer apply juntos); después escala a vos. |
| h | commit | [`commit.js`](tools/commit.md) se niega sin evidencia vigente de `verify.js`. Cambio chico → commitea como el agente; grande o crítico → ese task espera hasta que escribas `aprobar T-00N` y commitea con tu nombre ([Política de git](git-policy.md)). El task sale del plan. |

4. **Cierre del plan** (una vez, última fase): [`sec-scan.js --close`](tools/sec-scan.md) y `code-reviewer` sobre todo el cambio; los errores van a `debugger`; las vulnerabilidades de dependencias se listan para que decidas vos; los secretos encontrados se marcan para rotar; un `documenter` si cambió algo visible o la API; el archivo del plan se borra y lo pendiente para vos se dice en el chat.

## Trabajar en equipo

El Tech Leader busca tasks que puedan ir a la vez y le da cada uno a un agente: varios `dev-coder` juntos es lo normal. Los agentes corren en segundo plano, y cada vez que uno termina el Tech Leader lanza lo que quedó listo, sin esperar al resto.

**Quién decide qué puede ir junto.** El Tech Leader declara `deps` cuando un task usa algo que otro crea. El resto lo calcula [`plan.js`](tools/plan.md): dos tasks van juntos solo si ninguno depende del otro, no comparten archivos y ninguno cambia dependencias. Lo muestra al crear el plan:

```
TANDAS (hasta 3 a la vez): T-001 + T-002 → T-003 + T-004 → T-005
ESPERAN: T-003 (depende de T-001) · T-004 (comparte src/api.ts con T-002) · T-005 (cambia dependencias (package.json): va solo)
```

**Quiénes pueden trabajar a la vez.** Los agentes comparten una carpeta, así que el hook solo permite combinaciones seguras:

| | |
|---|---|
| Varios `dev-coder` (y `devops`, `ui-designer` en `apply`) | Sí, en tasks que pueden ir juntos |
| Varios `unit-tester`, más un `qa` | Sí, cuando ya nadie escribe código. Dos `qa` chocarían en el puerto de la app |
| `code-reviewer`, `ui-designer` en `propose`/`review` | Con cualquiera, salvo sobre un task en el que alguien trabaja |
| `debugger` | Solo: edita y corre tests |
| `verify.js` | Cuando nadie escribe. Verifica la tanda entera con un solo build y dice qué task lo rompió |

- Cada archivo es de un solo task. Si un agente intenta escribir uno que usa otro task abierto, el hook lo frena y el Tech Leader agrega la dependencia que faltaba.
- Un commit que espera tu OK no frena a los demás: los tasks que no dependen de él siguen.
- Una falla en un task no detiene al resto: los sanos se commitean.
- `parallel_max` define cuántos agentes trabajan a la vez (default 3; `1` = de a uno). Con más agentes termina antes, pero también llegás antes al límite de tu plan.

Para ver quién está en qué, escribí `estado`.

## Trabajo justo

El equipo está pensado para no trabajar de más, y los hooks lo hacen cumplir:

- Sin funciones/métodos nuevos o modificados no hay tests unitarios nuevos ([`change-detect`](tools/change-detect.md)).
- Los tests existentes y el build corren sin agente ([`verify`](tools/verify.md)).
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
  - `continuar` — sigue con lo que estaba en curso y con lo que esté listo; si uno quedó a medias, `dev-coder` revisa el diff antes de editar.
  - `estado` — tablero: en curso, en review, listos, esperan, bloqueados. No ejecuta nada.
  - `retomar T-00N <info>` — reabre un task bloqueado con información nueva.
  - `aprobar T-00N` — aprueba un commit en review.
  - `aprobar comandos` — guarda los comandos del proyecto que propuso [`init.js`](tools/init.md).
  - `aprobar reglas` — aprueba lo que afloja una regla o un hook del proyecto ([reglas](tools/rules.md)).
  - `autorizo <agente> <modo|modelo|zona> [T-00N]` — permiso temporal, solo esta sesión ([Hooks](hooks.md#autorizaciones-temporales)).
  - `autorizo consola [comando]` — deja que el Tech Leader lo corra sin preguntar ([consola](hooks.md#consola-del-tech-leader)).
  - Con la skill: `/pipeline continuar`.

## Sin intervención

`gdc-run.js` corre cada fase en una sesión nueva de Claude Code. Ver [gdc-run](tools/gdc-run.md).

## Qué te devuelve

Como mucho 10 líneas: tasks cerradas, estado de tests unitarios y e2e/API, accesibilidad, seguridad (secret/SAST/SCA/CQ), secretos a rotar, docs, commits (hechos o sugeridos), escalados y la línea de fase.
