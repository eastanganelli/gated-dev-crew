# pipeline.js

[English](../../en/tools/pipeline.md) · **Español** · [Tools](README.md)

Arma, revisa y corre los pipelines del proyecto: uno local con Docker Compose, GitHub Actions, GitLab CI y Azure Pipelines, en contenedores siempre que se puede. **La forma fácil**: `/gdc-devops`. Desde la terminal:

```bash
node ~/.claude/tools/pipeline.js                       # muestra qué armaría; no escribe nada
node ~/.claude/tools/pipeline.js --write --local       # npm run compile, debug, release… y compilar en contenedor
node ~/.claude/tools/pipeline.js --write --github      # lo crea (también --gitlab, --azure; varias a la vez)
node ~/.claude/tools/pipeline.js --check               # seguridad, versiones sin fijar, diferencias con el CLAUDE.md
node ~/.claude/tools/pipeline.js --run                 # corre la CI en tu máquina, en el contenedor de la nube
node ~/.claude/tools/pipeline.js --run api test        # un proyecto, un paso
node ~/.claude/tools/pipeline.js --run api setup release   # compila el entregable; queda en ci/out/
```

## Atajos: `npm run compile`

`--local` crea `ci/run.cjs`, un lanzador con todo lo que el proyecto sabe hacer, para no escribir nunca `cmake …`, `dotnet …` ni `docker compose …`:

```bash
npm run compile          # compila en tu máquina
npm run test
npm run debug            # depura con la herramienta de su lenguaje
npm run release          # compila lo que entregás
npm run docker:compile   # compila en un contenedor Linux y deja el resultado en ci/out/
npm run docker:test
npm run docker:debug     # depura dentro del contenedor; se cierra al salir del depurador
```

- Sirven **en cualquier lenguaje**, igual en Windows, macOS y Linux. Necesitan Node, que ya usan los hooks de Claude Code; no hay nada que instalar.
- Aparecen solo los que tienen sentido en el proyecto. `node ci/run.cjs` los muestra todos.
- Con varios proyectos en el repo: `npm run compile -- api`. Sin nombre, todos.
- Los comandos salen del `CLAUDE.md`. Si uno cambia ahí, `--check` lo dice.

### `npm run debug`, en cada lenguaje

Usa el depurador del lenguaje de cada proyecto, y al arrancar dice cómo seguir:

| Lenguaje | Qué abre |
|---|---|
| Python | pdb, en la terminal |
| Node, Deno | El inspector, a la espera de Chrome o de tu editor |
| Interfaces web (Vite, Next…) | El servidor de desarrollo; los puntos de corte van en el navegador |
| .NET | La app con símbolos, para asociarla desde Visual Studio o VS Code |
| Java, Kotlin, Spring | Espera al depurador en el puerto 5005 |
| Android, Flutter, Dart | La versión de depuración, con sus DevTools o Android Studio |
| C, C++, Rust | gdb o lldb si tenés alguno; si no, dice qué archivo abrir |
| Swift | lldb |
| PHP, Ruby, Elixir | Xdebug, rdbg, IEx |
| ESP32 y otras placas | `pio debug` u OpenOCD, con una sonda de depuración |

`npm run docker:debug` existe para Python, Ruby, Node, Deno, Java con Maven, C, C++ y Rust; en los demás, lo puede crear `devops`.

Se puede cambiar: `debug_cmd` en el `CLAUDE.md`, uno por carpeta si hay varios (`debug_cmd[api]`). Si no sabe cómo se depura un proyecto, lo dice y no crea el atajo.

### Cambiar lo que ejecuta un atajo

Cada atajo es un nombre y un comando, en `scripts` del `package.json`. Se pueden cambiar los dos, y [`devops`](../agents/devops.md) lo hace cuando se lo pedís ("que `docker:debug` abra el servidor y no el cliente"). A mano:

