# Git policy: who commits, and with which name

**English** · [Español](../es/git-policy.md) · [Docs index](README.md)

Agents never run `git add`, `git commit` or any other git write. The orchestrator commits through one tool, [`commit.js`](tools/commit.md): one plan task = one commit. Pushing is always yours.

## Policies (`commit_policy` in the project's `CLAUDE.md` or `.gdc/config.json`)

| Policy | Small change | Large or critical change |
|---|---|---|
| `gated` (default) | Commits by itself as the agent (`agent_name` / `agent_email`) | Stops and asks you. After your OK it commits with **your** `user.name` and `user.email` |
| `human-only` | Prints the suggested message | Same |

`agent-as-dev` (old name) now means `gated`. An unknown value falls back to `human-only`.

The default agent identity is `Claude (gated-dev-crew) <noreply@anthropic.com>`. GitHub links that address to its Claude account, so it shows up as a contributor. Use another `agent_email` if you have a bot account.

## What counts as large or critical

Decided by code, not by the model. Any of these asks for your review:

- More than `review_max_lines` (150) changed lines, not counting tests, or more than `review_max_files` (8) files.
- Files in `review_globs`: dependency manifests and lockfiles, CI, Docker, Terraform, migrations, SQL, security rules, `auth/`, `security/`, `crypto/`, `CLAUDE.md`, `.claude/`, `.gdc/`.
- The task is `sensitive`, `level: hard|max`, changes the public API, or its title has `!` (breaking change).
- It deletes files, or touches files you had already modified before the task started.
- It is the first commit of the repo.
- `verify.js` found a possible secret, unsafe code or a vulnerable dependency in it.
- Nothing could be verified: the project has no `build_cmd` and no tests to run.

Before any of this, the crew's commits need valid evidence from [`verify.js`](tools/verify.md): build and tests passing on that exact content. `verify: off` disables the requirement.

## Approving

The chat shows the title, reasons, files and the result of [`code-reviewer`](agents/code-reviewer.md). Review with the `git diff HEAD -- <files>` it gives you (a plain `git diff` also shows the tasks other agents have in progress) and type:

| You type | Effect |
|---|---|
| `aprobar T-003` (`approve T-003`) | Approves that commit |
| `aprobar todo` | Approves every commit in review |
| `ok`, `sí`, `dale` | Same, only if exactly one commit is in review and that is the whole message |

The `UserPromptSubmit` hook records it, so the model cannot approve on your behalf. The approval is tied to the exact content you reviewed: if a file changes afterwards, it expires and you are asked again. It is used once and lasts 24 h at most.

From your own terminal you can also run `node ~/.claude/tools/commit.js T-003`: without `GDC_AGENT` it commits directly as you, verified or not.

## Commit messages: Conventional Commits 1.0.0

```
<type>(<scope>)!: <description>        ≤72 chars, lowercase, imperative, no final period

<why, optional>

BREAKING CHANGE: <what breaks>         only with "!"
Refs: P-20261223-1/T-003               added by commit.js
```

Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `style`, `build`, `ci`, `chore`, `revert`.

The task title in the plan **is** the commit title. It names the task, decides which agents run (see [Workflow](workflow.md)) and, once committed, the git history replaces the task record.

## The three protection layers

1. **`guard.js` (PreToolUse on Bash).** Parses every command, including `;`, `&&`, pipes, `$(…)`, `bash -c`, `pwsh -Command`, `eval`, `xargs`, `node -e` with git inside, `git -C`, `git -c` and `git-<cmd>` forms. Allowlist of read-only git: anything else is blocked. It also blocks unsetting `GDC_AGENT` and writing approval or evidence files. Applies to the crew's subagents in any project, and to any Claude Code session in a project with `.gdc/` or a declared `commit_policy`.
2. **`GDC_AGENT=1`.** The installer adds it to the `env` of `~/.claude/settings.json`, so every command Claude Code launches carries it. Your terminal does not.
3. **Project git hooks** (optional, recommended): `node ~/.claude/tools/git-hooks.js install`. With `GDC_AGENT=1`, `pre-push` always rejects, `pre-commit` accepts only `commit.js`, and `commit-msg` validates the message. See [git-hooks](tools/git-hooks.md).

## Limits

- Layer 1 sees commands, not what a script does internally; layer 3 covers that for commits and pushes. A script written on purpose to forge the pass file could still get through: the layers protect against mistakes and shortcuts, not against malicious code running as you.
- `UserPromptSubmit` also fires for turns Claude Code starts by itself (scheduled tasks, background reports), and the hook input does not say which is which. Only orders at the very start of the message count, which leaves out wrapped reports, but a scheduled task whose text is literally `aprobar T-003` would count.
- Commits made by `commit.js` are not signed (`--no-gpg-sign`), including the ones with your name. If your branch requires signatures, use `human-only`.
