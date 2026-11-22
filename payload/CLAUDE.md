# Reglas globales

## Agentes
Solo estos: `tech-leader` (orquestador), `dev-coder`, `qa`, `debugger`, `sec-review`, `documenter`.
Nunca Explore, Plan, general-purpose ni otros integrados.
Los subagentes se invocan por nombre y solo desde `tech-leader` (CLI: `claude --agent tech-leader`) o desde la skill `/pipeline` (Desktop). Máximo 2 a la vez.
Comandos de build/test/lint y estructura: en el CLAUDE.md de cada proyecto.

## Herramientas
Opengrep, osv-scanner y gitleaks viven en `{{CLAUDE_HOME}}/tools/bin/`. Para ver solo lo nuevo: `<herramienta> | node {{CLAUDE_HOME}}/tools/diff-findings.js`. Si falta una: `node {{CLAUDE_HOME}}/tools/ensure-tools.js <herramienta>` una sola vez. Nunca instalar con curl, wget, winget, pip, npm -g ni similares. Si ensure-tools falla → reportar `BLOCKED: falta <herramienta>`.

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
- Máximo 10 nuevos por tarea: casos borde + OWASP Top 10:2025 aplicable. Nada trivial.
- Correr solo los tests afectados.

Sesión
- Una tarea, una conversación. `/clear` entre tareas.
- Planes largos: el Tech Leader los parte en fases y lleva el estado en `.gdc/plan.md`. Al cerrar una fase: `/clear` y `continuar`. Sin intervención: `node {{CLAUDE_HOME}}/tools/gdc-run.js`.
- Mismo error 2 veces: parar y reportar.
