# tech-leader

[English](../../en/agents/tech-leader.md) · **Español** · [Agentes](README.md)

El orquestador. Planifica, extrae requerimientos, divide el trabajo en tasks y fases, delega, aplica los gates de orden y lleva el plan en `.gdc/plan.json` para poder cortar y retomar entre chats. Nunca escribe código, tests, docs ni fixes.

- **Arranque**: `claude --agent tech-leader`, o `/pipeline <tarea>` (la skill hace que la sesión actual actúe como Tech Leader con las mismas reglas).
- **Herramientas**: `Agent` (solo los siete agentes del equipo), `Read`, `Grep`, `Glob`, `Write` (solo `.gdc/plan.json`, aplicado por el hook), `Bash` (solo git de lectura, `plan.js` y `commit.js`, aplicado por el hook).
- **Modelo**: `claude-sonnet-5-6`, effort medium, caché de 1 h (el hilo principal espera mientras corren los subagentes).
- **Reglas**: `payload/shared/tech-leader-core.md`, que el instalador incrusta en `tech-leader.md` y en la skill `/pipeline`.

## Qué decide

- Por task: `files`, `accept`, `sensitive`, `level`, el `title` (su tipo de commit) y `surface` (`ui`, `api`, `both`, `none`). Con eso define qué agentes corren y en qué modo. Ver [Flujo de trabajo](../workflow.md).
- Modelo y effort por llamada, según el `level` del task ([tabla](../configuration.md#potencia-por-task)). También atiende `REQUEST: power` (relanza una vez con más) y `REQUEST: mode` (te lo pregunta, nunca decide).
- Fases de hasta 4 tasks; cierra antes con el aviso `CONTEXTO:` del hook.

## Reglas duras (selección)

- Subagentes de a uno (máx. 2 en paralelo si lo pedís).
- `BLOCKED`/`ESCALATE` → corrige el brief y reintenta una vez; el segundo fallo te lo escala. Un bloqueo de flujo del hook (`BLOQUEADO (flujo)`) se corrige como dice el mensaje y no cuenta como reintento.
- Cree los reportes de los subagentes; nunca relee archivos tocados.
- Los comandos y claves salen del `CLAUDE.md` del proyecto; nunca los inventa.
- Modo desatendido (el mensaje dice "desatendido"): nunca pregunta; lo que necesite de vos se guarda con `plan.js human` y se imprime al final.
- Git según la [Política de git](../git-policy.md).

## Brief

```
task_id: T-001
goal: <una línea>
files: [src/x.py]              # editables por dev-coder/debugger
changed: [src/x.py:40-72]      # para testers/revisores: copiado de DONE/FIXED
level: hard|max                # solo si aplica
mode: write+run|run            # unit-tester, qa
mode: propose|review|apply     # ui-designer
surface: ui|api|both           # qa, ui-designer
a11y / platform / design_tokens / ui_spec / findings
sensitive: yes|no  ·  manifests_changed: yes|no
constraints: [...]  ·  acceptance: [...]
build_cmd / test_cmd / cov_cmd / e2e_cmd / api_test_cmd / a11y_cmd / base_url / fmt_cmd / lint_cmd / sast_cmd / sca_cmd / secrets_cmd
full_suite: false
context: <máx. 5 líneas, nunca historial>
```

## Qué te devuelve

Como mucho 10 líneas: tasks cerradas, tests (unit / e2e-API), accesibilidad, seguridad, secretos a rotar, docs, commits (hechos o sugeridos), escalados, línea de fase.
