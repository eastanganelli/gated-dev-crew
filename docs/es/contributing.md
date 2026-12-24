# Contribuir

[English](../en/contributing.md) · **Español** · [Índice](README.md)

Cómo está organizado el repo, qué convenciones sigue y cómo trabajar en él.

## Estructura del repo

```
install.js                 instalador (fusiona en ~/.claude, backups, manifiesto, desinstalar)
payload/                   todo lo que se instala
  agents/*.md              prompts de los agentes (front matter + instrucciones en inglés)
  shared/tech-leader-core.md   reglas del Tech Leader (español), se incrustan en tech-leader.md y en la skill
  skills/pipeline/SKILL.md     skill /pipeline
  skills/gdc-init/SKILL.md     skill /gdc-init
  skills/gdc-devops/SKILL.md   skill /gdc-devops
  skills/gdc-rules/SKILL.md    skill /gdc-rules
  hooks/guard.js           hooks (un script, un modo por evento)
  tools/*.js               tools de línea de comandos
  tools/lib/*.js           librería compartida (config del proyecto, lenguajes, diff, símbolos, verificación, política de git…)
  tools/templates/         CLAUDE.md de proyecto por stack + ejemplo de env
  CLAUDE.md                bloque de reglas globales
  models.json              versiones de los modelos, las usa el instalador
  settings.fragment.json   hooks, denies y env que se fusionan en settings.json
test/tools.test.js         tests de tools, librería y hooks (node:test)
test/bench.test.js         el benchmark mismo, con un Claude Code simulado
bench/                     tareas y corredor del benchmark (no se instala)
docs/en, docs/es           documentación, mismos nombres de archivo en los dos idiomas
```

## Principios

1. **Lo importante se aplica con código.** Si una regla protege el repo o ahorra trabajo real (git de escritura, zonas de escritura, tope de tests, orden del flujo), va en `guard.js` o en una tool, no solo en un prompt.
2. **Menos tokens.** Los agentes reciben briefs, no historial; las tools imprimen conteos y `ruta:línea`, nunca logs crudos; mejor una herramienta determinista que preguntarle a un modelo.
3. **Trabajo justo.** Nada de tests para código que no cambió, ni agentes que el tipo/`surface` del task no necesita.
4. **No sorprender al usuario.** El instalador fusiona y hace backup; los hooks fallan en abierto; el desarrollador aprueba todo commit grande y es el dueño de cada push.

## Convenciones

