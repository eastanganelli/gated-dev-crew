<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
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
cov_cmd: npx vitest run --coverage --coverage.reporter=json {files}
e2e_cmd: npx playwright test --reporter=line {files}
api_test_cmd: npx playwright test --reporter=line --project=api {files}
a11y_cmd: npx eslint -f @microsoft/eslint-formatter-sarif {files}

## Proyecto (gated-dev-crew)
project_type: webapp   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: web
a11y: WCAG2.2-AA   # none si el proyecto no lo necesita
design_tokens: src/styles/tokens.css
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- lint_cmd necesita la dependencia de desarrollo @microsoft/eslint-formatter-sarif (ESLint 9 ya no trae el formato unix).
- tsc --pretty false emite "ruta(l,c): error TSxxxx: …", que diff-findings entiende.
- Firebase/Firestore: las reglas de seguridad se prueban con el emulador, p. ej.
  test_cmd: npx firebase emulators:exec --only firestore "npx vitest run tests/rules"
  Ningún SAST ve errores de autorización en firestore.rules: marcar esos tasks sensitive: yes.
- e2e/API con Playwright: `webServer` en playwright.config (levanta y baja la app en cada corrida), `trace: 'retain-on-failure'`, un project `api` para los tests de API. Specs en e2e/ o *.e2e.ts (si viven en otro lado: `e2e_globs:`).
- Accesibilidad: dependencia de desarrollo @axe-core/playwright; a11y_cmd con eslint-plugin-jsx-a11y (o vuejs-accessibility / eslint-plugin-svelte a11y) en la config de ESLint.
- cov_cmd deja coverage/coverage-final.json: changed-coverage.js lo lee solo.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
