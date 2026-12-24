<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
# <Proyecto> (C/C++, PlatformIO / ESP32)

## Estructura
- src/, include/, lib/: <qué hay>
- test/: Unity (PlatformIO) — los unit tests corren en el entorno native

## Comandos (gated-dev-crew)
build_cmd: pio run -e <env>
test_cmd: pio test -e native -f <test_dir>
fmt_cmd: clang-format -i {files}
lint_cmd: pio check -e <env> --skip-packages --pattern {files}
sast_cmd: {{CLAUDE_HOME}}/tools/bin/opengrep scan --config p/c --sarif --quiet {files}
sca_cmd: {{CLAUDE_HOME}}/tools/bin/osv-scanner scan source -r . --format json

## Proyecto (gated-dev-crew)
project_type: firmware   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: other
a11y: none
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- pio check corre cppcheck (y clang-tidy si se configura check_tool = cppcheck, clangtidy en platformio.ini).
  Para seguridad sumar en platformio.ini: check_flags = clangtidy: --checks=bugprone-*,cert-*,clang-analyzer-*
- Fijar versiones exactas en lib_deps (owner/lib @ 1.2.3). osv-scanner detecta código C/C++ copiado en lib/.
- Necesita un entorno [env:native] para que pio test corra sin placa.
- Firmware sin UI ni API HTTP: surface: none (qa no se invoca). Si hay dashboard web, va en su propio proyecto JS/TS.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
