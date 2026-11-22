<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (el agente lo ejecuta con diff-findings --run). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-review. -->
# <Proyecto> (JavaScript / TypeScript)

## Estructura
- src/: <qué hay>
- tests/: vitest (o jest)

## Comandos (gated-dev-crew)
build_cmd: npx tsc --noEmit -p . --pretty false
test_cmd: npx vitest run {files}
fmt_cmd: npx prettier --write {files}
lint_cmd: npx eslint -f @microsoft/eslint-formatter-sarif {files}
sast_cmd: {{CLAUDE_HOME}}/tools/bin/opengrep scan --config p/javascript --config p/typescript --sarif --quiet {files}
sca_cmd: {{CLAUDE_HOME}}/tools/bin/osv-scanner scan source -L package-lock.json --format json

## Notas
- lint_cmd necesita la dependencia de desarrollo @microsoft/eslint-formatter-sarif (ESLint 9 ya no trae el formato unix).
- tsc --pretty false emite "ruta(l,c): error TSxxxx: …", que diff-findings entiende.
- Firebase/Firestore: las reglas de seguridad se prueban con el emulador, p. ej.
  test_cmd: npx firebase emulators:exec --only firestore "npx vitest run tests/rules"
  Ningún SAST ve errores de autorización en firestore.rules: marcar esos tasks sensitive: yes.
