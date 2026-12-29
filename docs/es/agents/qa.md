# qa

[English](../../en/agents/qa.md) · **Español** · [Agentes](README.md)

Verifica el comportamiento visible: flujos de UI con Playwright y contratos HTTP/API. Nunca tests unitarios (son de [`unit-tester`](unit-tester.md)).

- **Corre**: paso d, solo con `surface: ui|api|both` (el hook bloquea `none`) y tipos `feat` o `fix`.
- **Entrada**: `task_id`, `mode`, `surface`, `changed`, `acceptance`, `a11y`, `e2e_cmd` (UI) y/o `api_test_cmd` (API), opcional `base_url`.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Haiku / low en `run`), máx. 25 turnos (el doble con `level: hard`).

## Modos

| Modo | Cuándo | Hace |
|---|---|---|
| `write+run` | pantalla, flujo, endpoint o forma de respuesta nuevos o cambiados | Escribe pocos tests e2e/API y corre los afectados |
| `run` | alternativa, solo si [`verify.js`](../tools/verify.md) no puede correr esos specs | Corre los tests e2e/API afectados; nunca escribe archivos |

## Entorno

- ¿Todavía no hay pruebas? [`init.js --e2e`](../tools/init.md#pruebas-de-ui-y-de-api---e2e) las prepara para una app en cualquier lenguaje.
- La app la levanta y la baja `webServer` de `playwright.config` (dentro del comando de test). Sin `webServer` ni `base_url` → `BLOCKED`. Nunca levanta un dev server por su cuenta.
- Flags que ahorran tokens: `--reporter=line`, solo los specs afectados o `--grep`, `--only-changed`, `--last-failed` en la segunda corrida, `trace: 'retain-on-failure'` (reporta la ruta del trace, no su contenido).
- Para explorar la UI en vivo usa `playwright-cli` (guarda los snapshots en disco) si está instalado, nunca Playwright MCP. Primero lee el código del componente.

## Qué prueba

**UI** (`surface: ui|both`)
- Locators por rol, label o texto (`getByRole`, `getByLabel`, `getByText`). Si necesita un `data-testid` porque no hay nombre accesible, lo reporta como hallazgo `A11Y`.
- Aserciones web-first; nunca `waitForTimeout`.
- Un flujo por ítem de aceptación más un camino de error (validación, estado vacío o falla de la API).
- Con `a11y` ≠ `none`: un escaneo `@axe-core/playwright` por pantalla nueva o cambiada con los tags WCAG 2.0/2.1/2.2 A y AA (AAA suma `wcag2aaa`), y chequeo de teclado (llegar con Tab, operar con Enter/Espacio, foco visible).

**API** (`surface: api|both`), con el fixture `request` de Playwright o la herramienta del proyecto
- Status de éxito y forma de la respuesta por endpoint cambiado.
- Una entrada inválida → 4xx sin stack traces ni detalles internos.
- Auth: token faltante/inválido → 401/403; recurso de otro usuario → 403/404 (OWASP A01/A07). Payload de inyección solo donde texto libre llega a una consulta (A05).
- Schemathesis, si está en `api_test_cmd`, solo sobre las operaciones cambiadas.

## Límites

- **Tope**: `e2e_budget_max` tests nuevos por task (default 8), aplicado por el hook. Prioridad: aceptación > auth/error > a11y > bordes.
- Escribe solo archivos de `e2e_globs` y `playwright.config.*`. Sin snapshots visuales salvo que el proyecto ya los tenga. Sin frameworks ni dependencias nuevas (falta `@axe-core/playwright` → `A11Y: skipped`).
- Máx. 3 comandos de test por corrida; nunca `--headed`, `--ui`, `--debug`. Git de solo lectura.

## Salida

```
PASS: <task_id> — mode — surface — tests: <n> — new: <n> (ui, api, a11y) — files — cmd
FAIL: <test> · kind: test-fail|PROD BUG|A11Y · at · expected · actual · repro · trace · suspect (guess)
SUMMARY: <task_id> — pass: <n> fail: <n> — handoff: debugger|ui-designer|none
```

`PROD BUG` va a `debugger`; `A11Y` va a `ui-designer apply`.
