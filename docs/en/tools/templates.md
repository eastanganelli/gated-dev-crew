# Project templates

**English** · [Español](../../es/tools/templates.md) · [Tools](README.md)

To set up a project, start with `/gdc-init` ([init](init.md)): it works in any language. The templates are a reference for doing it by hand, with more notes per stack.

`~/.claude/tools/templates/` has a project `CLAUDE.md` per stack. Copy the "Comandos (gated-dev-crew)" and "Proyecto (gated-dev-crew)" sections into the root `CLAUDE.md` of your project and adjust them.

| Stack | File | Unit | e2e / API | Coverage | Accessibility |
|---|---|---|---|---|---|
| JavaScript / TypeScript | `js-ts.md` | Vitest/Jest | Playwright (`webServer`, `api` project) | Istanbul JSON | `@axe-core/playwright`, eslint-plugin-jsx-a11y |
| .NET | `dotnet.md` | xUnit/NUnit | Microsoft.Playwright, WebApplicationFactory | coverlet (Cobertura) | Deque.AxeCore.Playwright, `AutomationProperties` |
| Python | `python.md` | pytest | pytest-playwright, httpx, Schemathesis | coverage.py JSON | axe-playwright-python |
| Flutter / Dart | `flutter.md` | flutter_test | `integration_test/` (or patrol) | lcov | `meetsGuideline(...)` in widget tests |
| Unity | `unity.md` | Unity Test Framework (EditMode) | — (PlayMode if you add it) | — | `UnityEngine.Accessibility` (Unity 6+) |
| C/C++ PlatformIO (ESP32) | `cpp-platformio.md` | Unity (native env) | — | — | — |

Each template sets `platform`, `a11y` and `commit_policy: gated`, and ends with notes on the extra dev dependencies each command needs. Keys and commands are explained in [Configuration](../configuration.md#3-project-commands-and-keys).

`settings.env.example.json` lists every environment variable with its default.

Rules: commands run from the repo root, or inside the folder in `key[folder]`; `{files}` is replaced by the affected files; do not add the `diff-findings` filter yourself; `sast_cmd`, `sca_cmd` and `secrets_cmd` are single commands with no pipes; `none` disables a check.
