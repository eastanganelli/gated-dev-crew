# Hooks: `guard.js`

[English](../en/hooks.md) · **Español** · [Índice](README.md)

El instalador registra `~/.claude/hooks/guard.js` en `settings.json`. Es la parte del equipo que no depende de que el modelo siga instrucciones.

**Falla en abierto**: si algo interno falla (entrada rara, una librería que falta), no bloquea nada. **Bloquear** = código de salida 2 y un mensaje por stderr, que Claude recibe como motivo y puede usar para corregir.

## Modos

| Modo | Evento (matcher) | Qué hace |
|---|---|---|
| `loop` | PreToolUse `Bash\|Grep\|Glob\|Read` | Bloquea la misma llamada repetida `GUARD_MAX_REPEAT` veces sin cambios en archivos entre medio. A los agentes del equipo les bloquea descargas e instalaciones globales (`curl -o`, `wget`, `curl \| sh`, `winget`, `pip install`, `npm -g`, `go install`…) y los manda a `ensure-tools.js`. Aplica la [política de git](git-policy.md). Al Tech Leader en el hilo principal solo le deja git (más `cd`, `head`, `tail`, `grep`, `wc`, `cat`). |
| `reset` | PostToolUse `Edit\|Write\|MultiEdit` | Borra los contadores de repetición. |
| `spawn-pre` | PreToolUse `Agent\|Task` | Tope de subagentes en paralelo (`GUARD_MAX_PARALLEL`). Gates de flujo, abajo. |
| `spawn-start` | SubagentStart | Convierte la reserva en cupo activo y guarda el modo, el task y el tope de tests del brief para ese agente. |
| `spawn-done` | SubagentStop | Libera el cupo; anota el transcript para [`usage-report`](tools/usage-report.md). |
| `write-guard` | PreToolUse `Edit\|Write\|MultiEdit\|NotebookEdit` | Tech Leader: solo `.gdc/*.md`. Subagentes: zonas de escritura y tope de tests, abajo. |
| `plan-hint` | SessionStart | Si el proyecto tiene un `.gdc/plan.md` sin terminar, se lo avisa a Claude (sirve después de `/clear`). |
| `ctx` | PostToolUse `Agent\|Task` | Mide el contexto del Tech Leader; pasado `GUARD_CTX_LIMIT` o `GUARD_PHASE_AGENTS` le pide cerrar la fase. |

## Gates de flujo (`spawn-pre`)

| Agente | Se bloquea cuando | El mensaje le pide |
|---|---|---|
| `unit-tester` | Falta `mode`; `mode: write+run` pero [`change-detect`](tools/change-detect.md) no encuentra funciones/métodos nuevos ni modificados en el `changed` del brief | Relanzar con `mode: run` (o no lanzarlo si no hay código). No cuenta como reintento. |
| `qa` | `surface` no es `ui`, `api` ni `both`; falta `mode` | No invocar `qa` con `surface: none`. |
| `ui-designer` | `mode` no es `propose`, `review` ni `apply` | Agregar el modo. |

Para `unit-tester` además guarda el análisis en `.gdc/changes/<task>.json` (lo usa `test-budget.js`).

## Zonas de escritura y tope de tests (`write-guard`)

| Agente | Puede escribir | Nunca |
|---|---|---|
| `dev-coder`, `debugger` | Todo menos tests y docs | Tests unitarios, e2e/API, docs |
| `unit-tester` | Tests unitarios (`unit_test_globs`); nada en modo `run` | Código de producción, tests e2e/API |
| `qa` | Tests e2e/API (`e2e_globs`) y `playwright.config.*`; nada en modo `run` | Código de producción, tests unitarios |
| `ui-designer` | Solo en `apply`: archivos de UI (`ui_globs`) y `design_tokens` | Lógica, tests, docs |
| `sec-review` | Nada | — |
| `documenter` | El hook no lo restringe (su prompt lo limita a docs y comentarios) | — |

**Tope de tests**: cada Edit/Write/MultiEdit se mide como "casos de test después menos antes" (`it(`, `test(`, `testWidgets(`, `[Fact]`, `[Theory]`, `[Test]`, `def test_`, `TEST(`, `TEST_F(`, `func Test`, `#[test]`, `@Test`…). Cuando el total acumulado de ese agente pasaría su tope (`unit-tester`: el de `change-detect`, 3 por símbolo, máx. 10; `qa`: `e2e_budget_max`, 8), la escritura se bloquea.

## Límites

- Las zonas cubren Edit/Write/MultiEdit/NotebookEdit. Un archivo escrito desde Bash (`echo >`, `sed -i`) no queda cubierto.
- La detección de símbolos es por regex (ver [`change-detect`](tools/change-detect.md)): una sintaxis rara puede leerse mal.

## Variables

`GUARD_MAX_REPEAT`, `GUARD_MAX_PARALLEL`, `GUARD_TTL`, `GUARD_PENDING_TTL`, `GUARD_CTX_LIMIT`, `GUARD_PHASE_AGENTS`: ver [Configuración](configuration.md#2-variables-de-entorno). Con `GDC_HARNESS=1` (sesiones lanzadas por el [harness](harness.md)) el hook no hace nada: el harness tiene sus propios controles.

## Código

`payload/hooks/guard.js` más la librería compartida de `payload/tools/lib/` (`project.js`, `changes.js`, `git-policy.js`). Tests: `test/tools.test.js`.
