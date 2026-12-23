# Configuración

[English](../en/configuration.md) · **Español** · [Índice](README.md)

Cómo ajustar límites, comandos, permisos, modelos e instrucciones, de forma global o por proyecto, sin tocar código.

1. [Qué se configura y dónde](#1-qué-se-configura-y-dónde)
2. [Variables de entorno](#2-variables-de-entorno)
3. [Comandos y claves del proyecto](#3-comandos-y-claves-del-proyecto)
4. [Permisos](#4-permisos)
5. [Modelos y esfuerzo](#5-modelos-y-esfuerzo)
6. [Instrucciones de los agentes y reglas globales](#6-instrucciones-de-los-agentes-y-reglas-globales)
7. [Verificar que se aplicó](#7-verificar-que-se-aplicó)

---

## 1. Qué se configura y dónde

| Qué | Global (todos los proyectos) | Por proyecto |
|---|---|---|
| Límites de los hooks y de las tools (variables) | `env` en `~/.claude/settings.json` | `env` en `.claude/settings.json` o `.claude/settings.local.json` |
| Comandos de build, test, lint, SAST, SCA, secretos, e2e, cobertura | — | `CLAUDE.md` del proyecto |
| Claves del proyecto (`a11y`, `commit_policy`, topes de tests, globs…) | — | `CLAUDE.md` del proyecto o `.gdc/config.json` |
| Comandos que los agentes corren sin pedir permiso | `permissions.allow` en `~/.claude/settings.json` | `permissions.allow` en `.claude/settings.json` o `.claude/settings.local.json` |
| Esfuerzo o instrucciones de un agente | `payload/agents/<agente>.md` + reinstalar | Copia del agente en `.claude/agents/` |
| Versiones de los modelos | `payload/models.json` + reinstalar | `model:` en esa copia |
| Reglas generales (ahorro de tokens, sesiones, git) | `payload/CLAUDE.md` + reinstalar | `CLAUDE.md` del proyecto |

### Los tres archivos de settings

| Archivo | Alcance | ¿Se versiona? | Usalo para |
|---|---|---|---|
| `~/.claude/settings.json` | Vos, en todos los proyectos de la máquina | No | Tus valores por defecto y secretos (`GITHUB_TOKEN`) |
| `.claude/settings.json` | Todos los que trabajan en ese proyecto | Sí, si querés compartirlo | Valores que el proyecto necesita |
| `.claude/settings.local.json` | Vos, solo en ese proyecto | No (Claude Code lo excluye de git) | Tus excepciones en ese proyecto |

**Prioridad** (de mayor a menor): configuración administrada por tu organización → `--settings` en la línea de comandos → `.claude/settings.local.json` → `.claude/settings.json` → `~/.claude/settings.json`.

**Cuidados:**
- JSON estricto: sin comentarios ni comas finales. Un error de sintaxis hace que Claude Code ignore el archivo.
- La mayoría de los valores de `env` de un `.claude/settings.json` compartido se aplican recién cuando cada persona confía en la carpeta.
- **Nunca pongas secretos en `.claude/settings.json`**: se commitea.
- La documentación de Claude Code no aclara si `env` se combina variable por variable entre niveles. Si una variable global deja de aplicar en un proyecto con su propio `env`, repetila ahí.

---

## 2. Variables de entorno

Van en el bloque `env` de cualquiera de los archivos de settings. Los valores son texto.

| Variable | Default | Qué controla | Dónde conviene |
|---|---|---|---|
| `GUARD_CTX_LIMIT` | `80000` | Tokens de contexto del Tech Leader a partir de los que cierra la fase | Global; por proyecto en monorepos grandes |
| `GUARD_PHASE_AGENTS` | `15` | Subagentes en una conversación antes de cerrar la fase | Global |
| `GUARD_MAX_PARALLEL` | `2` | Subagentes corriendo al mismo tiempo | Global |
| `GUARD_MAX_REPEAT` | `3` | Llamadas idénticas seguidas (sin editar nada entre medio) antes de bloquear el loop | Global |
| `GUARD_TTL` | `900` | Segundos tras los que un subagente que no avisó que terminó se da por abandonado | Global |
| `GUARD_PENDING_TTL` | `60` | Segundos que se reserva un cupo para un subagente que todavía no arrancó | Global |
| `GDC_AGENT` | `1` (lo agrega el instalador) | Marca los comandos que lanza Claude Code; lo leen los [git hooks](git-policy.md) del proyecto | Global. No la pongas en tu terminal |
| `GDC_TOOLS_MIN_AGE_DAYS` | `7` | Días mínimos de publicación de una versión antes de instalarla (`0` = la última) | Global |
| `GDC_TOOLS_CHECK_EVERY_DAYS` | `7` | Cada cuántos días buscar versiones nuevas de las herramientas | Global |
| `GITHUB_TOKEN` o `GH_TOKEN` | — | Evita el límite de 60 consultas por hora a la API de GitHub al instalar herramientas | Global (secreto) |
| `HTTPS_PROXY`, `NO_PROXY` | — | Proxy corporativo para descargar herramientas | Global |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Carpeta de configuración de Claude Code | Variable del sistema, no en settings |

**Quién las lee:** los hooks corren dentro de Claude Code y reciben el `env` de los settings solos. `ensure-tools.js` también lee el `env` de los tres archivos cuando lo corrés desde la terminal (gana el valor de la terminal). `gdc-run.js` lanza `claude`, que carga los settings por su cuenta.

Ejemplos — global, en `~/.claude/settings.json`:

```json
{
  "env": {
    "GUARD_CTX_LIMIT": "100000",
    "GDC_TOOLS_MIN_AGE_DAYS": "3",
    "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxx"
  }
}
```

Un proyecto grande, para todo el equipo, en `.claude/settings.json`:

```json
{ "env": { "GUARD_CTX_LIMIT": "150000", "GUARD_PHASE_AGENTS": "20" } }
```

Una sola vez, desde la terminal:

```bash
GDC_TOOLS_MIN_AGE_DAYS=0 node ~/.claude/tools/ensure-tools.js --update                  # bash / Git Bash / macOS
$env:GDC_TOOLS_MIN_AGE_DAYS="0"; node $HOME/.claude/tools/ensure-tools.js --update      # PowerShell
```

Todas las variables con sus defaults: `~/.claude/tools/templates/settings.env.example.json`.

---

## 3. Comandos y claves del proyecto

Los agentes no adivinan comandos: los toman del `CLAUDE.md` del proyecto. Partí de una [plantilla](tools/templates.md) y copiá sus secciones "Comandos (gated-dev-crew)" y "Proyecto (gated-dev-crew)".

### Comandos

| Clave | ¿Obligatoria? | Para qué | Quién la usa |
|---|---|---|---|
| `build_cmd` | Sí | Compilar o verificar que compila | `dev-coder`, `debugger` |
| `test_cmd` | Sí | Tests unitarios; `{files}` se reemplaza por los archivos afectados | `unit-tester`, `debugger` |
| `cov_cmd` | No | Tests con reporte de cobertura (lcov, Istanbul JSON, coverage.py JSON o Cobertura) para [`changed-coverage`](tools/changed-coverage.md) | `unit-tester` |
| `e2e_cmd` | Para UI | Tests de UI con Playwright (o `integration_test` en Flutter); la app la levanta `webServer` | `qa` |
| `api_test_cmd` | Para API | Tests de API (Playwright `request`, pytest, WebApplicationFactory, Schemathesis…) | `qa` |
| `a11y_cmd` | No | Linter o escáner de accesibilidad (eslint-plugin-jsx-a11y, pa11y-ci…) | `ui-designer` |
| `base_url` | No | URL de la app si `playwright.config` no tiene `webServer` | `qa` |
| `fmt_cmd` | No | Formatear los archivos editados | `dev-coder` |
| `lint_cmd` | No | Linter; solo se miran los hallazgos en líneas nuevas | `dev-coder`, `sec-review` |
| `sast_cmd` | No | Análisis estático de seguridad; tiene que emitir SARIF | `sec-review`, `debugger` |
| `sca_cmd` | No | Vulnerabilidades en dependencias | `sec-review` |
| `secrets_cmd` | No | Búsqueda de secretos | `sec-review`, `debugger` |

Reglas:
- Comandos desde la raíz del repo.
- `sast_cmd`, `sca_cmd`, `secrets_cmd`: un solo comando, **sin pipes**; el agente lo corre con `diff-findings.js --run`.
- `lint_cmd` puede tener pipes; el agente agrega el filtro al final.
- `none` desactiva un chequeo (por ejemplo `sast_cmd: none` en Flutter).
- Falta `build_cmd`/`test_cmd`: el Tech Leader los pide una vez. Falta `e2e_cmd`/`api_test_cmd` en un task de UI/API: lo pide una vez; sin respuesta el task queda con `surface: none` y te lo anota.

### Claves del proyecto

| Clave | Default | Para qué |
|---|---|---|
| `platform` | — | `web`, `flutter`, `maui`, `wpf`, `unity`, `other`: qué checklist usa `ui-designer` |
| `a11y` | `none` | `WCAG2.2-A`, `WCAG2.2-AA`, `WCAG2.2-AAA`. Con `none` no hay review de accesibilidad ni escaneo axe |
| `design_tokens` | — | Archivo o carpeta de tokens del design system (lo lee y puede editar `ui-designer`) |
| `commit_policy` | `gated` | `gated`: los commits chicos los hace el agente; los grandes piden tu OK y llevan tu nombre. `human-only`: los agentes solo sugieren ([Política de git](git-policy.md)) |
| `agent_name`, `agent_email` | `Claude (gated-dev-crew)`, `noreply@anthropic.com` | Autor de los commits chicos |
| `review_max_lines`, `review_max_files` | `150`, `8` | Por encima, el commit necesita tu review (las líneas de tests no cuentan) |
| `review_globs` | ver `project.js` | Archivos críticos: cualquier cambio necesita tu review |
| `commit_lint` | `agents` | `all`: el git hook también valida los mensajes que escribís vos |
| `model_max`, `effort_max` | `opus`, `xhigh` | Techo de un subagente sin tu autorización |
| `test_budget_per_symbol` | `3` | Tests unitarios nuevos por función/método nuevo o modificado |
| `test_budget_max` | `10` | Tope de tests unitarios nuevos por task |
| `e2e_budget_max` | `8` | Tope de tests e2e/API nuevos por task |
| `unit_test_globs`, `e2e_globs`, `ui_globs`, `doc_globs` | ver `payload/tools/lib/project.js` | Qué archivos son de cada agente. Lista separada por comas (array en JSON). Reemplaza el default completo |

Las mismas claves valen en `.gdc/config.json` (le gana al `CLAUDE.md`). Un comentario al final de la línea (`a11y: none   # …`) se ignora.

`e2e_globs` se evalúa antes que `unit_test_globs`. Si tus specs de Playwright viven en `tests/` junto a los unitarios, movelos (`e2e/` o `*.e2e.ts`) o declaralos en `e2e_globs`.

---

## 4. Permisos

En un chat, Claude Code pide permiso para cada comando nuevo. Con `gdc-run.js` nadie puede responder: un comando no permitido se rechaza, el agente reporta `BLOCKED` y el ejecutor frena. Permití los comandos de antemano.

Global, en `~/.claude/settings.json` (las tools del equipo son las mismas en todos lados):

```json
{
  "permissions": {
    "allow": [
      "Bash(node ~/.claude/tools/*)",
      "Bash(git diff *)",
      "Bash(git status *)"
    ]
  }
}
```

Por proyecto, en `.claude/settings.json` (ejemplo JS/TS):

```json
{
  "permissions": {
    "allow": ["Bash(npx tsc *)", "Bash(npx vitest *)", "Bash(npx playwright test *)", "Bash(npx eslint *)", "Bash(npx prettier *)"]
  }
}
```

Las listas `allow` de distintos archivos se suman. Permitir acá un comando git de escritura no saltea la [política de git](git-policy.md): `guard.js` lo bloquea igual.

---

## 5. Modelos y esfuerzo

Cada agente fija su modelo y su esfuerzo en el encabezado:

```yaml
model: {{MODEL_SONNET}}   # payload/models.json
effort: medium
```

| Agente | Modelo | Effort | Override del Tech Leader por llamada |
|---|---|---|---|
| `tech-leader` / `/pipeline` | `claude-sonnet-5-6` | medium | — |
| `dev-coder` | `claude-sonnet-5-6` | medium | según el `level` del task |
| `unit-tester` | `claude-sonnet-5-6` | medium | modo `run` → `haiku` + `low` |
| `qa` | `claude-sonnet-5-6` | medium | modo `run` → `haiku` + `low` |
| `ui-designer` | `claude-sonnet-5-6` | medium | según `level` (`propose` complejo → `hard`) |
| `debugger` | `claude-sonnet-5-6` | high | según `level`; el segundo ciclo sube un nivel |
| `sec-review` | `claude-haiku-5-5` | low | task sensible → `sonnet` + `medium` |
| `documenter` | `claude-haiku-5-5` | low | — |

### Versiones de los modelos

`payload/models.json` es el único lugar con números de versión. Los agentes usan `{{MODEL_SONNET}}` y similares, que resuelve el instalador; el harness lee el mismo archivo. Cuando salga un modelo nuevo: cambiá el ID ahí y corré `node install.js`.

`claude-opus-5-6` y `claude-sonnet-5-6` necesitan Claude Code 2.1.354 o superior (te lo dice `node install.js --check`).

### Potencia por task

El Tech Leader pone un `level` a cada task y pasa `model` + `effort` en cada llamada. El hook le informa al agente con qué potencia corre.

| Level | Modelo / effort | Quién decide |
|---|---|---|
| `low` (y todo modo `run`) | `haiku` / `low` | Tech Leader |
| `std` | los del agente | Tech Leader |
| `hard` | `opus` / `high` | Tech Leader, o el agente lo pide con `REQUEST: power` (una vez por task) |
| `max` | `fable` / `max` | Solo vos: `autorizo dev-coder fable max T-003` |

El hook bloquea un brief `hard` lanzado con menos potencia, y todo lo que pase `model_max`/`effort_max` sin tu autorización. El `model` por llamada solo acepta alias; el `effort` por llamada necesita Claude Code 2.1.292 o superior. Si está definida `CLAUDE_CODE_EFFORT_LEVEL`, pisa a los dos.

**Global**: editá `payload/agents/<agente>.md` y corré `node install.js`.

**Por proyecto**: copiá el agente **instalado** al proyecto y editá la copia:

```bash
mkdir -p .claude/agents
cp ~/.claude/agents/dev-coder.md .claude/agents/dev-coder.md
```

Un agente del proyecto le gana al global con el mismo nombre. Copiá el instalado y no el de `payload/`: ya tiene las rutas y las reglas del Tech Leader resueltas. La copia del proyecto **no** se actualiza al reinstalar.

---

## 6. Instrucciones de los agentes y reglas globales

| Querés cambiar | Global | Por proyecto |
|---|---|---|
| Lo que hace un agente | `payload/agents/<agente>.md` + reinstalar | Copia en `.claude/agents/` |
| Reglas del Tech Leader (pipeline, fases, plan) | `payload/shared/tech-leader-core.md` + reinstalar (se incrusta en `tech-leader.md` y en `/pipeline`) | Copia de `~/.claude/agents/tech-leader.md` en `.claude/agents/` |
| Reglas para todas las sesiones | `payload/CLAUDE.md` + reinstalar | `CLAUDE.md` del proyecto |

En `~/.claude/CLAUDE.md` el instalador escribe entre `<!-- gated-dev-crew:start -->` y `<!-- gated-dev-crew:end -->`. **No edites dentro de los marcadores**: el bloque se reemplaza al reinstalar. Tus reglas propias van afuera.

---

## 7. Verificar que se aplicó

| Qué | Cómo |
|---|---|
| Qué archivos de settings cargó Claude Code | `/status` dentro de Claude Code, "Setting sources" |
| Errores en un settings | `claude doctor` |
| La instalación, incluido que los hooks corran de verdad | `node install.js --check` |
| Herramientas de análisis instaladas | `node ~/.claude/tools/ensure-tools.js --check` |
| Git hooks y política del proyecto | `node ~/.claude/tools/git-hooks.js status` |
| Qué cambió y si hacen falta tests | `node ~/.claude/tools/change-detect.js` |
| Plan en curso | `node ~/.claude/tools/gdc-run.js --status`, o `estado` en el chat |
| Consumo por agente | `node ~/.claude/tools/usage-report.js --last 3` |
