# Gated Dev Crew

[English](README.md) · **Español**

**Gated Dev Crew** es un equipo de desarrollo para [Claude Code](https://claude.com/claude-code): un **Tech Leader** que planifica y delega, y agentes especializados que implementan, testean (unitarios por un lado, UI y API por otro), cuidan el diseño y la accesibilidad, revisan seguridad, arreglan y documentan. Los commits chicos salen con el nombre del agente; los grandes esperan tu OK y llevan el tuyo.

Las reglas importantes se aplican con código, no solo con prompts: los hooks bloquean git de escritura, mantienen a cada agente en sus archivos, frenan tests cuando no cambió ninguna función y ponen tope a cuántos agrega cada uno. Las herramientas de análisis reportan solo lo que introdujo el cambio.

## El equipo

| Agente | Rol |
|---|---|
| [`tech-leader`](docs/es/agents/tech-leader.md) | Orquestador. Planifica, divide en tasks y fases, delega y lleva el plan en `.gdc/plan.json`. No escribe código. |
| [`dev-coder`](docs/es/agents/dev-coder.md) | Implementa un task; formatea y corrige el lint de sus propias líneas. |
| [`unit-tester`](docs/es/agents/unit-tester.md) | Tests unitarios, solo para funciones/métodos nuevos o modificados, con tope por símbolo. |
| [`qa`](docs/es/agents/qa.md) | Tests de UI con Playwright (escaneo axe de accesibilidad, teclado) y de API. Solo si el task cambia UI o API visible. |
| [`ui-designer`](docs/es/agents/ui-designer.md) | Criterios de diseño y accesibilidad (WCAG 2.2): propone pantallas, revisa UI, corrige archivos de UI. |
| [`debugger`](docs/es/agents/debugger.md) | Fix mínimo de causa raíz, verificado por él mismo. Nunca toca tests. |
| [`sec-review`](docs/es/agents/sec-review.md) | SAST, secretos, vulnerabilidades de dependencias y lint, filtrados al diff. No edita. |
| [`documenter`](docs/es/agents/documenter.md) | Actualiza la documentación una vez, al final del plan. |

Además: la skill `/pipeline` (la sesión actual actúa como Tech Leader), los hooks de [`guard.js`](docs/es/hooks.md) y tools en Node sin dependencias: [`ensure-tools`](docs/es/tools/ensure-tools.md), [`diff-findings`](docs/es/tools/diff-findings.md), [`change-detect`](docs/es/tools/change-detect.md), [`test-budget`](docs/es/tools/test-budget.md), [`changed-coverage`](docs/es/tools/changed-coverage.md), [`plan`](docs/es/tools/plan.md), [`commit`](docs/es/tools/commit.md), [`git-hooks`](docs/es/tools/git-hooks.md), [`gdc-run`](docs/es/tools/gdc-run.md) y [`usage-report`](docs/es/tools/usage-report.md).

## Cómo fluye un task

```
plan ─► (ui-designer propose) ─► dev-coder ─► unit-tester ─► qa ─► (ui-designer review/apply) ─► sec-review ─► done
                                                   │           │                                    │
                                                   └───────────┴──────► debugger (máx. 2 ciclos) ◄──┘
```

- `unit-tester` escribe tests solo si `change-detect` ve funciones nuevas o modificadas; si no, corre los existentes.
- `qa` corre solo si el task cambia UI o API (`surface: ui|api|both`).
- `ui-designer` corre solo si el task toca UI.
- Al final: una revisión de seguridad sobre todo el cambio y una pasada de documentación.
- Commits: uno por task, en Conventional Commits. Los chicos salen como el agente; los grandes o críticos frenan hasta que escribas `aprobar T-00N` y van con tu nombre. El push es siempre tuyo. Ver [Política de git](docs/es/git-policy.md).
- Un agente puede pedir un modelo más potente, y vos podés levantar un límite por esta sesión (`autorizo unit-tester write+run T-003`). Ver [Hooks](docs/es/hooks.md#autorizaciones-temporales).

Detalle: [Flujo de trabajo](docs/es/workflow.md).

## Requisitos

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (instalador, hooks y tools). Node 18+ para correr los tests del repo.

## Instalación

```bash
git clone https://github.com/<tu-usuario>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # opcional: ver qué hará
node install.js
node ~/.claude/tools/ensure-tools.js   # Opengrep, osv-scanner, gitleaks
```

Para actualizar: `node install.js --update`. Para verificar: `node install.js --check`. Igual en Windows, Linux y macOS, sin `sudo`.

Reiniciá Claude Code. En cada proyecto:

1. Copiá una plantilla de `~/.claude/tools/templates/` al `CLAUDE.md` del proyecto (comandos, `a11y`, `commit_policy`…).
2. Opcional, recomendado: `node ~/.claude/tools/git-hooks.js install`, para que git mismo rechace commits y push hechos desde Claude Code.

Después: `claude --agent tech-leader` (CLI) o `/pipeline <tarea>` en Desktop o en cualquier sesión.

Opciones del instalador y qué cambia: [Instalación](docs/es/installation.md).

## Documentación

| | |
|---|---|
| [Instalación](docs/es/installation.md) | Opciones, qué se instala, backups, desinstalar |
| [Flujo de trabajo](docs/es/workflow.md) | Pipeline, plan y fases, `continuar`/`estado`/`retomar`, corridas sin intervención |
| [Configuración](docs/es/configuration.md) | Comandos y claves del proyecto, variables de entorno, permisos, modelos |
| [Política de git](docs/es/git-policy.md) | `gated` o `human-only`, aprobaciones, formato de commits, las tres capas de protección |
| [Hooks](docs/es/hooks.md) | Qué aplica `guard.js` y cómo |
| [Agentes](docs/es/agents/README.md) | Una página por agente: modos, entradas, salidas, límites |
| [Tools](docs/es/tools/README.md) | Una página por tool, más las plantillas de proyecto |
| [Harness](docs/es/harness.md) | Orquestador en código (alternativa al Tech Leader) |
| [Contribuir](docs/es/contributing.md) | Estructura del repo, convenciones, tests, cómo agregar un agente o una tool |

## Notas

- Los prompts de los agentes están en inglés; los planes y los mensajes al usuario, en español rioplatense. El estilo de salida es "caveman" (comprimido). El plugin [caveman](https://github.com/JuliusBrussee/caveman) es **opcional**.
- Para personalizar, editá `payload/` y reinstalá. Nunca edites las copias instaladas en `~/.claude/`.

## Licencia

MIT
