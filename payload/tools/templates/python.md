<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
# <Proyecto> (Python)

## Estructura
- src/<paquete>/: <qué hay>
- tests/: pytest

## Comandos (gated-dev-crew)
build_cmd: python -m compileall -q src
test_cmd: python -m pytest -q {files}
fmt_cmd: ruff format {files}
lint_cmd: ruff check --output-format concise {files}
sast_cmd: {{CLAUDE_HOME}}/tools/bin/opengrep scan --config p/python --sarif --quiet {files}
sca_cmd: {{CLAUDE_HOME}}/tools/bin/osv-scanner scan source -r . --format json
cov_cmd: python -m pytest -q --cov --cov-report=json {files}
e2e_cmd: python -m pytest -q tests/e2e {files}
api_test_cmd: python -m pytest -q tests/api {files}

## Proyecto (gated-dev-crew)
project_type: webapi   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: web   # o other si no hay UI
a11y: none
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- En pyproject.toml, [tool.ruff.lint] select = ["E", "F", "B", "S"] — "S" son las reglas de seguridad (equivalen a bandit).
- SCA necesita versiones resueltas: uv.lock, poetry.lock o requirements.txt con versiones fijas.
- e2e con pytest-playwright (+ axe-playwright-python para accesibilidad); API con httpx/requests o Schemathesis (`st run openapi.yaml --checks all`) en api_test_cmd.
- cov_cmd necesita pytest-cov; deja coverage.json, que changed-coverage.js lee solo.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
