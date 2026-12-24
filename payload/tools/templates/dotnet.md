<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
# <Proyecto> (.NET)

## Estructura
- src/<Proyecto>/: <qué hay>
- tests/<Proyecto>.Tests/: xUnit/NUnit

## Comandos (gated-dev-crew)
build_cmd: dotnet build -nologo -v q -clp:NoSummary
test_cmd: dotnet test -nologo -v q --filter "FullyQualifiedName~<Clase>"
fmt_cmd: dotnet format --include {files}
lint_cmd: dotnet build -nologo -v q -clp:NoSummary
sast_cmd: {{CLAUDE_HOME}}/tools/bin/opengrep scan --config p/csharp --sarif --quiet {files}
sca_cmd: {{CLAUDE_HOME}}/tools/bin/osv-scanner scan source -r . --format json
cov_cmd: dotnet test -nologo -v q --collect:"XPlat Code Coverage"
e2e_cmd: dotnet test tests/<Proyecto>.E2E -nologo -v q --filter "FullyQualifiedName~<Clase>"
api_test_cmd: dotnet test tests/<Proyecto>.Api.Tests -nologo -v q --filter "FullyQualifiedName~<Clase>"

## Proyecto (gated-dev-crew)
project_type: webapi   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: web   # web | maui | wpf | other
a11y: WCAG2.2-AA   # none si no aplica
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- La calidad de código sale del propio build: en Directory.Build.props activar
  <AnalysisLevel>latest-recommended</AnalysisLevel> y <EnforceCodeStyleInBuild>true</EnforceCodeStyleInBuild>.
  Las reglas CA2xxx/CA3xxx/CA5xxx cubren seguridad.
- SCA necesita lockfile: <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile> (genera packages.lock.json).
- e2e con Microsoft.Playwright (NUnit/MSTest) + Deque.AxeCore.Playwright; API con WebApplicationFactory. Los proyectos *.E2E se reconocen como e2e (si usás otro nombre: `e2e_globs:`).
- MAUI/WPF: accesibilidad con AutomationProperties; ui-designer las revisa en el XAML.
- cov_cmd con coverlet.collector deja TestResults/<guid>/coverage.cobertura.xml: changed-coverage.js lo encuentra solo.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
