# gdc-harness

Orquestador de Gated Dev Crew escrito en código. Reemplaza al `tech-leader`, que era un prompt: el orden, los gates y los reintentos ahora los decide Node, y los modelos quedan para lo que necesita criterio (planificar, implementar, escribir tests, corregir, revisar seguridad y documentar).

## Por qué

| | Tech Leader (prompt) | Harness |
|---|---|---|
| Orden del pipeline | Lo sigue el modelo, puede saltearlo | Código: no se puede saltear |
| Build, tests, lint, SAST, SCA, secretos | Un agente los corre y los resume | El harness los corre como procesos, sin tokens; SAST, secretos, SCA y CQ en paralelo |
| ¿El agente tocó solo lo que debía? | Hook `write-guard` | Reglas de permisos por task + control con git después de cada agente |
| Contexto | Crece en el hilo del Tech Leader, hay que cortar en fases | Cada agente arranca limpio; no hay fases ni `/clear` |
| Salida de los agentes | Texto caveman que otro modelo interpreta | JSON validado contra un esquema |
| Costo | Lo estimás por sesión | Por rol y por llamada en `.gdc/usage.jsonl` |

## Pipeline

```
planner ──► [checkpoint si >3 tasks, ambiguo o cambia API]
por task:  dev ─► alcance (git) ─► fmt ─► build ─► qa (si hay lógica nueva) ─► tests ─► lint (CQ)
           └─ sensible: SAST + secretos + reviewer
           falla ─► debugger (máx 2 ciclos) ─► se repiten los gates ─► si sigue: escalado
cierre:    SAST + secretos + CQ (+ SCA si cambiaron manifiestos) en paralelo ─► debugger
           suite completa ─► documenter si hubo cambio de API ─► archivo
```

Un agente que necesita más modelo o effort lo pide (`needs_power`) y el harness lo relanza una vez con el nivel `hard` del rol; el segundo ciclo de `debugger` también sube a `hard`. Los modelos por defecto salen de `payload/models.json`.

Un task bloqueado frena el plan (los siguientes suelen depender de él). SCA nunca se arregla solo: queda en "Para el humano".

## Backends

| Backend | Autenticación | Cuándo |
|---|---|---|
| `cli` | Tu login de Claude Code (suscripción o API key) | Default si no hay API key. Corre `claude -p` por agente |
| `sdk` | `ANTHROPIC_API_KEY`, Bedrock, Vertex o Foundry | Default si hay API key y el SDK está instalado |

Anthropic no permite usar el login de claude.ai en productos hechos con el Agent SDK, así que `sdk` exige credenciales de API. Con suscripción, el harness usa `claude -p`, que es Claude Code mismo.

Los dos backends usan lo mismo: prompt del rol, salida con esquema JSON, `dontAsk` + reglas `Edit(./archivo)` / `Bash(<comando> *)` por task, sin MCP, sin settings de usuario (`--setting-sources project,local`: no corren los hooks globales ni el CLAUDE.md global). `sdk` además bloquea en vivo con un hook `PreToolUse` las escrituras fuera de alcance.

## Instalación

Requiere Node 18+ y git. El proyecto tiene que ser un repo git.

```bash
cd harness
npm install                 # instala el Agent SDK (opcional: solo para --backend sdk)
npm link                    # deja el comando `gdc` global
```

Para el backend `cli` en Windows hace falta `claude.exe` (instalador nativo: `claude install`). Con un `claude.cmd` de npm el harness avisa y no arranca: Node no puede pasarle el esquema JSON por argumentos sin pasar por `cmd.exe`.

Fijá la versión del SDK en `package.json` antes de usarlo en serio (`npm install @anthropic-ai/claude-agent-sdk@<versión> --save-exact`).

## Uso

```bash
gdc "agregar endpoint POST /users con validación"
gdc status
gdc approve "usar bcrypt; el email es único"   # plan en espera: respuestas → Decisiones
gdc retry T-003 "la tabla se llama users_v2"    # task bloqueado o escalado
gdc continue                                    # después de cortar con Ctrl+C o por presupuesto
gdc archive
```

Opciones: `--backend auto|sdk|cli`, `--budget-usd 15` (tope de la corrida), `--yes` (no frena en el checkpoint, salvo preguntas abiertas), `--plan-only`, `--dir`, `--claude <ruta>`.

## Configuración

Los comandos salen del `CLAUDE.md` del proyecto, igual que antes (`build_cmd`, `test_cmd`, `fmt_cmd`, `lint_cmd`, `sast_cmd`, `sca_cmd`, `secrets_cmd`; plantillas en `payload/tools/templates/`). `none` desactiva un chequeo. Sin `sast_cmd`/`secrets_cmd`/`sca_cmd` se usan Opengrep, gitleaks y osv-scanner de `~/.claude/tools/bin` (los instala `ensure-tools.js`).

Overrides en JSON, global `~/.claude/gdc-harness.json` o por proyecto `.gdc/config.json` (gana el del proyecto):

```json
{
  "backend": "cli",
  "budgetUsd": 10,
  "maxCycles": 2,
  "checkpointTasks": 3,
  "systemPrompt": "role",
  "commands": { "test": "npx vitest run {files}" },
  "roles": {
    "dev": { "model": "sonnet", "effort": "medium", "hard": { "model": "opus", "effort": "high" } },
    "documenter": { "model": "haiku" }
  },
  "testGlobs": ["**/*.test.*", "**/tests/**"]
}
```

`systemPrompt: "role"` usa solo el prompt corto del rol (menos tokens); `"preset"` antepone el prompt de Claude Code. Los prompts están en `prompts/`.

## Archivos en el proyecto

- `.gdc/state.json`: estado del plan actual. Para verlo: `gdc status`.
- `.gdc/usage.jsonl`: una línea por agente: rol, modelo, costo, tokens, turnos, archivos tocados y violaciones.
- `.gdc/history.jsonl`: una línea por plan terminado.

## Convivencia con el modo interactivo

`/pipeline` y `claude --agent tech-leader` siguen funcionando para trabajar en vivo. El harness pone `GDC_HARNESS=1`, y con eso `guard.js` no interviene en sus sesiones.