- **Solo Node, sin dependencias npm** en `payload/` e `install.js`: solo módulos `node:` integrados, CommonJS, compatible con Node 16 (nada de APIs más nuevas).
- **Multiplataforma**: Windows (cmd, PowerShell, Git Bash), macOS y Linux. Usá `path`, normalizá `\` a `/` para comparar, rutas sin distinguir mayúsculas en Windows, `windowsHide: true` al lanzar procesos.
- **Los hooks fallan en abierto**: cualquier error interno → exit 0. Bloquear con exit 2 y un mensaje claro por stderr que le diga al agente qué hacer. Tienen que ser rápidos (corren en cada llamada a una herramienta).
- **Tools**: un comentario de cabecera que sirve de `--help`; salida corta de una línea; códigos `0` ok, `1` hallazgos/se pasó del límite, `2` error.
- **Marcadores** en `payload/*.md`: `{{CLAUDE_HOME}}` (nunca escribas `~/.claude` literal) y `{{TECH_LEADER_CORE}}`, `{{MODEL_SONNET}}`… El instalador los resuelve.
- **Idiomas**: prompts de los agentes en inglés; reglas del Tech Leader, campos del plan y mensajes de las tools al usuario en español rioplatense; docs en los dos idiomas.
- **Los formatos de salida de los agentes** son un contrato con el Tech Leader: cambialos en los dos lados a la vez.
- Los prompts mantienen el estilo "Caveman Ultra", con las líneas de seguridad y gating escritas completas.

## Entorno de desarrollo

```bash
git clone https://github.com/<tu-usuario>/gated-dev-crew.git
cd gated-dev-crew
npm test                                   # tools, hooks y benchmark (Node 20+; con menos se saltean los del benchmark)
node install.js --dry-run
node install.js --target /tmp/claude-test  # probar una instalación real en otro lado
node install.js --target /tmp/claude-test --uninstall
```

Instalá en tu `~/.claude` real recién cuando pasen los tests; reinstalar reemplaza la versión anterior con backup.

### Probar un hook a mano

Los hooks leen un JSON por stdin:

```bash
echo '{"session_id":"t","cwd":"'"$PWD"'","tool_name":"Bash","tool_input":{"command":"git commit -m x"}}' \
  | node payload/hooks/guard.js loop; echo "exit $?"
```

Usá `agent_id` y `agent_type` para simular un subagente, y `CLAUDE_CONFIG_DIR=$PWD/payload` para correr `git-hooks.js` sin instalar.

## Cambios frecuentes

### Agregar o cambiar un agente

1. `payload/agents/<nombre>.md`: front matter (`name`, `description` en español, `tools`, `model`, `effort`, `maxTurns`), después Role, Precondition, Workflow, Constraints (con la línea de git de solo lectura), Output.
2. Sumalo a `Agent(...)` en `payload/agents/tech-leader.md`, a la regla 2 y al pipeline de `payload/shared/tech-leader-core.md`, y a la lista de `payload/CLAUDE.md`.
3. `guard.js`: agregalo a `CREW`; dale una zona de escritura en `scopedWrite` y, si hace falta, un gate en `flowGate`.
4. Tests en `test/tools.test.js` para su gate y su zona.
5. Docs: `docs/en/agents/<nombre>.md` y `docs/es/agents/<nombre>.md`, las tablas de agentes (`docs/*/agents/README.md`), `README.md` y `README.es.md`, y las tablas de modelos de `docs/*/configuration.md`.

Los agentes renombrados o quitados se limpian solos al reinstalar (con backup).

### Agregar una tool

1. `payload/tools/<nombre>.js` con comentario de cabecera (uso, opciones, salida, códigos de salida); la lógica compartida en `payload/tools/lib/`.
2. Tests en `test/tools.test.js`.
3. Docs: `docs/*/tools/<nombre>.md`, `docs/*/tools/README.md`, y los READMEs si la usa el usuario.
4. Si la usan los agentes, referenciala como `{{CLAUDE_HOME}}/tools/<nombre>.js` en sus prompts y en `payload/CLAUDE.md`.

### Agregar un lenguaje

1. `payload/tools/lib/detect.js`: una entrada en `DETECTORS` (qué archivos lo delatan y sus comandos). Ahí solo se leen archivos; nunca se ejecuta nada. Lo que no se puede deducir va en `missing`, como pregunta.
2. `payload/tools/lib/ops.js`: dependencias, debug, release, imagen de CI y cachés. Imagen oficial con versión fija; si no hay, `ask`.
3. `payload/tools/lib/changes.js`: cómo se declaran las funciones (`LANGS`) y cómo se cuentan los tests (`TEST_RES`).
4. Si sus tests viven en carpetas poco comunes, `unit_test_globs` o `e2e_globs` en `project.js`.
5. Un caso en los tests de lenguajes de `test/tools.test.js`, y la tabla de `docs/*/tools/init.md`.

### Actualizar las versiones de la CI

Las versiones por defecto de cada lenguaje están en `V`, en `payload/tools/lib/ops.js`; las acciones de GitHub, con su hash, en `ACTIONS`, en `payload/tools/lib/pipeline.js`. El hash sale de `git ls-remote https://github.com/<acción> 'refs/tags/<versión>*'`.

### Agregar una plantilla de stack

`payload/tools/templates/<stack>.md` con las mismas secciones que las demás ("Comandos", "Proyecto", "Notas"), y una fila en `docs/*/tools/templates.md`.

### Cambiar la política de git o la detección de símbolos

`payload/tools/lib/git-policy.js` y `payload/tools/lib/changes.js` funcionan con listas blancas y regex. Agregá un caso de test por cada patrón nuevo, permitido o bloqueado, antes de cambiar el código.

## Enviar cambios

- Rama desde `main`; un tema por pull request.
- Mensajes de commit en [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- Título y cuerpo según la [Política de git](git-policy.md#mensajes-conventional-commits-100); para validar uno: `node payload/tools/commit.js --lint "<título>"`.
- Un cambio de prompt, de modelo o del flujo: compararlo con el [benchmark](benchmark.md) (`--ref main --ref .`) y poner la tabla en el PR.
- Sumá el cambio a `docs/*/changelog.md`.
- Antes de abrir el PR: `npm test` pasa, `node install.js --dry-run` corre limpio, las docs están actualizadas en los dos idiomas y las tablas de los READMEs coinciden con el payload.
- Contá en el PR qué cambia para una instalación existente (archivos reemplazados, settings tocados, claves nuevas obligatorias).
