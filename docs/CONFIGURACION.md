# Configuración de Gated Dev Crew

Todo lo que se puede ajustar sin tocar el código, y dónde hacerlo para que aplique a **todos tus proyectos** (global) o a **uno solo** (por proyecto).

> En esta guía, `~/.claude` es la carpeta de configuración de Claude Code: `%USERPROFILE%\.claude` en Windows, o la que indique `CLAUDE_CONFIG_DIR` si la usás. `.claude/` (sin `~`) es la carpeta `.claude` dentro de un proyecto.

## Índice

1. [Qué se configura y dónde](#1-qué-se-configura-y-dónde)
2. [Variables de entorno](#2-variables-de-entorno)
3. [Comandos de cada proyecto](#3-comandos-de-cada-proyecto)
4. [Permisos (para que los agentes no se frenen)](#4-permisos-para-que-los-agentes-no-se-frenen)
5. [Modelos y esfuerzo de cada agente](#5-modelos-y-esfuerzo-de-cada-agente)
6. [Instrucciones de los agentes y reglas globales](#6-instrucciones-de-los-agentes-y-reglas-globales)
7. [Herramientas de análisis](#7-herramientas-de-análisis)
8. [Planes y fases (`.gdc/`)](#8-planes-y-fases-gdc)
9. [Qué pisa una reinstalación](#9-qué-pisa-una-reinstalación)
10. [Verificar que se aplicó](#10-verificar-que-se-aplicó)

---

## 1. Qué se configura y dónde

| Qué | Global (todos los proyectos) | Por proyecto |
|---|---|---|
| Límites de los hooks y de las herramientas (variables) | `env` en `~/.claude/settings.json` | `env` en `.claude/settings.json` o `.claude/settings.local.json` |
| Comandos de build, test, lint, SAST, SCA, secretos | — | `CLAUDE.md` del proyecto |
| Comandos que los agentes pueden correr sin pedir permiso | `permissions.allow` en `~/.claude/settings.json` | `permissions.allow` en `.claude/settings.json` o `.claude/settings.local.json` |
| Modelo y esfuerzo de un agente | `payload/agents/<agente>.md` + reinstalar | Copia del agente en `.claude/agents/` |
| Instrucciones de un agente | `payload/agents/<agente>.md` + reinstalar | Copia del agente en `.claude/agents/` |
| Reglas generales (ahorro de tokens, sesiones) | `payload/CLAUDE.md` + reinstalar | `CLAUDE.md` del proyecto |

### Los tres archivos de settings

| Archivo | Alcance | ¿Se versiona? | Usalo para |
|---|---|---|---|
| `~/.claude/settings.json` | Vos, en todos los proyectos de la máquina | No | Tus valores por defecto y secretos (`GITHUB_TOKEN`) |
| `.claude/settings.json` | Todos los que trabajan en ese proyecto | Sí, si querés compartirlo con el equipo | Valores que el proyecto necesita |
| `.claude/settings.local.json` | Vos, solo en ese proyecto | No: Claude Code lo excluye de git | Tus excepciones en ese proyecto |

**Prioridad** (de mayor a menor): configuración administrada por tu organización → `--settings` en la línea de comandos → `.claude/settings.local.json` → `.claude/settings.json` → `~/.claude/settings.json`. Si una variable aparece en más de un archivo, gana la del nivel más alto.

**Cuidados:**
- Son JSON estricto: sin comentarios ni comas finales. Un error de sintaxis hace que Claude Code ignore el archivo.
- La mayoría de los valores de `env` de un `.claude/settings.json` compartido se aplican recién cuando cada persona confía en la carpeta (el diálogo de confianza al abrirla).
- **Secretos nunca en `.claude/settings.json`**: se commitea. Ponelos en `~/.claude/settings.json` o en las variables de entorno del sistema.
- La documentación de Claude Code no aclara si el bloque `env` se combina variable por variable entre niveles. Si una variable global deja de aplicar en un proyecto que tiene su propio `env`, repetila en el archivo del proyecto.

---

## 2. Variables de entorno

Van en el bloque `env` de cualquiera de los tres archivos de settings. Los valores son texto, entre comillas.

| Variable | Default | Qué controla | Dónde conviene |
|---|---|---|---|
| `GUARD_CTX_LIMIT` | `80000` | Tokens de contexto del Tech Leader a partir de los que cierra la fase y pide un chat nuevo | Global; por proyecto si es un monorepo grande |
| `GUARD_PHASE_AGENTS` | `15` | Subagentes en una misma conversación antes de cerrar la fase | Global |
| `GUARD_MAX_PARALLEL` | `2` | Subagentes que pueden correr al mismo tiempo | Global |
| `GUARD_MAX_REPEAT` | `3` | Llamadas idénticas seguidas (sin editar nada entre medio) antes de bloquear el loop | Global |
| `GUARD_TTL` | `900` | Segundos tras los que un subagente que no avisó que terminó se da por abandonado | Global |
| `GUARD_PENDING_TTL` | `60` | Segundos que se reserva un cupo para un subagente que todavía no arrancó | Global |
| `GDC_TOOLS_MIN_AGE_DAYS` | `7` | Días mínimos de publicación de una versión antes de instalarla (`0` = la última) | Global |
| `GDC_TOOLS_CHECK_EVERY_DAYS` | `7` | Cada cuántos días se buscan versiones nuevas de las herramientas | Global |
| `GITHUB_TOKEN` o `GH_TOKEN` | — | Evita el límite de 60 consultas por hora a la API de GitHub al instalar herramientas | Global (secreto) |
| `HTTPS_PROXY`, `NO_PROXY` | — | Proxy corporativo para descargar herramientas | Global |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Carpeta de configuración de Claude Code | Variable del sistema, no en settings |

**Quién las lee:**
- Los hooks corren dentro de Claude Code y reciben el `env` de los settings automáticamente.
- `ensure-tools.js` también lee el `env` de los tres archivos cuando lo corrés desde la terminal, buscando el proyecto desde la carpeta actual. Si la variable además está en la terminal, gana la de la terminal.
- `gdc-run.js` lanza `claude`, que carga los settings por su cuenta.

### Ejemplos

Valores globales, en `~/.claude/settings.json` (se combina con lo que ya tengas en el archivo):

```json
{
  "env": {
    "GUARD_CTX_LIMIT": "100000",
    "GDC_TOOLS_MIN_AGE_DAYS": "3",
    "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxx"
  }
}
```

Un proyecto grande que necesita más contexto por fase, para todo el equipo, en `.claude/settings.json`:

```json
{
  "env": {
    "GUARD_CTX_LIMIT": "150000",
    "GUARD_PHASE_AGENTS": "20"
  }
}
```

Solo vos, en ese proyecto, en `.claude/settings.local.json`:

```json
{
  "env": {
    "GUARD_MAX_PARALLEL": "1"
  }
}
```

Una sola vez, desde la terminal:

```bash
GDC_TOOLS_MIN_AGE_DAYS=0 node ~/.claude/tools/ensure-tools.js --update        # bash / Git Bash / macOS
$env:GDC_TOOLS_MIN_AGE_DAYS="0"; node $HOME/.claude/tools/ensure-tools.js --update   # PowerShell
```

Hay un archivo con todas las variables y sus defaults en `~/.claude/tools/templates/settings.env.example.json`. Copiá solo las que quieras cambiar.

---

## 3. Comandos de cada proyecto

Los agentes no adivinan comandos: los toman del `CLAUDE.md` del proyecto. Partí de una plantilla:

| Stack | Plantilla |
|---|---|
| .NET | `~/.claude/tools/templates/dotnet.md` |
| Unity | `~/.claude/tools/templates/unity.md` |
| C/C++ con PlatformIO (ESP32) | `~/.claude/tools/templates/cpp-platformio.md` |
| Flutter / Dart | `~/.claude/tools/templates/flutter.md` |
| JavaScript / TypeScript | `~/.claude/tools/templates/js-ts.md` |
| Python | `~/.claude/tools/templates/python.md` |

Copiá la sección "Comandos (gated-dev-crew)" al `CLAUDE.md` de la raíz del proyecto y ajustala:

| Clave | ¿Obligatoria? | Para qué | Quién la usa |
|---|---|---|---|
| `build_cmd` | Sí | Compilar o verificar que compila | `dev-coder` |
| `test_cmd` | Sí | Correr tests; `{files}` se reemplaza por los archivos afectados | `qa`, `debugger` |
| `fmt_cmd` | No | Formatear los archivos editados | `dev-coder` |
| `lint_cmd` | No | Linter; solo se miran los hallazgos en líneas nuevas | `dev-coder`, `sec-review` |
| `sast_cmd` | No | Análisis estático de seguridad; tiene que emitir SARIF | `sec-review`, `debugger` |
| `sca_cmd` | No | Vulnerabilidades en dependencias | `sec-review` |
| `secrets_cmd` | No | Búsqueda de secretos | `sec-review`, `debugger` |

Reglas:
- Comandos desde la raíz del repo.
- `sast_cmd`, `sca_cmd` y `secrets_cmd`: un solo comando, **sin pipes**. El agente lo ejecuta a través del filtro `diff-findings.js`.
- `lint_cmd` puede tener pipes; el agente agrega el filtro al final.
- `none` desactiva un chequeo (por ejemplo, `sast_cmd: none` en Flutter, donde Opengrep no tiene reglas maduras para Dart).
- Si falta `sast_cmd`, `sca_cmd` o `secrets_cmd`, `sec-review` usa sus comandos por defecto. Si falta `build_cmd` o `test_cmd`, el Tech Leader te los pide una vez.

---

## 4. Permisos (para que los agentes no se frenen)

En un chat, Claude Code te pide permiso para cada comando nuevo. Con `gdc-run.js` (modo sin intervención) nadie puede responder: un comando no permitido se rechaza, el agente reporta `BLOCKED` y el ejecutor frena.

Permití de antemano los comandos de tu `CLAUDE.md` y las herramientas del equipo:

**Global**, en `~/.claude/settings.json` (las herramientas son las mismas en todos los proyectos):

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

**Por proyecto**, en `.claude/settings.json` (por ejemplo, JS/TS):

```json
{
  "permissions": {
    "allow": [
      "Bash(npx tsc *)",
      "Bash(npx vitest *)",
      "Bash(npx eslint *)",
      "Bash(npx prettier *)"
    ]
  }
}
```

Las listas de `allow` de los distintos archivos se suman, no se pisan. Los `allow` de un `.claude/settings.json` compartido aplican después de confiar en la carpeta. Para pasarle otro modo de permisos al ejecutor: `node ~/.claude/tools/gdc-run.js --permission-mode <modo>`.

---

## 5. Modelos y esfuerzo de cada agente

Cada agente fija su modelo y su esfuerzo en el encabezado de su archivo:

```yaml
model: claude-sonnet-5-5
effort: medium
```

| Agente | Modelo | Effort |
|---|---|---|
| `tech-leader` y la skill `/pipeline` | `claude-sonnet-5-5` | medium |
| `dev-coder` | `claude-sonnet-5-5` | medium |
| `qa` | `claude-sonnet-5-5` | medium |
| `debugger` | `claude-sonnet-5-5` | high |
| `sec-review` | `claude-haiku-5-5` | low |
| `documenter` | `claude-haiku-5-5` | low |

`model` acepta un ID completo (recomendado: no cambia solo cuando sale una versión nueva), un alias (`sonnet`, `opus`, `haiku`) o `inherit`. `effort` acepta `low`, `medium`, `high`, `xhigh` o `max`.

**Global**: editá `payload/agents/<agente>.md` en el repo (o `payload/skills/pipeline/SKILL.md`) y corré `node install.js`.

**Por proyecto**: copiá el agente **ya instalado** a la carpeta del proyecto y editá la copia:

```bash
mkdir -p .claude/agents
cp ~/.claude/agents/dev-coder.md .claude/agents/dev-coder.md
```

Un agente en `.claude/agents/` del proyecto le gana al de `~/.claude/agents/` con el mismo nombre. Copiá el instalado y no el de `payload/`: el instalado ya tiene las rutas y las reglas del Tech Leader incorporadas. La copia del proyecto **no se actualiza** al reinstalar; si actualizás el equipo, volvé a copiarla.

**Cambios por llamada**: el Tech Leader sube o baja el modelo de algunas llamadas (Haiku para `qa` en modo `run`, Sonnet para `sec-review` en tasks sensibles, Opus para tasks difíciles). Esa regla está en `payload/shared/tech-leader-core.md`, regla 9. Ahí solo se pueden usar alias.

---

## 6. Instrucciones de los agentes y reglas globales

| Querés cambiar | Global | Por proyecto |
|---|---|---|
| Lo que hace un agente | `payload/agents/<agente>.md` + reinstalar | Copia en `.claude/agents/` (ver sección 5) |
| Reglas del Tech Leader (pipeline, fases, plan) | `payload/shared/tech-leader-core.md` + reinstalar. Se incrusta en `tech-leader.md` y en `/pipeline` | Copia de `~/.claude/agents/tech-leader.md` en `.claude/agents/` |
| Reglas para todas las sesiones (ahorro de tokens, búsqueda, sesiones) | `payload/CLAUDE.md` + reinstalar | `CLAUDE.md` del proyecto |

Sobre `~/.claude/CLAUDE.md`: el instalador escribe sus reglas entre `<!-- gated-dev-crew:start -->` y `<!-- gated-dev-crew:end -->`. **No edites dentro de esos marcadores**: se reemplaza al reinstalar. Tus reglas propias van fuera del bloque y se conservan.

En los `.md` de `payload/`, usá `{{CLAUDE_HOME}}` en lugar de `~/.claude`: el instalador lo reemplaza por la ruta correcta para cada máquina. `{{TECH_LEADER_CORE}}` marca dónde se incrustan las reglas compartidas del Tech Leader.

---

## 7. Herramientas de análisis

`ensure-tools.js` instala Opengrep (SAST), osv-scanner (dependencias) y gitleaks (secretos) en `~/.claude/tools/bin/`. Son globales: una instalación sirve para todos los proyectos.

| Opción | Variable equivalente | Qué hace |
|---|---|---|
| `--min-age-days N` | `GDC_TOOLS_MIN_AGE_DAYS` | Días mínimos de publicación de una versión |
| `--check-every-days N` | `GDC_TOOLS_CHECK_EVERY_DAYS` | Cada cuánto buscar versiones nuevas |
| `--update` | — | Busca versiones nuevas ahora |
| `--require-signature` | — | Exige firma verificada (Opengrep, con `cosign` instalado) |
| `--check` | — | Muestra el estado sin usar la red |
| `--remove` | — | Borra las herramientas instaladas |
| `--platform <os-arch> --dir <carpeta>` | — | Descarga para otra máquina |

Qué reglas, paquetes y archivos analiza cada herramienta se define por proyecto, en `sast_cmd`, `sca_cmd` y `secrets_cmd` (sección 3).

---

## 8. Planes y fases (`.gdc/`)

El Tech Leader guarda el plan en `.gdc/plan.md` dentro de cada proyecto, y los planes terminados en `.gdc/archive/`.

- **Versionarlo o no**: commitearlo deja historia de qué se hizo y permite retomar desde otra máquina. Si preferís no hacerlo, agregá `.gdc/` al `.gitignore` del proyecto.
- **Tamaño de las fases**: por contexto con `GUARD_CTX_LIMIT` y por cantidad de subagentes con `GUARD_PHASE_AGENTS` (sección 2). El máximo de 4 tasks por fase es una regla del Tech Leader, en `payload/shared/tech-leader-core.md`.
- **Ejecutor sin intervención** (`gdc-run.js`): sus opciones son por corrida, no hay archivo de configuración.

| Opción | Default | Qué hace |
|---|---|---|
| `--max-phases N` | 5 | Sesiones como máximo en una corrida |
| `--max-budget-usd X` | 5 | Tope de gasto por sesión, según la estimación de Claude Code |
| `--permission-mode M` | `acceptEdits` | Modo de permisos de cada sesión (ver sección 4) |
| `--claude <cmd>` | `claude` | Ejecutable de Claude Code |
| `-- <args>` | — | Argumentos extra para `claude` |

---

## 9. Qué pisa una reinstalación

`node install.js` es idempotente y guarda un backup de todo lo que reemplaza en `~/.claude/backups/gated-dev-crew-<fecha>/`.

| Se reemplaza | Se conserva |
|---|---|
| `~/.claude/agents/` de este equipo, `skills/pipeline/`, `hooks/guard.js`, `tools/*.js` y `tools/templates/` | Tus otros agentes, skills y hooks |
| El bloque entre marcadores de `~/.claude/CLAUDE.md` | Tus reglas fuera del bloque |
| Los hooks de `guard.js` en `settings.json`; agrega (sin duplicar) sus reglas `permissions.deny` | Todo lo demás de `settings.json`: `env`, `permissions.allow`, tus `deny`, modelo, tema, plugins |
| — | Todo lo de los proyectos: `.claude/settings*.json`, `.claude/agents/`, `CLAUDE.md`, `.gdc/` |
| — | Las herramientas descargadas en `~/.claude/tools/bin/` |

Conclusión: **no edites los archivos instalados en `~/.claude/agents/` ni `~/.claude/tools/`**. Para cambios globales, editá `payload/` y reinstalá. Para cambios en un proyecto, usá los archivos del proyecto.

---

## 10. Verificar que se aplicó

| Qué | Cómo |
|---|---|
| Qué archivos de settings cargó Claude Code | `/status` dentro de Claude Code, línea "Setting sources" |
| Errores en un settings | `claude doctor` |
| Que las rutas sean portables | `node install.js --dry-run`: debe decir `Rutas: $HOME/.claude (portable)` |
| Herramientas instaladas | `node ~/.claude/tools/ensure-tools.js --check` |
| Qué variable ve `ensure-tools` | Correlo desde la carpeta del proyecto; las de la terminal ganan |
| Plan en curso | `node ~/.claude/tools/gdc-run.js --status`, o `estado` en el chat |
| Consumo por agente | `node ~/.claude/tools/usage-report.js --last 3` |
