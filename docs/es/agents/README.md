# Agentes

[English](../../en/agents/README.md) · **Español** · [Índice](../README.md)

| Agente | Escribe | Modelo / effort | Página |
|---|---|---|---|
| `tech-leader` | Solo `.gdc/plan.json` | Sonnet 5.6 / medium | [tech-leader](tech-leader.md) |
| `dev-coder` | Código de producción (no tests, no docs) | Sonnet 5.6 / medium | [dev-coder](dev-coder.md) |
| `unit-tester` | Tests unitarios | Sonnet 5.6 / medium | [unit-tester](unit-tester.md) |
| `qa` | Tests e2e/API | Sonnet 5.6 / medium | [qa](qa.md) |
| `ui-designer` | Archivos de UI, solo en `apply` | Sonnet 5.6 / medium | [ui-designer](ui-designer.md) |
| `debugger` | Código de producción (no tests) | Sonnet 5.6 / high | [debugger](debugger.md) |
| `sec-review` | Nada | Haiku 5.5 / low | [sec-review](sec-review.md) |
| `documenter` | Docs y comentarios en código | Haiku 5.5 / low | [documenter](documenter.md) |

## Rasgos comunes

- **Arranque en frío**: cada subagente recibe un brief (un task, ≤5 archivos), nunca el historial de la conversación. Lee solo los rangos que se le indican (±20 líneas).
- **Formato del brief**: ver [tech-leader](tech-leader.md#brief). Faltan campos obligatorios → `BLOCKED: precondition unmet — <campo>`.
- **Salida**: formatos fijos de una línea (`DONE`, `PASS`, `FAIL`, `FIXED`, `BLOCKED`, `ESCALATE`…) que el Tech Leader interpreta. Estilo "caveman ultra" (comprimido); las líneas de seguridad y gating van completas.
- **Bash**: solo comandos que terminan. Nada de watch mode, dev servers ni procesos en segundo plano. La salida siempre filtrada (`| tail -40`).
- **Git**: solo lectura (ver [Política de git](../git-policy.md)).
- **Sin instalaciones**: las herramientas salen de `ensure-tools.js`; los agentes nunca agregan dependencias salvo que el brief lo permita.
- Los prompts están en `payload/agents/<agente>.md` (en inglés). Las reglas del Tech Leader, en `payload/shared/tech-leader-core.md` (en español).
- **Pedir más**: `REQUEST: power <modelo> <effort> — <por qué>` cuando el task supera a su modelo, `REQUEST: mode <qué> — <por qué>` cuando su modo o zona no le deja hacer algo necesario. Lo primero lo decide el Tech Leader; lo segundo, solo vos ([autorizaciones](../hooks.md#autorizaciones-temporales)).
