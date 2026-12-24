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
| `code-reviewer` | Nothing | Sonnet 5.6 / medium | [code-reviewer](code-reviewer.md) |
| `documenter` | Docs and code comments | Haiku 5.5 / low | [documenter](documenter.md) |
| `devops` | Pipelines, containers, local command files | Sonnet 5.6 / medium | [devops](devops.md) |

## The roles of a team

| Role in a team | Here |
|---|---|
| Tech lead / project manager | `tech-leader`: plans, finds what can go in parallel, assigns, unblocks |
| Developers | Several `dev-coder` at once, one task each |
| Test developer | `unit-tester` |
| QA | `qa` |
| UX / accessibility | `ui-designer` |
| Peer reviewer | `code-reviewer` |
| Whoever fixes what broke | `debugger` |
| Technical writer | `documenter` |
| DevOps | `devops` |
| Checks and security | Scripts with no model: [`verify.js`](../tools/verify.md), [`sec-scan.js`](../tools/sec-scan.md), [`pipeline.js`](../tools/pipeline.md) |
| Product owner | You: requests, plan approval, large commits, every push |

## Common traits

- **Cold start**: each subagent gets a brief (one task, ≤5 files), never the conversation history. It reads only the ranges it is given (±20 lines).
- **Brief format**: see [tech-leader](tech-leader.md#brief). Missing required fields → `BLOCKED: precondition unmet — <field>`.
- **Output**: fixed one-line formats (`DONE`, `PASS`, `FAIL`, `FIXED`, `BLOCKED`, `ESCALATE`…) that the Tech Leader parses. Style: "caveman ultra" (compressed); safety and gating lines stay complete.
- **Bash**: only commands that end. No watch mode, dev servers or background processes. Output is always filtered (`| tail -40`).
- **Folders**: `cwd` in the brief means its commands run inside that folder (`test_cmd[api]`). Paths stay relative to the repo root.
- **Sharing the folder**: other tasks may be in progress. An agent never touches or "fixes" changes it did not make. If it needs a file another task is using, it finishes the rest and returns `BLOCKED: file busy`.
- **Git**: read-only (see [Git policy](../git-policy.md)).
- **No installs**: tools come from `ensure-tools.js`; agents never add dependencies unless the brief allows it.
- Prompts live in `payload/agents/<agent>.md` (English). The Tech Leader's rules live in `payload/shared/tech-leader-core.md` (Spanish).
- **Asking for more**: `REQUEST: power <model> <effort> — <why>` when the task exceeds their model, `REQUEST: mode <what> — <why>` when their mode or zone forbids something needed. The first is up to the Tech Leader; the second, only to you ([authorizations](../hooks.md#temporary-authorizations)).
