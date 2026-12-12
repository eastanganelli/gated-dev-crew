# Reglas globales

## Agentes
Solo estos: `tech-leader` (orquestador), `dev-coder`, `unit-tester` (tests unitarios), `qa` (UI con Playwright y API), `ui-designer` (diseño y accesibilidad), `debugger`, `sec-review`, `documenter`.
Nunca Explore, Plan, general-purpose ni otros integrados.
Los subagentes se invocan por nombre y solo desde `tech-leader` (CLI: `claude --agent tech-leader`) o desde la skill `/pipeline` (Desktop). Máximo 2 a la vez.
Comandos de build/test/lint y estructura: en el CLAUDE.md de cada proyecto.

## Git
- Los commits los hace el desarrollador humano. Nunca `git commit`, `add`, `push`, `merge`, `rebase`, `reset`, `stash`, `checkout`, `restore`, `clean`, `tag` ni `gh pr create`. Git de lectura (`status`, `diff`, `log`, `show`, `blame`) sí.
- Excepción: con `commit_policy: agent-as-dev` en el CLAUDE.md del proyecto, solo el orquestador commitea, con la identidad del git config del desarrollador. Nunca push.
- `guard.js` lo bloquea; con `node {{CLAUDE_HOME}}/tools/git-hooks.js install` en el proyecto, también lo bloquea git.

## Herramientas
Opengrep, osv-scanner y gitleaks viven en `{{CLAUDE_HOME}}/tools/bin/`. Para ver solo lo nuevo: `<herramienta> | node {{CLAUDE_HOME}}/tools/diff-findings.js`. Si falta una: `node {{CLAUDE_HOME}}/tools/ensure-tools.js <herramienta>` una sola vez. Nunca instalar con curl, wget, winget, pip, npm -g ni similares. Si ensure-tools falla → reportar `BLOCKED: falta <herramienta>`.
Tools propias (Node, sin dependencias) en `{{CLAUDE_HOME}}/tools/`: `change-detect.js` (símbolos nuevos/modificados del diff y si hacen falta tests), `test-budget.js` (tests agregados vs tope), `changed-coverage.js` (líneas cambiadas sin cubrir), `git-hooks.js`.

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
- Planes largos: el Tech Leader los parte en fases y lleva el estado en `.gdc/plan.md`. Al cerrar una fase: `/clear` y `continuar`. Sin intervención: `node {{CLAUDE_HOME}}/tools/gdc-run.js`.
- Mismo error 2 veces: parar y reportar.