```bash
node ~/.claude/tools/pipeline.js --script "docker:debug=node ci/run.cjs docker:debug app servidor"
node ~/.claude/tools/pipeline.js --script "flash=node ci/flash.cjs"   # uno nuevo
node ~/.claude/tools/pipeline.js --script "flash="                    # borrarlo
```

Lo que cambies se conserva al regenerar los archivos. Si lo que está mal es el comando de compilar o probar, cambialo en el `CLAUDE.md`: lo siguen todos los atajos y la CI.

### Si el proyecto ya es Node

Su `package.json` sigue siendo suyo: no cambian sus scripts ni sus dependencias. Los atajos se suman con el prefijo `local:`, para no chocar con los tuyos: `npm run local:compile`, `npm run local:docker:compile`. Si un nombre `local:` ya está usado, queda como está.

Si no es Node, se crea en la raíz un `package.json` que solo tiene los atajos. No lleva dependencias, no hace falta `npm install`, y el equipo no confunde el proyecto con uno Node. En un proyecto Deno no se crea: usá `node ci/run.cjs compile`.

## Pipeline local: `--local`

Detrás de `npm run docker:compile` está `ci/compose.yaml`, que compila el proyecto en un contenedor Linux y deja el resultado en tu máquina. También sirve a mano, solo con Docker:

```bash
docker compose -f ci/compose.yaml run --rm app                    # compila; el resultado queda en ci/out/app/
docker compose -f ci/compose.yaml run --rm app setup build test   # otros pasos
```

- **El contenedor se cierra al terminar**, y se borra: ande, falle, se cuelgue (tope de 30 minutos) o lo cortes con Ctrl-C. Solo queda la caché de dependencias, en un volumen (la borra `docker compose -f ci/compose.yaml down -v`).
- **No toca tu carpeta**: la monta de solo lectura y la copia adentro. No copia tu `build/`, `node_modules/` y similares, porque son de tu sistema. El resultado queda a tu nombre, no al de root.
- **C y C++**: con CMake entrega lo que diga `install()`; si no hay esas reglas, o con Meson o un Makefile, los ejecutables y bibliotecas que encuentre, sin los de los tests.
- **El binario tiene que arrancar en tu máquina**: uno compilado en un Linux más nuevo que el tuyo falla con `GLIBC_… not found`. Si el tuyo es Linux, elige una imagen que le sirva y lo avisa. Si vas a pasar el binario a sistemas más viejos, elegí una imagen más vieja: `--image app=debian:bullseye`.
- El resultado es para Linux. Para Windows (`.exe`) u otra arquitectura, pedile a [`devops`](../agents/devops.md) una compilación cruzada.

## Servicios: `ci/services.yaml`

