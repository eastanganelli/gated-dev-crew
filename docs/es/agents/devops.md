# devops

[English](../../en/agents/devops.md) · **Español** · [Agentes](README.md)

Arma y repara cómo se compila, depura, prueba y entrega el proyecto: pipelines locales, comandos de debug, contenedores y pipelines de GitHub Actions, GitLab CI y Azure Pipelines. Los mismos pasos corren en tu máquina, en un contenedor y en la nube.

- **Entrada**: `goal`, `targets` (`local`, `debug`, `container`, `github`, `gitlab`, `azure`), `files`, `acceptance`; opcionales `findings` (el error de un pipeline en rojo) y `cwd`.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Opus / high en tasks difíciles), máx. 25 turnos (el doble con `level: hard`).
- **Para usarlo sin un plan**: `/gdc-devops local`, `/gdc-devops github`, o `/gdc-devops` y el error de un pipeline en rojo.

## Qué hace

| `targets` | Resultado |
|---|---|
| `local` | Atajos para tu máquina, `npm run compile`, `debug`, `release`… ([cuáles](../tools/pipeline.md#atajos-npm-run-compile)), y un YAML que compila en un contenedor Linux y devuelve el binario a tu máquina ([cómo funciona](../tools/pipeline.md#pipeline-local---local)) |
| `debug` | `debug_cmd` y `release_cmd`, `.vscode/launch.json` y `tasks.json`, tareas de Makefile/justfile/Taskfile |
| `container` | `Dockerfile` en etapas, `.dockerignore`, `compose.yaml` para los servicios locales |
| `github`, `gitlab`, `azure` | El pipeline de la plataforma, generado por [`pipeline.js`](../tools/pipeline.md) y completado a mano donde haga falta: bases de datos, matrices, firma, publicación |

Parte de los comandos del `CLAUDE.md` y nunca escribe un comando de build o de test dentro del archivo de una plataforma. Si uno está mal o falta, lo informa y lo aprobás vos ([init](../tools/init.md)).

## Cómo trabaja

1. `pipeline.js` genera; el agente edita solo lo que el generador no cubre. No pisa un pipeline que escribiste vos: le suma.
2. `pipeline.js --check`: sin errores, y cada aviso corregido o explicado.
3. `pipeline.js --run`: lo corre en tu máquina, en el contenedor de la CI. Sin Docker ni Podman, dice que no se probó.

Con un pipeline en rojo, primero reproduce la falla en tu máquina y después hace el fix más chico, dos intentos como máximo. Si el problema está en el código o en un test, se lo pasa a `debugger`.

## Límites (aplicados)

- **Nunca publica ni despliega.** El hook bloquea `docker push`, `npm publish`, `kubectl apply`, `terraform apply`, `az … deploy` y similares, a él y a todos los agentes. Escribe el paso; lo corrés vos.
- Crea los atajos `npm run` y decide qué ejecuta cada uno. Del `package.json` cambia solo `scripts`, y en un proyecto Node, nunca los que el proyecto ya tenía.
- Escribe solo sus archivos (`ops_globs`): pipelines, contenedores, `ci/`, `.vscode/launch.json` y archivos de tareas. Nunca código del producto, tests ni docs.
- **Un contenedor que compila siempre se cierra.** Solo una `webapp`, `webapi` o `webservice` queda andando, en su propio archivo ([servicios](../tools/pipeline.md#servicios-ciservicesyaml)).
- Nunca escribe secretos: los nombra y te dice dónde crearlos. Para entrar a la nube prefiere OIDC antes que claves de larga duración.
- Acciones de terceros fijadas por hash, permisos mínimos, y publicación solo después de los tests y con aprobación humana.
- Nunca disfraza una falla de verde (`|| true`, `continue-on-error`…).

Todo cambio en pipelines o contenedores necesita tu OK antes del commit (`review_globs`).

## Salida

```
DONE: <task_id> — <resumen> — changed: <rutas>
ACCEPTANCE: <cumplidos>/<total> — unmet: <ítem>
CHECK: ok|<n> errors — RUN: ok|fail|not run — <por qué>
COMMANDS: <clave=valor para agregar o corregir>
HUMAN: <secreto, entorno o permiso que hay que crear, y dónde>
HANDOFF: <dev-coder|debugger> — <ruta:línea> — <qué>
```
