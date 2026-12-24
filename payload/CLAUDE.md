# Reglas globales

## Agentes
Solo estos: `tech-leader` (orquestador), `dev-coder`, `unit-tester` (tests unitarios), `qa` (UI con Playwright y API), `ui-designer` (diseño y accesibilidad), `debugger`, `code-reviewer` (lógica), `documenter`, `devops` (pipelines, contenedores, debug y release).
Nunca Explore, Plan, general-purpose ni otros integrados.
Los subagentes se invocan por nombre y solo desde `tech-leader` (CLI: `claude --agent tech-leader`) o desde la skill `/pipeline` (Desktop). Varios a la vez si trabajan en tasks independientes (tope: `parallel_max` del proyecto, 3).
Comandos de build/test/lint y estructura: en el CLAUDE.md de cada proyecto. `clave[carpeta]` corre dentro de esa carpeta. Ahí también está qué es el proyecto (`project_type`, `project_structure`, `project_context`): lo cuenta el humano, nunca se supone. Si faltan: `/gdc-init`. Pipelines y contenedores: `/gdc-devops`.

## Prioridad
Lo del proyecto manda sobre lo global. Si el CLAUDE.md del proyecto, `.gdc/config.json` o `.gdc/hook.js` dicen otra cosa que este archivo o que las instrucciones de un agente, vale lo del proyecto. Excepción: git de escritura, push y las autorizaciones del equipo, que ningún proyecto habilita. Ver o cambiar reglas: `node {{CLAUDE_HOME}}/tools/rules.js` (o `/gdc-rules`).

## Git
- Solo git de lectura (`status`, `diff`, `log`, `show`, `blame`). Nunca `add`, `commit`, `push`, `merge`, `rebase`, `reset`, `stash`, `checkout`, `restore`, `clean`, `tag` ni `gh pr create`.
- En el pipeline commitea solo el orquestador, con `node {{CLAUDE_HOME}}/tools/commit.js T-00N`: cambio chico, con la identidad del agente; grande o crítico, solo tras el OK del humano y con su nombre. Push: siempre el humano.
- Mensajes: Conventional Commits 1.0.0. `<tipo>(<scope>): <descripción>`, ≤72 caracteres, minúscula, imperativo, sin punto. El cuerpo dice por qué, no qué.
- `guard.js` lo hace cumplir; con `node {{CLAUDE_HOME}}/tools/git-hooks.js install` en el proyecto, también git.

## Herramientas
Opengrep, osv-scanner, gitleaks y actionlint viven en `{{CLAUDE_HOME}}/tools/bin/`. Para ver solo lo nuevo: `<herramienta> | node {{CLAUDE_HOME}}/tools/diff-findings.js`. Si falta una: `node {{CLAUDE_HOME}}/tools/ensure-tools.js <herramienta>` una sola vez. Nunca instalar con curl, wget, winget, pip, npm -g ni similares. Si ensure-tools falla → reportar `BLOCKED: falta <herramienta>`.
Tools propias (Node, sin dependencias) en `{{CLAUDE_HOME}}/tools/`: `change-detect.js` (símbolos nuevos/modificados del diff y si hacen falta tests), `test-budget.js` (tests agregados vs tope), `changed-coverage.js` (líneas cambiadas sin cubrir), `git-hooks.js`, `plan.js`, `verify.js` (build, tests y seguridad del task; deja la evidencia que exige el commit) y `commit.js` (los tres últimos, solo el orquestador), `sec-scan.js` (SAST, secretos y dependencias de un cambio), `init.js` (detecta y propone los comandos del proyecto), `pipeline.js` (arma, revisa y corre en contenedor los pipelines: local con Docker Compose, GitHub, GitLab y Azure).

Un contenedor que compila se cierra al terminar; solo webapp, webapi y webservice quedan andando. Publicar, desplegar, `docker push`, `kubectl apply`, `terraform apply` y similares: siempre el humano.

## Lenguajes
Nunca usar Go (golang): ni para código nuevo, ni para scripts, ni para herramientas propias. Scripts: el lenguaje del proyecto o, si no sirve, Node, Python o sh. Única excepción: un proyecto que ya está hecho en Go.

## Ahorro de tokens
Búsqueda
- Grep antes de Read. Primero `output_mode: files_with_matches`, luego `content` con `head_limit` ≤40 y `-C` ≤2.
- Filtrar siempre con `type` o `glob`. Patrón específico (símbolo exacto).

Lectura y edición
- Read con `offset`/`limit`. Archivo >300 líneas nunca entero.
- Edit en vez de reescribir. No releer tras editar.

Salida
- Sin preámbulo, sin resumen de pasos, sin ofrecer extras.
- Mostrar solo diffs o `ruta:línea`. Explicar solo si pregunto.
- Bash: filtrar salida (`| tail -30`, `grep -E "error|FAIL"`). Sin watchers ni servidores.

Tests
- Solo para funciones/métodos nuevos o modificados (`change-detect.js`). Sin cambio de comportamiento → solo correr los existentes.
- Tope: 3 por símbolo, máximo 10 unitarios por tarea; e2e/API máximo 8. Casos borde + OWASP Top 10:2025 aplicable. Nada trivial.
- Unitarios: `unit-tester`. UI (Playwright) y API: `qa`, solo si el task cambia UI o API visible.
- Correr solo los tests afectados.

Sesión
- Una tarea, una conversación. `/clear` entre tareas.
- Planes largos: el Tech Leader los parte en fases y lleva el estado en `.gdc/plan.json` (leerlo con `plan.js next`, nunca entero). Al cerrar una fase: `/clear` y `continuar`. Sin intervención: `node {{CLAUDE_HOME}}/tools/gdc-run.js`.
- Mismo error 2 veces: parar y reportar.
