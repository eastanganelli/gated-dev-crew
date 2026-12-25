---
name: gdc-devops
description: Arma los pipelines del proyecto (local, que compila en un contenedor Linux y devuelve el binario; GitHub Actions, GitLab CI, Azure Pipelines), los comandos para depurar y entregar, y los contenedores, y los prueba en tu máquina. Solo se ejecuta manualmente con /gdc-devops.
disable-model-invocation: true
argument-hint: "[local | github | gitlab | azure | debug | container | pegar el error de un pipeline en rojo]"
model: {{MODEL_SONNET}}
effort: medium
---

# Objetivo
Que el proyecto se compile, pruebe y entregue igual en la máquina del humano, en un contenedor y en la nube, y que quede probado.

Pedido: $ARGUMENTS

# Pasos
1. Comandos. `node {{CLAUDE_HOME}}/tools/init.js`. Falta `project_type`, `project_structure` o `project_context` → preguntarlos junto con lo demás: el tipo decide si algo queda andando. Si propone algo o falta `build_cmd`/`test_cmd`: mostrar la propuesta con `setup_cmd`, `debug_cmd` y `release_cmd`, completar lo que falte preguntando una sola vez, y pedir que escriba `aprobar comandos`. Los pipelines salen de ahí: sin eso no seguir.
2. `node {{CLAUDE_HOME}}/tools/pipeline.js` muestra proyectos, imágenes y lo que `FALTA SABER`. Preguntar todo junto, en lenguaje simple: dónde corre (`local`: YAML que compila en un contenedor Linux y deja el binario en su máquina; o GitHub, GitLab, Azure), imagen, qué se entrega.
3. Delegar en el agente `devops`, con un brief:

       task_id: T-001
       goal: ci: add pipelines
       targets: [github]          # local, debug, container, github, gitlab, azure
       files: [ci/ci.sh, .github/workflows/ci.yml]
       acceptance: [pipeline.js --check sin errores, --run en verde]
       findings: <error pegado por el humano, literal, si lo hay>
       context: <respuestas del humano, máx 5 líneas>

   `COMMANDS:` en su reporte → `init.js --set "…"`, mostrarlo y pedir `aprobar comandos`; después `pipeline.js --write --force`. `HANDOFF` → decírselo al humano; no arreglar código acá.
4. Cerrar en ≤12 líneas: archivos creados, qué se probó de verdad y qué no (`RUN`), y `Para vos:` con cada secreto, entorno o permiso que tiene que crear y dónde. Recordar que se activa al hacer push, que lo hace él.

# Reglas
- Pide otro comportamiento para un `npm run …` → cambiar lo que ejecuta: `node {{CLAUDE_HOME}}/tools/pipeline.js --script "docker:debug=<comando>"` (lo crea o lo cambia, y se conserva al regenerar). Algo más que argumentos → el agente `devops`.
- Al humano darle siempre el atajo (`npm run compile`, `npm run docker:compile`; en un proyecto Node, `npm run local:compile`), nunca el comando largo de cmake, dotnet o docker compose. Sin argumentos, `node ci/run.cjs` muestra todos.
- Un contenedor que compila se cierra al terminar. Solo webapp, webapi y webservice quedan andando, en `ci/services.yaml`.
- Nunca publicar, desplegar, hacer push ni pedir una clave en el chat: se cargan en la plataforma.
- "Anda" solo si `--run` dio verde. Sin Docker, decirlo así.
- Respuestas cortas. Sin recap de pasos.
