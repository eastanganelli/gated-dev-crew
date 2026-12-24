# Instalación

[English](../en/installation.md) · **Español** · [Índice](README.md)

## Requisitos

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (lo usan el instalador, los hooks y las tools; sin dependencias npm)

## Instalar

```bash
git clone https://github.com/<tu-usuario>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # opcional: muestra qué haría
node install.js
```

Reiniciá Claude Code. Después instalá las herramientas de análisis (o pasale `--tools` al instalador):

```bash
node ~/.claude/tools/ensure-tools.js
```

## Opciones

| Flag | Efecto |
|---|---|
| `--update` | Instala la última versión de la **rama principal** del repo en GitHub, y actualiza las herramientas de análisis si las tenés. Si esta carpeta está en otra rama, queda ahí, sin tocar. No vuelve a una versión más vieja salvo que lo pidas con `--branch`. |
| `--branch <rama>` | Con `--update`: instala otra rama, por ejemplo para probar un cambio antes de mergearlo. |
| `--check` | Verifica archivos, hooks (corre uno de verdad), node, git y la versión de Claude Code. |
| `--dry-run` | Muestra los cambios sin escribir nada. |
| `--uninstall` | Revierte todo lo instalado. |
| `--target <dir>` | Otra carpeta de config (default `~/.claude` o `$CLAUDE_CONFIG_DIR`). |
| `--no-settings` | No toca `settings.json` (sin hooks, denies ni `env`). |
| `--no-claude-md` | No toca `CLAUDE.md`. |
| `--no-read-deny` | No agrega los deny de `Read` (lockfiles, `node_modules`…). |
| `--tools` | Al terminar, instala las herramientas de análisis. |

## Qué se instala

| Pieza | Destino (`~/.claude/`) |
|---|---|
| 9 agentes | `agents/` |
| Skills `/pipeline`, `/gdc-init`, `/gdc-devops` y `/gdc-rules` | `skills/pipeline/`, `skills/gdc-init/`, `skills/gdc-devops/`, `skills/gdc-rules/` |
| `guard.js`, `run.sh` | `hooks/` |
| Tools y su librería compartida | `tools/`, `tools/lib/` |
| Plantillas de proyecto | `tools/templates/` |
| Reglas globales | un bloque delimitado en `CLAUDE.md` |
| Hooks, denies y `env.GDC_AGENT=1` | se fusionan en `settings.json` |

Denies: agentes integrados (Explore, Plan, general-purpose…) y lecturas de lockfiles, `node_modules` y carpetas de build.

## Linux y macOS

- **Sin `sudo`**: todo va a tu carpeta de usuario. El instalador no corre con sudo.
- **nvm, fnm, volta, asdf, mise, Homebrew**: Claude Code abierto desde el escritorio no carga el perfil de tu shell, así que node puede no estar en su `PATH`. Los hooks pasan por `hooks/run.sh`, que usa el node con el que instalaste y después busca en los lugares habituales.
- **Dotfiles**: si `~/.claude`, `settings.json` o `CLAUDE.md` son enlaces simbólicos, se actualiza el destino y el enlace queda. Los permisos se conservan.
- ¿Cambiaste de versión de node o lo moviste? `node install.js` otra vez. Para confirmar: `node install.js --check`.

## Seguridad del instalador

- Antes de pisar cualquier archivo, copia el original a `~/.claude/backups/gated-dev-crew-<fecha>/`.
- `settings.json` se **fusiona**: se conservan tu modelo, tema, plugins, permisos y valores de `env`. Si no es JSON válido, aborta sin tocarlo. Una clave de `env` que ya tenés nunca se pisa.
- `CLAUDE.md`: tus reglas se conservan; las nuestras van en un bloque entre `<!-- gated-dev-crew:start -->` y `<!-- gated-dev-crew:end -->` que se reemplaza al reinstalar.
- **Rutas portables**: los hooks quedan como `sh "$HOME/.claude/hooks/run.sh" …` (Linux/macOS) o `node "$HOME/.claude/hooks/guard.js" …`, que funciona igual con `sh` (macOS/Linux), Git Bash y PowerShell. Con `CLAUDE_CONFIG_DIR` usa `$CLAUDE_CONFIG_DIR/…`. Solo `--target` a otra carpeta escribe rutas absolutas (con aviso).
- Idempotente: reinstalar no duplica nada. `--uninstall` quita solo lo que agregó (incluidas las claves de `env`).
- Los agentes con el mismo nombre se reemplazan (con backup). Los archivos de una versión anterior que ya no existen (por ejemplo `sec-review`) se quitan (con backup).
- Migra las instalaciones hechas con el nombre anterior (`shipwright`).

## Reinstalar: qué se reemplaza y qué se conserva

| Se reemplaza | Se conserva |
|---|---|
| Los agentes de este equipo, `skills/pipeline/`, `skills/gdc-init/`, `skills/gdc-devops/`, `skills/gdc-rules/`, `hooks/guard.js`, `tools/*.js`, `tools/lib/`, `tools/templates/` | Tus otros agentes, skills y hooks |
| El bloque entre marcadores de `~/.claude/CLAUDE.md` | Tus reglas fuera del bloque |
| Los hooks de `guard.js` en `settings.json`; sus `permissions.deny` se agregan sin duplicar | Todo lo demás de `settings.json` |
| — | Todo lo de tus proyectos: `.claude/`, `CLAUDE.md`, `.gdc/`, git hooks |
| — | Tus reglas globales: `~/.claude/gdc.json` |
| — | Los binarios descargados en `~/.claude/tools/bin/` |

**No edites los archivos instalados** en `~/.claude/agents/` ni `~/.claude/tools/`. Para cambios globales editá `payload/` y reinstalá; para cambios de un proyecto usá los archivos del proyecto (ver [Configuración](configuration.md)).

## Después de instalar, por proyecto

1. Escribí `/gdc-init`: encuentra y prueba los comandos del proyecto, en cualquier lenguaje, y los guarda en su `CLAUDE.md` con tu OK ([init](tools/init.md)). A mano: copiá una [plantilla](tools/templates.md) y ajustala.
2. Opcional, recomendado: `node ~/.claude/tools/git-hooks.js install` (ver [Política de git](git-policy.md)).
3. Si vas a correr sin intervención, permití los comandos del proyecto en `.claude/settings.json` (ver [Configuración → Permisos](configuration.md#4-permisos)).

## Desinstalar

```bash
node ~/.claude/tools/git-hooks.js uninstall          # primero, en cada proyecto donde los instalaste
node ~/.claude/tools/ensure-tools.js --remove        # binarios descargados
node install.js --uninstall                          # desde la carpeta del repo
```
