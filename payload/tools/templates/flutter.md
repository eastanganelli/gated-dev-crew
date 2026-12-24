<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
# <Proyecto> (Flutter / Dart)

## Estructura
- lib/: <qué hay>
- test/: flutter_test

## Comandos (gated-dev-crew)
build_cmd: flutter analyze --no-pub --no-fatal-infos --no-fatal-warnings
test_cmd: flutter test {files}
fmt_cmd: dart format {files}
lint_cmd: dart analyze --format=machine
sast_cmd: none
sca_cmd: {{CLAUDE_HOME}}/tools/bin/osv-scanner scan source -L pubspec.lock --format json
cov_cmd: flutter test --coverage {files}
e2e_cmd: flutter test integration_test/{files}

## Proyecto (gated-dev-crew)
project_type: mobile   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: flutter
a11y: WCAG2.2-AA   # none si no aplica
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- analysis_options.yaml con flutter_lints o very_good_analysis.
- Opengrep no tiene reglas maduras para Dart: la seguridad sale de los tests de qa, de code-reviewer
  en tasks sensibles y de gitleaks (secretos, siempre activo).
- build_cmd usa analyze porque compila el análisis completo en segundos; flutter build es lento para cada task.
- e2e con integration_test/ (o patrol). Accesibilidad en widget tests: `expect(tester, meetsGuideline(textContrastGuideline))`, `androidTapTargetGuideline`, `iOSTapTargetGuideline`, `labeledTapTargetGuideline`.
- cov_cmd deja coverage/lcov.info: changed-coverage.js lo lee solo.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
