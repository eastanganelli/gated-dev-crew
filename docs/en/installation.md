# Installation

**English** · [Español](../es/installation.md) · [Docs index](README.md)

## Requirements

- [Claude Code](https://claude.com/claude-code)
- Node.js 16+ (the installer, hooks and tools use it; no npm dependencies)

## Install

```bash
git clone https://github.com/<your-user>/gated-dev-crew.git
cd gated-dev-crew
node install.js --dry-run   # optional: shows what it would do
node install.js
```

Restart Claude Code. Then install the analysis tools (or pass `--tools` to the installer):

```bash
node ~/.claude/tools/ensure-tools.js
```

## Options

| Flag | Effect |
|---|---|
| `--update` | Installs the latest version of the repo's **main branch** on GitHub, and updates the analysis tools if you have them. If this folder is on another branch, it stays there, untouched. It will not go back to an older version unless you ask with `--branch`. |
| `--branch <branch>` | With `--update`: installs another branch, for example to try a change before merging it. |
| `--check` | Verifies files, hooks (it really runs one), node, git and the Claude Code version. |
| `--dry-run` | Shows the changes without writing anything. |
| `--uninstall` | Reverts everything that was installed. |
| `--target <dir>` | Another config folder (default `~/.claude` or `$CLAUDE_CONFIG_DIR`). |
| `--no-settings` | Leaves `settings.json` alone (no hooks, no denies, no `env`). |
| `--no-claude-md` | Leaves `CLAUDE.md` alone. |
| `--no-read-deny` | Does not add the `Read` denies (lockfiles, `node_modules`…). |
| `--tools` | Installs the analysis tools at the end. |

## What gets installed

| Piece | Destination (`~/.claude/`) |
|---|---|
| 9 agents | `agents/` |
| `/pipeline`, `/gdc-init`, `/gdc-devops` and `/gdc-rules` skills | `skills/pipeline/`, `skills/gdc-init/`, `skills/gdc-devops/`, `skills/gdc-rules/` |
| `guard.js`, `run.sh` | `hooks/` |
| Tools and their shared library | `tools/`, `tools/lib/` |
| Project templates | `tools/templates/` |
| Global rules | a delimited block in `CLAUDE.md` |
| Hooks, denies and `env.GDC_AGENT=1` | merged into `settings.json` |

Denies: built-in agents (Explore, Plan, general-purpose…) and reads of lockfiles, `node_modules` and build folders.

## Linux and macOS

- **No `sudo`**: everything goes to your user folder. The installer refuses to run with it.
- **nvm, fnm, volta, asdf, mise, Homebrew**: Claude Code opened from the desktop does not load your shell profile, so node may not be in its `PATH`. Hooks go through `hooks/run.sh`, which uses the node you installed with and then looks in the usual places.
- **Dotfiles**: if `~/.claude`, `settings.json` or `CLAUDE.md` are symbolic links, the target is updated and the link stays. File permissions are kept.
- Changed node version or moved it? `node install.js` again. To confirm: `node install.js --check`.

## Installer safety

- Before overwriting any file it copies the original to `~/.claude/backups/gated-dev-crew-<date>/`.
- `settings.json` is **merged**: your model, theme, plugins, permissions and `env` values are kept. If it is not valid JSON, the installer aborts without touching it. An `env` key you already have is never overwritten.
- `CLAUDE.md`: your rules are kept; ours live in a block between `<!-- gated-dev-crew:start -->` and `<!-- gated-dev-crew:end -->` that is replaced on reinstall.
- **Portable paths**: hooks are written as `sh "$HOME/.claude/hooks/run.sh" …` (Linux/macOS) or `node "$HOME/.claude/hooks/guard.js" …`, which works the same in `sh` (macOS/Linux), Git Bash and PowerShell. With `CLAUDE_CONFIG_DIR` it uses `$CLAUDE_CONFIG_DIR/…`. Only `--target` to another folder writes absolute paths (with a warning).
- Idempotent: reinstalling duplicates nothing. `--uninstall` removes only what was added (including the `env` keys it added).
- Agents with the same names are replaced (with backup). Files from an older version that no longer exist (for example `sec-review`) are removed (with backup).
- Installations made under the old name (`shipwright`) are migrated.

## Reinstalling: what is replaced and what is kept

| Replaced | Kept |
|---|---|
| This crew's agents, `skills/pipeline/`, `skills/gdc-init/`, `skills/gdc-devops/`, `skills/gdc-rules/`, `hooks/guard.js`, `tools/*.js`, `tools/lib/`, `tools/templates/` | Your other agents, skills and hooks |
| The marked block in `~/.claude/CLAUDE.md` | Your rules outside the block |
| `guard.js` hooks in `settings.json`; its `permissions.deny` rules are added without duplicates | Everything else in `settings.json` |
| — | Everything in your projects: `.claude/`, `CLAUDE.md`, `.gdc/`, git hooks |
| — | Downloaded binaries in `~/.claude/tools/bin/` |

**Never edit the installed files** in `~/.claude/agents/` or `~/.claude/tools/`. For global changes edit `payload/` and reinstall; for project changes use the project's files (see [Configuration](configuration.md)).

Your global rules (`~/.claude/gdc.json`) are also kept.

## After installing, per project

1. Type `/gdc-init`: it finds and tests the project's commands, in any language, and saves them in its `CLAUDE.md` with your approval ([init](tools/init.md)). By hand: copy a [template](tools/templates.md) and adjust it.
2. Optional, recommended: `node ~/.claude/tools/git-hooks.js install` (see [Git policy](git-policy.md)).
3. Allow the project's commands in `.claude/settings.json` if you will run unattended (see [Configuration → Permissions](configuration.md#4-permissions)).

## Uninstall

```bash
node ~/.claude/tools/git-hooks.js uninstall          # first, in each project where you installed them
node ~/.claude/tools/ensure-tools.js --remove        # downloaded binaries
node install.js --uninstall                          # from the repo folder
```
