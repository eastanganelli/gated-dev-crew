# Plantillas de proyecto

[English](../../en/tools/templates.md) · **Español** · [Tools](README.md)

Para preparar un proyecto, empezá con `/gdc-init` ([init](init.md)): sirve para cualquier lenguaje. Las plantillas son una referencia para hacerlo a mano, con más notas por stack.

`~/.claude/tools/templates/` tiene un `CLAUDE.md` de proyecto por stack. Copiá las secciones "Comandos (gated-dev-crew)" y "Proyecto (gated-dev-crew)" al `CLAUDE.md` de la raíz de tu proyecto y ajustalas.

| Stack | Archivo | Unit | e2e / API | Cobertura | Accesibilidad |
|---|---|---|---|---|---|
| JavaScript / TypeScript | `js-ts.md` | Vitest/Jest | Playwright (`webServer`, project `api`) | Istanbul JSON | `@axe-core/playwright`, eslint-plugin-jsx-a11y |
| .NET | `dotnet.md` | xUnit/NUnit | Microsoft.Playwright, WebApplicationFactory | coverlet (Cobertura) | Deque.AxeCore.Playwright, `AutomationProperties` |
| Python | `python.md` | pytest | pytest-playwright, httpx, Schemathesis | coverage.py JSON | axe-playwright-python |
| Flutter / Dart | `flutter.md` | flutter_test | `integration_test/` (o patrol) | lcov | `meetsGuideline(...)` en widget tests |
| Unity | `unity.md` | Unity Test Framework (EditMode) | — (PlayMode si lo agregás) | — | `UnityEngine.Accessibility` (Unity 6+) |
| C/C++ PlatformIO (ESP32) | `cpp-platformio.md` | Unity (entorno native) | — | — | — |

Cada plantilla define `platform`, `a11y` y `commit_policy: gated`, y termina con notas sobre las dependencias de desarrollo que necesita cada comando. Las claves y comandos se explican en [Configuración](../configuration.md#3-comandos-y-claves-del-proyecto).

`settings.env.example.json` lista todas las variables de entorno con su default.

Reglas: comandos desde la raíz del repo, o dentro de la carpeta en `clave[carpeta]`; `{files}` se reemplaza por los archivos afectados; no agregues vos el filtro `diff-findings`; `sast_cmd`, `sca_cmd` y `secrets_cmd` son un solo comando sin pipes; `none` desactiva un chequeo.
