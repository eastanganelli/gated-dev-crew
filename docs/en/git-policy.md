# Git policy: commits are the developer's

**English** · [Español](../es/git-policy.md) · [Docs index](README.md)

No agent stages, commits or pushes by default. Each project chooses its policy with `commit_policy` in its `CLAUDE.md` (or `.gdc/config.json`).

## Policies

| Policy | Subagents | Orchestrator (`tech-leader` or `/pipeline`) |
|---|---|---|
| `human-only` (default) | Read-only git | Read-only git. When a task closes it writes `COMMIT T-00N: <message> — files: …` under "Para el humano" in `.gdc/plan.md` |
| `agent-as-dev` | Read-only git | `git add <paths from the plan>` and `git commit --no-gpg-sign -m "<type>(<scope>): … [T-00N]"`, one commit per task, only when the task is `done` |

**Read-only git** = `status`, `diff`, `log`, `show`, `blame`, `ls-files`, `rev-parse`, `grep`, `fetch`, `branch`/`tag`/`stash`/`remote` listing, `config --get`, and similar.

**Always blocked**, in both policies: `push`, `pull`, `merge`, `rebase`, `reset`, `revert`, `cherry-pick`, `tag` (create/delete), `stash` (save), `checkout`, `switch`, `restore`, `clean`, `apply`, `rm`, `mv`, `--amend`, `--no-verify`, `--author`, `--date`, `-a`/`--all` on commit, `git add -A`/`.`/wildcards, `git -c` (except harmless options such as `core.quotepath`), `GIT_*` variables, `git config` writes, and `gh pr create`/`merge`, `gh release`, `gh api` with writes.

## Authorship with `agent-as-dev`

- The commit uses the identity in **your** `git config` (`user.name`, `user.email`). Agents cannot change it: `--author`, `-c user.*`, `GIT_AUTHOR_*`/`GIT_COMMITTER_*` and `git config user.*` are blocked, and the git hook checks the identity again.
- Claude Code adds its `Co-Authored-By` trailer unless you turn it off in `settings.json` (`attribution` or `includeCoAuthoredBy`, depending on your version). Keeping it is recommended: the history shows which commits came from the pipeline.
- `--no-gpg-sign` is required: signed commits remain proof that **you** reviewed the change.
- `git add` only takes explicit paths that appear in `.gdc/plan.md` (the task's `files`/`changed`, which include the test files).

## The three protection layers

1. **`guard.js` (PreToolUse on Bash).** Parses every command, including `;`, `&&`, `||`, pipes, `$(…)`, backticks, `bash -c`, `sh -c`, `pwsh -Command`, `cmd /c`, `eval`, `env`, `xargs`, `sudo`, `node -e`/`python -c` with git inside, a program held in a variable, `git -C`, `git -c` and `git-<cmd>` forms. It is an allowlist: an unknown git subcommand (or an alias such as `git ci`) is blocked. Applies to the crew's subagents in any project, and to any Claude Code session in a project with `.gdc/` or a declared `commit_policy`. Your other projects behave as usual.
2. **`GDC_AGENT=1`.** The installer adds it to the `env` of `~/.claude/settings.json`, so every command Claude Code launches carries it. Your terminal does not.
3. **Project git hooks** (optional, recommended): `node ~/.claude/tools/git-hooks.js install`. With `GDC_AGENT=1`, `pre-push` always rejects; `pre-commit` rejects unless `agent-as-dev`, and then requires author and committer to match your `git config` (ignoring `-c` overrides and `GIT_*` variables). This covers what command parsing cannot see, such as a script that calls git. See [git-hooks](tools/git-hooks.md).

From your own terminal you commit and push as always.

## Limits

- Layer 1 sees commands, not what a script does internally; layer 3 covers that for commits and pushes.
- Someone with shell access can always remove a local hook. The layers protect against agents, not against the machine's owner.
