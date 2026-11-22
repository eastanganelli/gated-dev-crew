# Gated Dev Crew

**Gated Dev Crew** es un equipo de desarrollo para [Claude Code](https://claude.com/claude-code): un **Tech Leader** que planifica y delega, y agentes especializados que implementan, testean, revisan seguridad, arreglan y documentan. Con guardas anti-loop, tope de subagentes en paralelo y herramientas de análisis que reportan solo lo que introdujo el cambio.

## Qué instala

| Pieza | Destino (`~/.claude/`) | Función |
|---|---|---|
| `tech-leader` | `agents/` | Orquestador: planifica, divide en tasks y fases, delega y lleva el plan en `.gdc/plan.md`. No escribe código. |
| `dev-coder` | `agents/` | Implementa un task; formatea y corrige el lint de sus propias líneas. |
| `qa` | `agents/` | Modo `write+run`: pocos tests (aceptación, bordes, OWASP Top 10:2025) solo si hubo comportamiento nuevo, y los corre. Modo `run`: solo corre los tests afectados. |
| `debugger` | `agents/` | Fix mínimo de causa raíz y verificación propia con los tests afectados. Nunca toca tests. |
| `sec-review` | `agents/` | SAST (Opengrep), secretos (gitleaks), SCA (osv-scanner) y lint, filtrados al diff. Una vez al final y en tasks sensibles. No edita. |
| `documenter` | `agents/` | Actualiza documentación, una sola vez al final del plan. |
| skill `/pipeline` | `skills/pipeline/` | Hace que la sesión actual actúe como Tech Leader (útil en Desktop). |
| `guard.js` | `hooks/` | Bloquea llamadas idénticas repetidas y limita a 2 subagentes simultáneos. Limita la escritura del Tech Leader a `.gdc/`, avisa cuando su contexto crece demasiado y, al abrir un chat, le indica si hay un plan en curso. |
| `gdc-run.js` | `tools/` | Ejecuta un plan fase por fase, cada fase en una sesión nueva de Claude Code, sin intervención. |
| `ensure-tools.js` | `tools/` | Instala y actualiza Opengrep (SAST), osv-scanner (SCA) y gitleaks (secretos) desde los releases oficiales de GitHub. |
| `diff-findings.js` | `tools/` | Filtra la salida de cualquier herramienta (SARIF, JSON de osv-scanner o líneas de linter) y deja solo lo que cae en líneas agregadas, incluidos archivos nuevos. |
| `usage-report.js` | `tools/` | Tokens y costo estimado por agente y modelo, a partir de los transcripts. |
| Plantillas | `tools/templates/` | `CLAUDE.md` de proyecto para .NET, Unity, C++/PlatformIO, Flutter, JS/TS y Python. |
| Reglas globales | bloque en `CLAUDE.md` | Solo estos agentes, ahorro de tokens. |
| Permisos | merge en `settings.json` | Deniega agentes built-in (Explore, Plan, general-purpose…) y lecturas de lockfiles/`node_modules`/builds. |

> **Configuración**: cómo ajustar límites, comandos, permisos, modelos e instrucciones de forma global o por proyecto, sin tocar código → [docs/CONFIGURACION.md](docs/CONFIGURACION.md).

## Requisitos

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (el instalador y los hooks lo usan)

## Instalación

```bash
git clone https://github.com/<tu-usuario>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # opcional: ver qué hará
node install.js
```

Reiniciá Claude Code y listo.

### Opciones

| Flag | Efecto |
|---|---|
| `--dry-run` | Muestra los cambios sin escribir. |
| `--uninstall` | Revierte todo lo instalado. |
| `--target <dir>` | Otra carpeta de config (default `~/.claude` o `$CLAUDE_CONFIG_DIR`). |
| `--no-settings` | No toca `settings.json` (sin hooks ni denies). |
| `--no-claude-md` | No toca `CLAUDE.md`. |
| `--no-read-deny` | No agrega los deny de `Read` (lockfiles, `node_modules`…). |
| `--tools` | Al terminar, instala las herramientas de análisis (ver abajo). |

### Seguridad del instalador

- Antes de pisar cualquier archivo, copia el original a `~/.claude/backups/gated-dev-crew-<fecha>/`.
- Migra solo instalaciones hechas con el nombre anterior (`shipwright`): reemplaza el bloque de `CLAUDE.md` y el manifiesto sin duplicar.
- `settings.json` se **fusiona**: no cambia tu modelo, tema, plugins ni permisos previos. Si no es JSON válido, aborta sin tocarlo.
- `CLAUDE.md`: tus reglas se conservan; las nuestras van en un bloque delimitado que se actualiza al reinstalar.
- **Rutas portables**: no escribe rutas de tu máquina. Los hooks quedan como `node "$HOME/.claude/hooks/guard.js" …`, que funciona igual con `sh` (macOS/Linux), Git Bash y PowerShell (Windows), y los agentes usan `~/.claude/…`. Podés copiar o sincronizar `~/.claude` entre máquinas y usuarios. Con `CLAUDE_CONFIG_DIR` usa `$CLAUDE_CONFIG_DIR/…`. Solo con `--target` a otra carpeta quedan rutas absolutas, con aviso. Reinstalar reemplaza los hooks con rutas absolutas de versiones anteriores, sin duplicarlos.
- Es idempotente: reinstalar no duplica nada. `--uninstall` quita solo lo que se agregó.
- Si ya tenés agentes con los mismos nombres, se reemplazan (con backup).
- Al reinstalar, quita (con backup) los archivos de una versión anterior que ya no existen, como `qa-test-author` y `qa-test-runner`.

## Herramientas de análisis

```bash
node ~/.claude/tools/ensure-tools.js            # instala o actualiza las 3
node ~/.claude/tools/ensure-tools.js --check    # estado, sin red
node ~/.claude/tools/ensure-tools.js --help
```

Quedan en `~/.claude/tools/bin/`.

**Plataformas**: Windows 10/11 (x64 y ARM64), macOS (Intel y Apple Silicon) y Linux (x64 y ARM64). Elige el binario oficial de cada OS y arquitectura; descomprime `.zip` y `.tar.gz` en JavaScript puro (no depende del `tar` del sistema, que en Git Bash no abre `.zip`). En Windows crea lanzadores para bash y `.cmd` (cmd/PowerShell); en ARM64, Opengrep usa el binario x64 emulado porque no hay build nativo. En macOS quita la cuarentena si existiera. `--platform <os-arch> --dir <carpeta>` baja para otra máquina. Las que ya vienen con cada SDK (`dotnet format`, `flutter analyze`, `pio check`, etc.) no se instalan acá.

- **Solo fuentes oficiales**: repos fijos (`opengrep/opengrep`, `google/osv-scanner`, `gitleaks/gitleaks`), solo HTTPS y solo hosts de GitHub.
- **Última versión estable con espera mínima**: ignora drafts y prereleases, e instala el release más nuevo con al menos 7 días publicado (`--min-age-days N`, `0` = la última). Un release comprometido suele retirarse en horas o días.
- **Verificación**: SHA-256 contra el digest de GitHub y contra el archivo de checksums del release (si existe); tienen que coincidir. Opengrep además se verifica con su firma Sigstore si `cosign` está instalado (`--require-signature` lo vuelve obligatorio).
- **Sin romper lo que anda**: prueba `--version` antes de reemplazar; si falla, queda la versión anterior.
- Busca versiones nuevas como mucho una vez por semana (`--update` fuerza). Respeta `HTTPS_PROXY`; con `GITHUB_TOKEN` evita el límite de la API. Estas variables se pueden poner en el bloque `env` de `settings.json` (global o del proyecto): ver [docs/CONFIGURACION.md](docs/CONFIGURACION.md#2-variables-de-entorno).
- Los subagentes del equipo no pueden instalar por su cuenta: `guard.js` les bloquea `curl -o`, `wget`, `curl | sh`, `winget`/`pip`/`npm -g`/`go install` y similares, y les indica usar `ensure-tools.js`.

### Solo lo nuevo: `diff-findings.js`

```bash
node ~/.claude/tools/diff-findings.js --tag SAST --require-json --run ~/.claude/tools/bin/opengrep scan --config p/python --sarif --quiet src
ruff check --output-format concise src | node ~/.claude/tools/diff-findings.js --tag CQ
```

Para SAST, SCA y secretos conviene `--run`: el script ejecuta la herramienta y, si falla (sin red, reglas que no bajan), sale con 2 en vez de decir "limpio". Con un pipe ese error se pierde: osv-scanner sin red devuelve JSON vacío.

Compara contra `HEAD` (`--base <ref>` para otra) y cuenta completos los archivos sin seguimiento. Imprime `ruta:línea [regla] mensaje`, una línea por hallazgo, y sale con 0 (limpio), 1 (hay nuevos) o 2 (error). Entiende SARIF, el JSON de osv-scanner (paquetes agregados o cambiados en lockfiles) y las salidas de clang-tidy, cppcheck, `pio check`, MSBuild/dotnet, `tsc`, dart/flutter analyze, ruff y similares.

## Modelos

Cada agente fija su modelo con el ID completo, para que no cambie solo cuando sale una versión nueva. Para subir de versión, editá el `model:` del agente.

| Agente | Modelo fijo | Effort | Override del Tech Leader por llamada |
|---|---|---|---|
| `tech-leader` / `/pipeline` | `claude-sonnet-5-5` | medium | — |
| `dev-coder` | `claude-sonnet-5-5` | medium | task difícil → `opus` + `high` |
| `qa` | `claude-sonnet-5-5` | medium | modo `run` → `haiku` + `low` |
| `debugger` | `claude-sonnet-5-5` | high | task difícil → `opus` + `high` |
| `sec-review` | `claude-haiku-5-5` | low | task sensible → `sonnet` + `medium` |
| `documenter` | `claude-haiku-5-5` | low | — |

Los overrides por llamada solo aceptan alias (`haiku`, `sonnet`, `opus`), que apuntan a la última versión de cada familia. Las versiones anteriores no ahorran: cuestan lo mismo o más por token que las 5.5.

## Medir tokens

```bash
node ~/.claude/tools/usage-report.js --last 3
```

`guard.js` anota cada subagente que termina en `~/.claude/tools/usage-log.jsonl`; el reporte lee los transcripts y suma por agente y modelo (input, caché, output y costo estimado con precios de API). Medí 2–3 tareas reales antes y después de cada cambio, y mirá también ciclos de `debugger` y escalados: ahorrar tokens no sirve si baja la calidad.

## Uso

```bash
claude --agent tech-leader          # CLI: sesión con el orquestador
```

En Desktop o en una sesión normal: `/pipeline <tarea>`.

Flujo:
1. Plan, con checkpoint si hay más de 3 tasks, ambigüedad o cambio de API.
2. Por task: `dev-coder` → `qa` (`write+run` si hubo comportamiento nuevo, `run` en Haiku si no) → `sec-review` si el task es sensible → `debugger` si algo falla, que verifica él mismo (máx. 2 ciclos, luego escala a humano).
3. Cierre: un `sec-review` sobre todo el cambio (SCA solo si cambiaron dependencias). Las vulnerabilidades de dependencias se listan para que decidas vos; los secretos encontrados se marcan para rotar. Después, un solo `documenter` si hubo cambio de API o visible al usuario.

Cada proyecto necesita su `CLAUDE.md` con la estructura y los comandos (`build_cmd`, `test_cmd`, `fmt_cmd`, `lint_cmd`, `sast_cmd`, `sca_cmd`, `secrets_cmd`). Partí de una plantilla de `~/.claude/tools/templates/`. Solo `build_cmd` y `test_cmd` son obligatorios.

## Planes largos: fases, chats nuevos y retomar

El Tech Leader guarda el plan en `.gdc/plan.md` del proyecto: tasks con estado (`pending`, `in-progress`, `done`, `blocked`, `escalated`, `skipped`), fases, decisiones, lo que necesita de vos y un traspaso de no más de 10 líneas. Es lo único que puede escribir: `guard.js` le bloquea cualquier otro archivo.

- **Fases**: agrupa hasta 4 tasks por fase. Cierra una fase antes de tiempo si el hook le avisa que su contexto pasó los 80k tokens (`GUARD_CTX_LIMIT`) o que ya lanzó 15 subagentes en esa conversación (`GUARD_PHASE_AGENTS`).
- **Chat nuevo**: al cerrar una fase te pide `/clear` y `continuar`. Al abrir un chat o hacer `/clear`, un hook le indica que hay un plan en curso, con las tasks abiertas.
- **Comandos**: `continuar` (sigue desde la primera task abierta; si una quedó a medias, el `dev-coder` revisa el diff antes de editar), `estado` (resumen sin ejecutar nada), `retomar T-00N <info>` (reabre una task bloqueada o escalada). Con `/pipeline`: `/pipeline continuar`.
- **Plan terminado**: queda `estado: completo` y una copia en `.gdc/archive/<id>.md`. Si preferís no versionar los planes, agregá `.gdc/` a tu `.gitignore`.

### Sin intervención: `gdc-run.js`

Dentro de un chat, Claude no puede hacer `/clear` ni abrir otro chat solo. `gdc-run.js` sí: corre cada fase en una sesión nueva de Claude Code (`claude -p --agent tech-leader`), con contexto limpio.

```bash
node ~/.claude/tools/gdc-run.js "agregar login con OAuth"   # planifica y ejecuta
node ~/.claude/tools/gdc-run.js                             # continúa el plan
node ~/.claude/tools/gdc-run.js --approve                   # aprueba un plan que pidió tu OK
node ~/.claude/tools/gdc-run.js --status
```

- **Modo desatendido**: el Tech Leader no pregunta nada. Si el plan necesita tu OK (más de 3 tasks, ambigüedad o cambio de API), lo deja en `esperando-ok` y el ejecutor frena. Lo que necesita de vos queda en "Para el humano".
- **Frenos**: plan completo, bloqueado o esperando tu OK; una sesión que no avanzó el plan; error de `claude`; o `--max-phases` (default 5).
- **Gasto**: `--max-budget-usd` por sesión (default 5). Lo controla Claude Code con su estimación.
- **Permisos**: por defecto `--permission-mode acceptEdits`. En modo no interactivo nadie puede aprobar comandos, así que los que corren los agentes (build, tests, herramientas de `~/.claude/tools/`) tienen que estar en `permissions.allow` de `settings.json`, o el agente reporta `BLOCKED` y el ejecutor frena por falta de avance. Nunca usa `bypassPermissions` por su cuenta.
- Lo que va después de `--` se pasa a `claude` tal cual.

## Notas

- Las instrucciones están en español rioplatense y el estilo de salida es "caveman" (comprimido). El plugin [caveman](https://github.com/JuliusBrussee/caveman) es **opcional**; sin él todo funciona igual.
- Para personalizar, editá los `.md` de `payload/` antes de instalar. Las reglas del Tech Leader viven en `payload/shared/tech-leader-core.md`; el instalador las incrusta en `tech-leader.md` y en la skill `/pipeline` (marcador `{{TECH_LEADER_CORE}}`), así no se desincronizan. En los `.md` del payload, `{{CLAUDE_HOME}}` se reemplaza al instalar por `~/.claude` (o `$CLAUDE_CONFIG_DIR`): no escribas rutas fijas.

## Licencia

MIT
