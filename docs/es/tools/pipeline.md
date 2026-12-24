# pipeline.js

[English](../../en/tools/pipeline.md) · **Español** · [Tools](README.md)

Arma, revisa y corre los pipelines del proyecto: uno local con Docker Compose, GitHub Actions, GitLab CI y Azure Pipelines, en contenedores siempre que se puede. **La forma fácil**: `/gdc-devops`. Desde la terminal:

```bash
node ~/.claude/tools/pipeline.js                       # muestra qué armaría; no escribe nada
node ~/.claude/tools/pipeline.js --write --local       # compilar en un contenedor Linux y recibir el binario
node ~/.claude/tools/pipeline.js --write --github      # lo crea (también --gitlab, --azure; varias a la vez)
node ~/.claude/tools/pipeline.js --check               # seguridad, versiones sin fijar, diferencias con el CLAUDE.md
node ~/.claude/tools/pipeline.js --run                 # corre la CI en tu máquina, en el contenedor de la nube
node ~/.claude/tools/pipeline.js --run api test        # un proyecto, un paso
node ~/.claude/tools/pipeline.js --run api setup release   # compila el entregable; queda en ci/out/
```

## Pipeline local: `--local`

Crea `ci/compose.yaml`, que compila el proyecto en un contenedor Linux y deja el resultado en tu máquina. Desde ahí solo necesita Docker, no esta tool:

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

Solo una `webapp`, `webapi` o `webservice` queda andando, en cualquier lenguaje. Si [`project_type`](../configuration.md#claves-del-proyecto) dice que lo es, `--local` crea también `ci/services.yaml`, separado del que compila:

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
