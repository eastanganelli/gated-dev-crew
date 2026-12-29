# Historial de cambios

[English](../en/changelog.md) · **Español** · [Índice](README.md)

## 3.3.0

- **Un agente cortado ya no traba el plan**: si termina por límite de turnos, error o cancelación, su cupo se libera solo. Si igual queda tomado, escribí `liberar T-001`. Ver [Gate de equipo](hooks.md#gate-de-equipo).
- **Un agente sin turnos entrega lo que hizo**: el hook le avisa antes y le reserva el último para el reporte. Con `level: hard` o `max` tiene el doble. Ver [Turnos](hooks.md#turnos).
- Corregido: el fin de un agente podía liberar el cupo de otro que seguía trabajando.
- Corregido: `plan.js` y el hook no veían que una carpeta y algo de adentro son lo mismo, y daban los dos tasks como listos a la vez.
- `plan.js check` avisa si un task declara carpetas o más de 5 archivos.
- `plan.js note` y `human` rechazan una línea de más de 600 caracteres en vez de cortarla, y `next` marca las notas de tasks ya cerrados.

## 3.2.0

- **El Tech Leader puede usar la consola**: corre `node`, `npm run`, `npm test`, los comandos del proyecto y todo lo que solo mira. Antes solo tenía git y las tools del equipo.
- **Para lo demás te pregunta**, en el aviso de permisos de Claude Code y con el motivo. `autorizo consola <comando>` saca la pregunta por esta sesión. Ver [Consola del Tech Leader](hooks.md#consola-del-tech-leader).
- Git de escritura, push, publicar y desplegar siguen bloqueados.
- Corregido: el Tech Leader podía escribir archivos con `cat > archivo` sin que nadie se enterara. Ahora pregunta.
- Corregido: `2>&1` y las rutas de Windows entre comillas (`"C:\Users\…"`) hacían fallar comandos válidos.

## 3.1.0

- **Un comando corto para todo en tu máquina**: `npm run compile`, `test`, `debug`, `release` y `docker:compile`, en cualquier lenguaje. Los crea [`pipeline.js --local`](tools/pipeline.md#atajos-npm-run-compile), en `ci/run.cjs`.
- En un proyecto Node llevan el prefijo `local:`, y no se tocan sus scripts.
- `npm run docker:debug` depura dentro del contenedor, que se cierra al salir.
- Lo que ejecuta cada atajo se puede cambiar (`pipeline.js --script`), y se conserva al regenerar.
- `npm run debug` usa el depurador del lenguaje de cada proyecto, y dice cómo conectarse.
- Un proyecto al que le falta la imagen (Flutter, por ejemplo) también recibe sus atajos, sin los de contenedor.

Para tenerlos en un proyecto que ya tenía pipeline local: `node ~/.claude/tools/pipeline.js --write --local --force`.

## 3.0.0

### Nuevo

- **Preparar un proyecto en cualquier lenguaje**: [`/gdc-init`](tools/init.md) e `init.js` detectan cómo se compila y se prueba, corren los comandos de verdad y los guardan con tu OK. Si no hay pruebas de UI o de API, las preparan.
- **[`devops`](agents/devops.md)** y `/gdc-devops`: comandos para depurar y entregar, contenedores, un pipeline local que compila en un contenedor Linux y devuelve el binario, y pipelines de GitHub Actions, GitLab CI y Azure Pipelines. [`pipeline.js`](tools/pipeline.md) los arma con tus comandos y los corre en tu máquina, en el mismo contenedor.
- **Comandos por carpeta**: `build_cmd[api]: …`, para repos con varios proyectos o lenguajes.
- **Trabajo en paralelo**: el Tech Leader busca los tasks que pueden ir a la vez y lanza varios `dev-coder` juntos. Ver [Trabajar en equipo](workflow.md#trabajar-en-equipo).
- **Verificado antes de cada commit**: [`verify.js`](tools/verify.md) corre build, tests, lint y búsqueda de secretos sin agente, y `commit.js` se niega sin su evidencia.
- **[`code-reviewer`](agents/code-reviewer.md)**: un agente nuevo que lee la lógica de los cambios grandes o críticos.
- **[`sec-scan.js`](tools/sec-scan.md)**: código inseguro, secretos y dependencias vulnerables, sin agente.
- **[Benchmark](benchmark.md)**: calidad, costo y tiempo del equipo sobre tareas fijas.
- `change-detect` y el tope de tests entienden también PHP, Ruby, Swift, Kotlin, Scala y Elixir. En otros lenguajes, si no reconoce ninguna función, cuenta el archivo.
- **El Tech Leader pregunta qué es el proyecto** antes de construir nada: tipo, estructura y contexto.
- **Los contenedores que compilan siempre se cierran**; solo una webapp, webapi o webservice queda andando, en `ci/services.yaml`.
- **Lo del proyecto tiene prioridad sobre lo global**: reglas por agente, claves y un hook propio ([`rules.js`](tools/rules.md), `/gdc-rules`).

### Cambia

- `unit-tester` y `qa` ya no se lanzan solo para correr tests existentes.
- `documenter` escribe en prosa completa, controla lo que cita y no reescribe páginas enteras por su cuenta.
- `debugger` no puede silenciar un hallazgo con un comentario.
- Hasta 3 agentes a la vez (eran 2), con `parallel_max`.
- Un commit en review, o un task bloqueado, ya no frena a los que no dependen de él.
- `usage-report` usa el precio real de lectura de caché de cada modelo. Los reportes nuevos muestran menos costo que los viejos en Sonnet, Opus y Fable: es una corrección, no un ahorro.
- Un agente se da por perdido a los 30 minutos (eran 15), y `gdc-run.js` espera hasta una hora a los que siguen en segundo plano (el default de Claude Code es 10 minutos).
- Ningún agente puede publicar, desplegar ni cambiar la nube: lo bloquea el hook.
- El equipo no escribe Go, tampoco en scripts, salvo en proyectos que ya están en Go.
- `install.js --update` instala siempre la rama principal del repo, esté en la rama que esté la carpeta. `--branch` instala otra.

### Se quita

- El agente `sec-review`, reemplazado por `sec-scan.js` y `code-reviewer`.
- La carpeta `harness/` y la variable `GDC_HARNESS`, que apagaba los hooks.

### Actualizar desde 2.x

1. `node install.js --update`. Quita `sec-review` solo, con backup.
2. En cada proyecto, `/gdc-init`: conserva tus comandos y sugiere lo que falte. También te va a pedir el tipo, la estructura y el contexto del proyecto, que ahora son obligatorios. Sin `build_cmd` ni tests, cada commit de código del equipo va a pedir tu OK.
3. `GUARD_MAX_PARALLEL` en tu `settings.json` ahora solo vale en los proyectos que no fijan `parallel_max`. Sacala para usar el default nuevo.
4. Si copiaste un agente al `.claude/agents/` de un proyecto, copialo de nuevo: el viejo no conoce los pasos nuevos.
5. Un plan sin terminar sigue funcionando. Para volver a no exigir verificación en un proyecto: `verify: off`.

## 2.0.0

- Commits del equipo: los chicos como el agente, los grandes con tu OK y tu nombre (`commit_policy: gated`).
- Autorizaciones temporales desde el chat, por una sesión.
- Plan compacto en `.gdc/plan.json`, manejado con `plan.js`. Un `plan.md` sin terminar se convierte con `plan.js migrate`.
- `unit-tester` separado de `qa`, y `ui-designer` nuevo.
