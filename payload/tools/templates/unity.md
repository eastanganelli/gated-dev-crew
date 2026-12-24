<!-- Plantilla gated-dev-crew. Copiar al CLAUDE.md del proyecto y ajustar.
     Reglas: comandos desde la raíz del repo. {files} = archivos cambiados (los reemplaza el agente o verify.js).
     Los *_cmd van SIN el filtro: los agentes agregan "| node {{CLAUDE_HOME}}/tools/diff-findings.js" solos.
     sast_cmd, sca_cmd y secrets_cmd: un solo comando sin pipes (lo ejecuta sec-scan.js, sin shell). sast_cmd debe emitir SARIF. "none" desactiva un chequeo. Sin sca_cmd/secrets_cmd se usan los default de sec-scan.js. -->
# <Proyecto> (Unity)

## Estructura
- Assets/Scripts/: <qué hay>
- Assets/Tests/EditMode/, Assets/Tests/PlayMode/: Unity Test Framework

## Comandos (gated-dev-crew)
build_cmd: dotnet build <Proyecto>.sln -nologo -v q -clp:NoSummary
test_cmd: "<ruta a Unity>" -batchmode -nographics -projectPath . -runTests -testPlatform EditMode -testResults TestResults/editmode.xml -logFile -
fmt_cmd: dotnet format <Proyecto>.sln --include {files}
lint_cmd: dotnet build <Proyecto>.sln -nologo -v q -clp:NoSummary
sast_cmd: {{CLAUDE_HOME}}/tools/bin/opengrep scan --config p/csharp --sarif --quiet {files}
sca_cmd: none

## Proyecto (gated-dev-crew)
project_type: game   # webapp | webapi | webservice | cli | desktop | library | mobile | firmware | game | other
project_structure: <carpetas o módulos principales y qué hace cada uno>
project_context: <para qué es, quién lo usa, restricciones>
platform: unity
a11y: none   # Unity 6+: UnityEngine.Accessibility (lector de pantalla) si el proyecto lo pide
commit_policy: gated   # cambio chico: commitea el agente; grande o crítico: pide tu OK y va con tu nombre. human-only: solo sugiere

## Notas
- build_cmd/lint_cmd usan los .csproj que genera Unity (Preferences → External Tools → Regenerate project files).
- Agregar Microsoft.Unity.Analyzers para reglas específicas de Unity.
- -runTests sale solo al terminar: no agregar -quit. El resultado queda en TestResults/editmode.xml.
- Paquetes UPM: fijar versiones en Packages/manifest.json; no hay SCA confiable para UPM.
- Sin e2e/API: los tasks de UI quedan con surface: none salvo que agregues PlayMode tests como e2e_cmd.
- Git: mensajes en Conventional Commits. Para exigir la política también a nivel git: node {{CLAUDE_HOME}}/tools/git-hooks.js install
