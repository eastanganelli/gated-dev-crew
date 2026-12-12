# documenter

**English** · [Español](../../es/agents/documenter.md) · [Agents](README.md)

Keeps documentation in sync with shipped code, once per plan.

- **Runs**: at plan close, only if some task had `API CHANGE: yes` or a user-visible change (CLI, config, endpoints, UI). Otherwise the plan records `SKIP docs`.
- **Input**: the accumulated `changed` list and API changes.
- **Tools**: `Read`, `Write`, `Edit`, `Grep`, `Glob` (no Bash). Does not load `CLAUDE.md`. Model Haiku 5.5 / low, max 10 turns.

## Workflow

1. Reads the brief and the `changed` ranges.
2. Reads the existing entry points (`README*`, `docs/`, changelog) and matches their style.
3. Updates only what the change affects: function and module docs, a README section, a changelog line.

## Limits

- Never changes executable logic (statements, signatures, imports). Docstrings and comments in code are allowed; a docstring that would need a logic change is skipped and reported.
- Not restricted by the write-zone hook (it may touch comments in code); never tests. Read-only git.
