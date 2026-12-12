# git-hooks.js

**English** · [Español](../../es/tools/git-hooks.md) · [Tools](README.md)

Third protection layer of the [Git policy](../git-policy.md), at the git level of each project.

```bash
node ~/.claude/tools/git-hooks.js install   [--project <dir>]   # installs pre-commit and pre-push in .git/hooks
node ~/.claude/tools/git-hooks.js uninstall [--project <dir>]   # removes them (restores previous hooks)
node ~/.claude/tools/git-hooks.js status    [--project <dir>]
```

## How it tells agents from you

Claude Code exports `GDC_AGENT=1` (added by the installer to the `env` of `settings.json`). Your terminal does not have it.

| Hook | With `GDC_AGENT=1` | Without it |
|---|---|---|
| `pre-push` | Always rejects | Runs normally |
| `pre-commit` | Rejects, unless `commit_policy: agent-as-dev`; then author and committer must equal the `user.name`/`user.email` of the git config files (ignores `git -c` and `GIT_AUTHOR_*`/`GIT_COMMITTER_*`) | Runs normally |

If node or the tools folder is missing while `GDC_AGENT=1` is set, the hook rejects (fails closed for agents only).

## Existing hooks

- A previous hook that is not ours is renamed to `<hook>.local` and still runs after our check. `uninstall` puts it back.
- With `core.hooksPath` (husky, lefthook…) it writes nothing and prints the line to add at the top of your `pre-commit` and `pre-push`:

```sh
[ -n "$GDC_AGENT" ] && { node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/tools/git-hooks.js" check pre-commit || exit 1; }
```

The hooks are plain `sh` scripts, so they work with Git for Windows too.
