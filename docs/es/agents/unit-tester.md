# unit-tester

[English](../../en/agents/unit-tester.md) · **Español** · [Agentes](README.md)

Tests unitarios de un task, y solo de lo que cambió. Los tests de UI y de API no son su trabajo (son de [`qa`](qa.md)).

- **Corre**: paso c, después de `dev-coder DONE`. No se invoca con tipos `style` y `docs`.
- **Entrada**: `task_id`, `mode`, `changed`, `test_cmd`, `acceptance`, opcional `cov_cmd`, `full_suite`.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Haiku / low en `run`), máx. 20 turnos.

## Modos

| Modo | Cuándo | Hace |
|---|---|---|
| `write+run` | tipos `feat`, `fix` | Escribe pocos tests para los símbolos nuevos/modificados y corre los afectados |
| `write+run` autorizado por vos | tipo `test`, sin cambio de código | Corrige, actualiza o agrega los tests pedidos, sin debilitar asserts |
| `run` | refactor, config o re-chequeo | Solo corre los tests afectados; nunca escribe archivos |

El hook corre [`change-detect`](../tools/change-detect.md) sobre `changed`. Sin funciones/métodos nuevos ni modificados, `write+run` se rechaza y el Tech Leader lo relanza con `run`.

## Flujo (`write+run`)

1. `change-detect.js --changed "<changed>"` → símbolos objetivo y tope. Con `cov_cmd`: lo corre y después [`changed-coverage`](../tools/changed-coverage.md) → solo las líneas cambiadas sin cubrir necesitan tests.
2. Lee 1–2 archivos de test existentes para el estilo; busca con grep si cada objetivo ya está cubierto.
3. Escribe solo tres tipos de test, y solo para los símbolos objetivo:
   - **Aceptación**: uno por cada ítem de `acceptance` sin cubrir (el único lugar donde va un happy path).
   - **Bordes**: vacío/null, límites, off-by-one, overflow, entrada inválida, falla de una dependencia, concurrencia.
   - **Seguridad**: las categorías de OWASP Top 10:2025 que apliquen al código tocado.
4. Corre `test_cmd`; si falla su propio test lo corrige una vez; una falla del producto es `PROD BUG` (nunca debilita el test).
5. `full_suite: true` (último task del plan) → suite completa una vez.

## Límites

- **Tope**: 3 tests por símbolo nuevo/modificado, máx. 10 por task (`test_budget_per_symbol`, `test_budget_max`). Lo aplica el hook. Prioridad si no alcanza: aceptación > seguridad > bordes.
- Nada de tests sobre código que no cambió, getters/setters, happy paths ya cubiertos, mocks pesados ni snapshots masivos. Máx. 1 archivo de test nuevo por task.
- Escribe solo archivos de tests unitarios (`unit_test_globs`); nunca código de producción. Máx. 3 comandos de test por corrida. Git de solo lectura.

## Salida

```
PASS: <task_id> — mode: <modo> — tests: <n> — new: <n>/<tope> (acc, edge, sec) — files: <tests nuevos> — cmd: <comando>
FAIL: <test> · kind: test-fail|PROD BUG · at · expected · actual · repro · suspect (guess)
SUMMARY: <task_id> — pass: <n> fail: <n> — handoff: debugger|none
BLOCKED: <task_id> — <motivo>
```
