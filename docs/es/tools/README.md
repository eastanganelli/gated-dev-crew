# Tools

[English](../../en/tools/README.md) · **Español** · [Índice](../README.md)

Después de instalar, todas las tools viven en `~/.claude/tools/`. Son scripts de Node **sin dependencias npm** (solo módulos `node:` integrados), funcionan en Windows, macOS y Linux, imprimen salida corta (conteos y `ruta:línea`, nunca logs crudos) y usan códigos de salida claros.

| Tool | Para qué | La usa |
|---|---|---|
| [`ensure-tools.js`](ensure-tools.md) | Instala/actualiza Opengrep, osv-scanner y gitleaks desde los releases oficiales de GitHub | Vos, `sec-review` |
| [`diff-findings.js`](diff-findings.md) | Deja solo los hallazgos en líneas agregadas/cambiadas (SARIF, JSON de osv-scanner, líneas de linter) | `dev-coder`, `sec-review`, `debugger`, `ui-designer` |
| [`change-detect.js`](change-detect.md) | Funciones/métodos nuevos y modificados del diff; si hacen falta tests; tope de tests; superficie | `guard.js`, `unit-tester`, vos |
| [`test-budget.js`](test-budget.md) | Casos de test agregados en el diff vs el tope | Vos, CI |
| [`changed-coverage.js`](changed-coverage.md) | Líneas cambiadas que ningún test ejecuta | `unit-tester` |
| [`plan.js`](plan.md) | Lee y actualiza el plan sin cargar el archivo entero | `tech-leader`, vos |
| [`commit.js`](commit.md) | Commitea un task: chico como el agente, grande con tu OK y tu nombre | `tech-leader`, vos |
| [`git-hooks.js`](git-hooks.md) | `pre-commit`/`commit-msg`/`pre-push` del proyecto: commits solo por `commit.js`, mensajes válidos, sin push desde Claude Code | Vos |
| [`gdc-run.js`](gdc-run.md) | Corre un plan fase por fase, cada una en una sesión nueva de Claude Code | Vos |
| [`usage-report.js`](usage-report.md) | Tokens y costo estimado por agente y modelo | Vos |
| [Plantillas](templates.md) | `CLAUDE.md` de proyecto por stack | Vos |

El código compartido está en `tools/lib/`: `project.js` (config del proyecto, globs, diff), `changes.js` (símbolos y conteo de tests), `plan.js`, `commit.js`, `commit-msg.js`, `git-policy.js` (análisis de comandos), `coverage.js` (lectores de cobertura). `guard.js` usa la misma librería.

Todos los scripts muestran su uso con `--help`.
