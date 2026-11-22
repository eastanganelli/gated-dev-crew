<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (el agente lo ejecuta con diff-findings --run). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-review. -->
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

## Notas
- La calidad de código sale del propio build: en Directory.Build.props activar
  <AnalysisLevel>latest-recommended</AnalysisLevel> y <EnforceCodeStyleInBuild>true</EnforceCodeStyleInBuild>.
  Las reglas CA2xxx/CA3xxx/CA5xxx cubren seguridad.
- SCA necesita lockfile: <RestorePackagesWithLockFile>true</RestorePackagesWithLockFile> (genera packages.lock.json).