Solo una `webapp`, `webapi` o `webservice` queda andando, en cualquier lenguaje. Si [`project_type`](../configuration.md#claves-del-proyecto) dice que lo es, `--local` crea también `ci/services.yaml`, separado del que compila. Los atajos son `npm run docker:up`, `docker:logs` y `docker:down`; a mano:

```bash
docker compose -f ci/services.yaml up -d      # compilar y dejarlo andando
docker compose -f ci/services.yaml logs -f    # ver qué hace
docker compose -f ci/services.yaml down       # bajarlo
```

- Arranca con `start_cmd`, en el puerto que detecta o el que le des con `--port <proyecto>=<puerto>`. Solo responde desde tu máquina (`127.0.0.1`).
- Si se cae, vuelve, hasta 3 veces. Después de cambiar el código: `up -d --force-recreate`.
- Sin `project_type` no supone nada: todo compila y se cierra.
- Es para desarrollo. Para producción, pedile a [`devops`](../agents/devops.md) la imagen de la app.

## Una sola fuente para todas las plataformas

```
comandos del CLAUDE.md ─► ci/ci.sh ─► GitHub · GitLab · Azure · tu máquina
```

El archivo de cada plataforma solo dice cuándo correr, en qué imagen y qué guardar; los pasos están en `ci/ci.sh`. Por eso una falla de la nube se puede reproducir en tu máquina, y cambiar de plataforma no obliga a reescribir nada.

| Archivo | Qué es |
|---|---|
| `ci/ci.sh` | Los pasos de cada proyecto: `setup`, `lint`, `build`, `test`, `release`. Sus líneas `# gdc-ci` recuerdan la imagen y los entregables |
| `.github/workflows/ci.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml` | Un job por proyecto, en cada PR y en la rama principal. Con un tag `v*`, también los entregables |
| `ci/run.cjs`, `package.json` | Los [atajos](#atajos-npm-run-compile) |
| `ci/compose.yaml` | El pipeline local: compila y se cierra |
| `ci/services.yaml` | Los servicios, que quedan andando |
| `.github/dependabot.yml` | Actualiza cada semana las acciones fijadas, si no tenías uno |

Los comandos salen del [`CLAUDE.md`](../configuration.md#3-comandos-y-claves-del-proyecto): `setup_cmd`, `lint_cmd`, `build_cmd`, `test_cmd`, `release_cmd`, y `clave[carpeta]` en repos con varios proyectos. Si cambiás uno, `--check` lo dice y `--write --force` actualiza los archivos.

## Imágenes

Usa la imagen oficial del lenguaje, en la versión que declara el proyecto (`.nvmrc`, `global.json`, `pom.xml`, `requires-python`…) o, si no declara ninguna o solo un mínimo, la actual.

- `--image <proyecto>=<imagen>` elige otra y `--out <proyecto>=<archivos>` dice qué deja `release_cmd` (`bin:<carpeta>` = los binarios de esa carpeta). Las recuerda.
- Si no hay imagen oficial (Android, Flutter, Zig…), la pregunta.
- Xcode usa una máquina macOS, y WPF/MAUI/Windows Forms, una Windows: ningún contenedor Linux los compila. Quedan fuera de GitLab, donde esas máquinas dependen de tu plan. Unity necesita una licencia: pedíselo a `devops`.
- Azure exige glibc y bash en sus contenedores. Cuando la imagen no los tiene o hay que instalar algo, ese job corre directo en la máquina virtual.

## `--check`

Errores (exit `1`): acción sin fijar por hash, falta `permissions` o dice `write-all`, datos de una PR dentro de un comando, un secreto escrito en un archivo, imagen de `Dockerfile` sin versión, `ci/ci.sh` distinto del `CLAUDE.md`. Avisos: `|| true` y similares, `pull_request_target`, `curl | sh`, contenedores privilegiados, un contenedor que corre como root. También es error un contenedor de compilación que no se cierra (`restart`, `sleep infinity`), o algo en `ci/services.yaml` que no es un servicio.

En GitHub suma [actionlint](https://github.com/rhysd/actionlint) si está instalado (`ensure-tools.js actionlint`), y para el `Dockerfile`, [hadolint](https://github.com/hadolint/hadolint) si lo tenés. La sintaxis completa de GitLab y Azure solo se puede validar en su sitio; la tool lo avisa (`SALTADO`).

[`verify.js`](verify.md) la corre en cada task que toca estos archivos.

## `--run`

Necesita Docker o Podman. Trabaja sobre una copia de los archivos que ve git, como en la nube: si algo anda solo gracias a un archivo ignorado, falla acá primero. No deja nada en tu carpeta, salvo `ci/out/` cuando pedís `release`. La caché de dependencias queda en un volumen (`docker volume ls`, nombre `gdc-ci-…`).

`--timeout <segundos>` cambia el tope (540). Si otro agente está escribiendo código, el hook la hace esperar.

## Límites

- **Nunca publica ni despliega**, ni genera pasos que lo hagan. Pedíselos a [`devops`](../agents/devops.md).
- Nunca pisa un archivo que no haya creado ella.
- Las pruebas con Playwright entran en la CI si la app está en Node. Si está en otro lenguaje, `devops` puede armar una imagen con los dos.
- Con el repo en Azure Repos, las PR se validan con una política de rama: Azure ignora `pr:` en el archivo.

Exit `0` ok, `1` hallazgos o falla, `2` error.
