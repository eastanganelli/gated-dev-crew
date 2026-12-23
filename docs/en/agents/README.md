# Agents

**English** · [Español](../../es/agents/README.md) · [Docs index](../README.md)

| Agent | Writes | Model / effort | Page |
|---|---|---|---|
| `tech-leader` | `.gdc/plan.json` only | Sonnet 5.6 / medium | [tech-leader](tech-leader.md) |
| `dev-coder` | Product code (not tests, not docs) | Sonnet 5.6 / medium | [dev-coder](dev-coder.md) |
| `unit-tester` | Unit tests | Sonnet 5.6 / medium | [unit-tester](unit-tester.md) |
| `qa` | e2e/API tests | Sonnet 5.6 / medium | [qa](qa.md) |
| `ui-designer` | UI files, only in `apply` | Sonnet 5.6 / medium | [ui-designer](ui-designer.md) |
| `debugger` | Product code (not tests) | Sonnet 5.6 / high | [debugger](debugger.md) |
| `sec-review` | Nothing | Haiku 5.5 / low | [sec-review](sec-review.md) |
| `documenter` | Docs and code comments | Haiku 5.5 / low | [documenter](documenter.md) |

## Common traits

- **Cold start**: each subagent gets a brief (one task, ≤5 files), never the conversation history. It reads only the ranges it is given (±20 lines).
- **Brief format**: see [tech-leader](tech-leader.md#brief). Missing required fields → `BLOCKED: precondition unmet — <field>`.
- **Output**: fixed one-line formats (`DONE`, `PASS`, `FAIL`, `FIXED`, `BLOCKED`, `ESCALATE`…) that the Tech Leader parses. Style: "caveman ultra" (compressed); safety and gating lines stay complete.
- **Bash**: only commands that end. No watch mode, dev servers or background processes. Output is always filtered (`| tail -40`).
- **Git**: read-only (see [Git policy](../git-policy.md)).
- **No installs**: tools come from `ensure-tools.js`; agents never add dependencies unless the brief allows it.
- Prompts live in `payload/agents/<agent>.md` (English). The Tech Leader's rules live in `payload/shared/tech-leader-core.md` (Spanish).
- **Asking for more**: `REQUEST: power <model> <effort> — <why>` when the task exceeds their model, `REQUEST: mode <what> — <why>` when their mode or zone forbids something needed. The first is up to the Tech Leader; the second, only to you ([authorizations](../hooks.md#temporary-authorizations)).
