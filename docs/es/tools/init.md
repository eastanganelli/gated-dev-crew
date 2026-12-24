# init.js

[English](../../en/tools/init.md) · **Español** · [Tools](README.md)

Te ayuda a escribir los comandos del proyecto (compilar, probar, lint, e2e…) en su `CLAUDE.md`, en cualquier lenguaje. El equipo los necesita: son los que deciden si un cambio está bien.

**La forma fácil**: escribí `/gdc-init` en Claude Code. Corre esta tool, busca en el repo lo que falta, te pregunta solo lo que no encontró y deja todo probado. Desde la terminal:

```bash
node ~/.claude/tools/init.js                             # detecta y muestra una propuesta; no escribe en los archivos de tu proyecto
node ~/.claude/tools/init.js --check                     # corre de verdad el build y los tests, y dice qué comandos andan
node ~/.claude/tools/init.js --set "test_cmd=make test"  # agrega o corrige un valor (se puede repetir)
node ~/.claude/tools/init.js --e2e                       # suma pruebas de UI y de API con Playwright
node ~/.claude/tools/init.js --apply                     # la guarda
node ~/.claude/tools/init.js --drop                      # descarta la propuesta
```

## Qué reconoce

| Familia | Cómo lo detecta |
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
| **Cualquier otro** | `Makefile`, `justfile`, `Taskfile.yml` o `mise.toml` con tareas `build` y `test` |

Si no hay nada de eso, nombra los lenguajes que ve, muestra como pistas los comandos que corre tu CI y pregunta. Sirve cualquier comando que termine solo y salga con un código distinto de 0 cuando falla.

También propone `setup_cmd` (instalar dependencias), `debug_cmd` (depurar en tu máquina) y `release_cmd` (compilar lo que entregás). Son opcionales; [`pipeline.js`](pipeline.md) los usa para la CI.

Siempre pregunta qué es el proyecto, aunque parezca obvio: `project_type`, `project_structure` y `project_context` ([claves](../configuration.md#claves-del-proyecto)). Para un servicio propone también `start_cmd`.

## Varios proyectos en un repo

Cada carpeta tiene sus comandos, escritos `clave[carpeta]`. Corren dentro de esa carpeta, con rutas relativas a ella:

```
build_cmd[api]: dotnet build
test_cmd[api]: dotnet test
test_cmd[apps/web]: npx vitest run {files}
```

Una carpeta sin comando propio usa el de la raíz. [`verify.js`](verify.md) corre solo los de las carpetas que tocó el task.

## Pruebas de UI y de API: `--e2e`

Si hay interfaz web o API y no hay pruebas, `--e2e` prepara una carpeta `e2e/` con Playwright. Prueba la app por HTTP, así que la app puede estar hecha en cualquier lenguaje:

- `playwright.config.js` levanta la app antes de las pruebas y la baja al terminar. Deduce el comando en los frameworks comunes; si no, pasale `--start "<comando>" --url http://localhost:<puerto>`. Con una ruta (`--url http://localhost:8080/health`) espera a que esa dirección responda.
- Una prueba de UI que abre la página de inicio y falla si hay errores, más un escaneo de accesibilidad si definiste `a11y`.
- Una prueba de API que controla que responda sin error del servidor.
- `e2e_cmd[e2e]` y `api_test_cmd[e2e]` en el `CLAUDE.md`.

Son un punto de partida: `qa` suma las que necesite cada task. Después de guardar, instalalo una vez: `cd e2e && npm install && npx playwright install chromium`. No pisa archivos existentes. Las apps móviles y de escritorio usan las herramientas de su plataforma (`integration_test` en Flutter, `src/androidTest` en Android…).

## Quién guarda la propuesta

Estos comandos son la vara con la que se mide al equipo, así que un agente no puede fijarlos solo. En un chat te muestra la propuesta y vos escribís `aprobar comandos`; la guarda el hook. En tu terminal, `--apply`. Mientras tanto espera en `.gdc/setup.json`, fuera de git.

- Nunca cambia un valor que ya tenés, salvo con `--set`, y ahí te muestra el anterior.
- El resto del `CLAUDE.md` queda como estaba, incluidos los finales de línea.
- En un chat, `--check` no corre los comandos que eligió el agente a mano hasta que los apruebes.

Exit `0` ok, `1` algún comando falló en `--check`, `2` error.
