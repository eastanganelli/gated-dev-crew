# commit.js

**English** · [Español](../../es/tools/commit.md) · [Tools](README.md)

The only way the crew commits. One plan task = one commit. Rules: [Git policy](../git-policy.md).

```bash
node ~/.claude/tools/commit.js T-001 [--why "<why, 1-3 lines>"]
node ~/.claude/tools/commit.js T-001 --check       # what would happen, without committing
node ~/.claude/tools/commit.js --lint "<title>"    # validate a title
```

| Output | Exit | Meaning |
|---|---|---|
| `OK T-001 <sha> <title> — <author>` | 0 | Committed; the task leaves the plan |
| `REVIEW T-001 …` | 3 | Large or critical: waiting for you to type `aprobar T-001` |
| `SUGERIDO T-001: <title>` | 0 | `human-only`: nothing committed, listed at the end |
| `ERROR: …` | 2 | Bad title, task not `done`, not verified or changed since [`verify.js`](verify.md) passed, git or a project hook rejected it |

- Commits only the task's files (`changed`). Anything else you had modified or staged stays as it was.
- Your project's own `pre-commit` hooks run as usual. If they reject, the index is restored.
- Refuses to run in the middle of a merge or rebase. Never pushes.
