# init.js

**English** · [Español](../../es/tools/init.md) · [Tools](README.md)

Helps you write the project's commands (build, test, lint, e2e…) in its `CLAUDE.md`, in any language. The crew needs them: they decide whether a change is good.

**The easy way**: type `/gdc-init` in Claude Code. It runs this tool, looks for what is missing in the repo, asks you only what it could not find, and leaves everything tested. From a terminal:

```bash
node ~/.claude/tools/init.js                             # detect and show a proposal; writes nothing to your project files
node ~/.claude/tools/init.js --check                     # really run build and tests, and say which commands work
node ~/.claude/tools/init.js --set "test_cmd=make test"  # add or correct a value (repeatable)
node ~/.claude/tools/init.js --e2e                       # add UI and API tests with Playwright
node ~/.claude/tools/init.js --apply                     # save it
node ~/.claude/tools/init.js --drop                      # discard the proposal
```

## What it recognizes

| Family | Detected by |
|---|---|
| JavaScript / TypeScript, Deno | `package.json` (npm, pnpm, yarn, bun; Vitest, Jest, Mocha, `node --test`…), `deno.json` |
| .NET, Unity | `.sln`, `.slnx`, `.csproj`; `ProjectSettings/` |
| Python | `pyproject.toml`, `requirements.txt`, `Pipfile`, `manage.py` (uv, Poetry, pipenv; pytest, unittest, Django) |
| Java, Kotlin, Android, Scala | `pom.xml`, `build.gradle(.kts)`, `build.sbt` |
| Go, Rust, Zig | `go.mod`, `Cargo.toml`, `build.zig` |
| PHP, Ruby, Elixir | `composer.json`, `Gemfile`, `mix.exs` |
| C / C++ | `CMakeLists.txt`, `meson.build`, `platformio.ini`, ESP-IDF, Arduino |
| Swift, Xcode, Flutter / Dart | `Package.swift`, `.xcodeproj`, `pubspec.yaml` |
| Haskell, OCaml, Terraform | `stack.yaml`, `*.cabal`, `dune-project`, `*.tf` |
| **Anything else** | `Makefile`, `justfile`, `Taskfile.yml` or `mise.toml` with `build` and `test` tasks |

If there is none of that, it names the languages it sees, shows as hints the commands your CI runs, and asks. Any command works as long as it ends by itself and exits with a non-zero code when it fails.

It also proposes `setup_cmd` (install dependencies), `debug_cmd` (debug on your machine) and `release_cmd` (build what you deliver). They are optional; [`pipeline.js`](pipeline.md) uses them for the CI.

It always asks what the project is, even if it looks obvious: `project_type`, `project_structure` and `project_context` ([keys](../configuration.md#project-keys)). For a service it also proposes `start_cmd`.

## Several projects in one repo

Each folder gets its own commands, written `key[folder]`. They run inside that folder, with paths relative to it:

```
build_cmd[api]: dotnet build
test_cmd[api]: dotnet test
test_cmd[apps/web]: npx vitest run {files}
```

A folder without its own command uses the root one. [`verify.js`](verify.md) runs only the ones for the folders the task touched.

## UI and API tests: `--e2e`

If there is a web interface or an API and no tests for it, `--e2e` prepares an `e2e/` folder with Playwright. It tests the app over HTTP, so the app can be written in any language:

- `playwright.config.js` starts the app before the tests and stops it afterwards. It works out the command for common frameworks; otherwise pass `--start "<command>" --url http://localhost:<port>`. With a path (`--url http://localhost:8080/health`) it waits for that address to answer.
- A UI test that opens the home page and fails on page errors, plus an accessibility scan if `a11y` is set.
- An API test that checks it answers without a server error.
- `e2e_cmd[e2e]` and `api_test_cmd[e2e]` in `CLAUDE.md`.

These are a starting point: `qa` adds the ones each task needs. After saving, install it once: `cd e2e && npm install && npx playwright install chromium`. It does not overwrite existing files. Mobile and desktop apps need their platform's own tools (`integration_test` in Flutter, `src/androidTest` in Android…).

## Who saves the proposal

These commands are the crew's yardstick, so an agent cannot set them alone. In a chat it shows you the proposal and you type `aprobar comandos`; the hook writes it. In your terminal, `--apply`. Meanwhile it waits in `.gdc/setup.json`, outside git.

- Values you already have are never changed, except with `--set`, and then it shows the old one.
- The rest of `CLAUDE.md` stays as it was, line endings included.
- In a chat, `--check` does not run commands the agent chose by hand until you approve them.

Exit `0` ok, `1` some command failed in `--check`, `2` error.
