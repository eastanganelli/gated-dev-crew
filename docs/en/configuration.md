# Configuration

**English** · [Español](../es/configuration.md) · [Docs index](README.md)

How to tune limits, commands, permissions, models and instructions, globally or per project, without touching code.

1. [What is configured where](#1-what-is-configured-where)
2. [Environment variables](#2-environment-variables)
3. [Project commands and keys](#3-project-commands-and-keys)
4. [Permissions](#4-permissions)
5. [Models and effort](#5-models-and-effort)
6. [Agent instructions and global rules](#6-agent-instructions-and-global-rules)
7. [Checking that it applied](#7-checking-that-it-applied)

---

## 1. What is configured where

| What | Global (all projects) | Per project |
|---|---|---|
| Hook and tool limits (variables) | `env` in `~/.claude/settings.json` | `env` in `.claude/settings.json` or `.claude/settings.local.json` |
| Build, test, lint, SAST, SCA, secrets, e2e, coverage commands | — | Project `CLAUDE.md` |
| Project keys (`a11y`, `commit_policy`, test budgets, globs…) | `~/.claude/gdc.json` | Project `CLAUDE.md` or `.gdc/config.json` |
| What each agent may do | `~/.claude/gdc.json` ([rules](tools/rules.md)) | `.gdc/config.json`, `.gdc/hook.js` |
| Commands agents may run without asking | `permissions.allow` in `~/.claude/settings.json` | `permissions.allow` in `.claude/settings.json` or `.claude/settings.local.json` |
| An agent's effort or instructions | `payload/agents/<agent>.md` + reinstall | Copy of the agent in `.claude/agents/` |
| Model versions | `payload/models.json` + reinstall | `model:` in that copy |
| General rules (token saving, sessions, git) | `payload/CLAUDE.md` + reinstall | Project `CLAUDE.md` |

### The project takes priority

If something is set in both places, the project's value applies:

```
.gdc/config.json ─► project's CLAUDE.md ─► ~/.claude/gdc.json ─► default
```

An agent copied to the project's `.claude/agents/` also replaces the global one. Loosening what an agent may do needs your approval once ([why](tools/rules.md#denying-applies-at-once-loosening-with-your-approval)).

### The three settings files

| File | Scope | Versioned? | Use it for |
|---|---|---|---|
| `~/.claude/settings.json` | You, in every project on the machine | No | Your defaults and secrets (`GITHUB_TOKEN`) |
| `.claude/settings.json` | Everyone working on the project | Yes, if you want to share it | Values the project needs |
| `.claude/settings.local.json` | You, in that project only | No (Claude Code excludes it from git) | Your exceptions in that project |

**Precedence** (high to low): organization-managed settings → `--settings` on the command line → `.claude/settings.local.json` → `.claude/settings.json` → `~/.claude/settings.json`.

**Careful:**
- Strict JSON: no comments, no trailing commas. A syntax error makes Claude Code ignore the file.
- Most `env` values in a shared `.claude/settings.json` apply only after each person trusts the folder.
- **Never put secrets in `.claude/settings.json`**: it gets committed.
- Claude Code's docs do not say whether `env` merges key by key across levels. If a global variable stops applying in a project that has its own `env`, repeat it there.

---

## 2. Environment variables

They go in the `env` block of any settings file. Values are strings.

| Variable | Default | Controls | Where |
|---|---|---|---|
| `GUARD_CTX_LIMIT` | `80000` | Tech Leader context tokens after which it closes the phase | Global; per project for big monorepos |
| `GUARD_PHASE_AGENTS` | `15` | Subagents in one conversation before closing the phase | Global |
| `GUARD_MAX_PARALLEL` | — | Agents working at the same time, in the projects that do not set `parallel_max` | Global |
| `GUARD_MAX_REPEAT` | `3` | Identical consecutive calls (no edits in between) before blocking the loop | Global |
| `GUARD_TTL` | `1800` | Seconds after which a subagent that never reported finishing is considered gone | Global |
| `GUARD_PENDING_TTL` | `60` | Seconds a slot stays reserved for a subagent that has not started | Global |
| `GDC_AGENT` | `1` (added by the installer) | Marks commands launched by Claude Code; read by the project [git hooks](git-policy.md) | Global. Do not set it in your terminal |
| `GDC_TOOLS_MIN_AGE_DAYS` | `7` | Minimum days since a release was published before installing it (`0` = latest) | Global |
| `GDC_TOOLS_CHECK_EVERY_DAYS` | `7` | How often to look for new tool versions | Global |
| `GITHUB_TOKEN` or `GH_TOKEN` | — | Avoids GitHub's 60 requests/hour API limit when installing tools | Global (secret) |
| `HTTPS_PROXY`, `NO_PROXY` | — | Corporate proxy for tool downloads | Global |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code config folder | System variable, not in settings |

**Who reads them:** hooks run inside Claude Code and get the settings `env` automatically. `ensure-tools.js` also reads the `env` of the three files when run from a terminal (the terminal value wins). `gdc-run.js` launches `claude`, which loads settings itself.

Examples — global, in `~/.claude/settings.json`:

```json
{
  "env": {
    "GUARD_CTX_LIMIT": "100000",
    "GDC_TOOLS_MIN_AGE_DAYS": "3",
    "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxx"
  }
}
```

A big project, for the whole team, in `.claude/settings.json`:

```json
{ "env": { "GUARD_CTX_LIMIT": "150000", "GUARD_PHASE_AGENTS": "20" } }
```

Once, from a terminal:

```bash
GDC_TOOLS_MIN_AGE_DAYS=0 node ~/.claude/tools/ensure-tools.js --update                  # bash / Git Bash / macOS
$env:GDC_TOOLS_MIN_AGE_DAYS="0"; node $HOME/.claude/tools/ensure-tools.js --update      # PowerShell
```

All variables with their defaults: `~/.claude/tools/templates/settings.env.example.json`.

---

## 3. Project commands and keys

Agents never guess commands: they read them from the project's `CLAUDE.md`. The quickest way to write them is `/gdc-init`, which detects and tests them in any language ([init](tools/init.md)). You can also start from a [template](tools/templates.md).

### Commands

| Key | Required? | Purpose | Used by |
|---|---|---|---|
| `build_cmd` | Yes | Build or check that it compiles | `dev-coder`, `debugger`, `verify.js` |
| `test_cmd` | Yes | Unit tests; `{files}` is replaced by the affected files | `unit-tester`, `debugger`, `verify.js` |
| `cov_cmd` | No | Tests with a coverage report (lcov, Istanbul JSON, coverage.py JSON or Cobertura) for [`changed-coverage`](tools/changed-coverage.md) | `unit-tester` |
| `e2e_cmd` | For UI | UI tests with Playwright (or `integration_test` in Flutter); the app is started by `webServer` | `qa`, `verify.js` |
| `api_test_cmd` | For API | API tests (Playwright `request`, pytest, WebApplicationFactory, Schemathesis…) | `qa`, `verify.js` |
| `a11y_cmd` | No | Accessibility linter or scanner (eslint-plugin-jsx-a11y, pa11y-ci…) | `ui-designer` |
| `base_url` | No | App URL when `playwright.config` has no `webServer` | `qa` |
| `fmt_cmd` | No | Format edited files | `dev-coder` |
| `lint_cmd` | No | Linter; only findings on new lines are shown | `dev-coder`, `verify.js` |
| `sast_cmd` | No | Static security analysis; must emit SARIF | `verify.js`, `sec-scan.js` |
| `sca_cmd` | No | Dependency vulnerabilities | `verify.js`, `sec-scan.js` |
| `secrets_cmd` | No | Secret scanning | `verify.js`, `sec-scan.js` |
| `setup_cmd` | No | Install the dependencies | [`pipeline.js`](tools/pipeline.md) |
| `debug_cmd` | No | Debug on your machine; may stay open | You, `devops` |
| `release_cmd` | No | Build what you deliver. Must not publish it | [`pipeline.js`](tools/pipeline.md) |
| `start_cmd` | For services | Start the webapp, webapi or webservice | [`pipeline.js`](tools/pipeline.md#services-ciservicesyaml) |

Rules:
- Commands run from the repo root. `key[folder]` (`test_cmd[api]: dotnet test`) runs inside that folder, with paths relative to it, for the files in it. A folder without its own command uses the root one.
- Any command works in any language if it ends by itself and exits with a non-zero code when it fails.
- For running only the affected tests: `{files}` where the command takes a list of files, or a placeholder such as `--filter "FullyQualifiedName~<Clase>"`. Without either, the whole suite runs every time.
- `sast_cmd`, `sca_cmd`, `secrets_cmd`: a single command, **no pipes**; [`sec-scan.js`](tools/sec-scan.md) runs it without a shell.
- `lint_cmd` may have pipes; the agent appends the filter.
- `none` disables a check (for example `sast_cmd: none` in Flutter).
- Missing `build_cmd`/`test_cmd`: the Tech Leader detects them with `init.js` and asks you to approve them. Missing `e2e_cmd`/`api_test_cmd` on a UI/API task: it offers once to prepare the tests; with no answer the task becomes `surface: none` and it is noted for you.

### Project keys

| Key | Default | Purpose |
|---|---|---|
| `project_type` | — (required) | `webapp`, `webapi`, `webservice`, `cli`, `desktop`, `library`, `mobile`, `firmware`, `game`, `other`. Only the first three stay running in a container. Per folder: `project_type[api]` |
| `project_structure` | — (required) | How it is organized: main modules and what each one does, in one line |
| `project_context` | — (required) | What it is for, who uses it and its constraints, in one line |
| `platform` | — | `web`, `flutter`, `maui`, `wpf`, `unity`, `other`: which checklist `ui-designer` uses |
| `a11y` | `none` | `WCAG2.2-A`, `WCAG2.2-AA`, `WCAG2.2-AAA`. With `none` there is no accessibility review or axe scan |
| `design_tokens` | — | Design-system tokens file or folder (`ui-designer` reads it and may edit it) |
| `parallel_max` | `3` | Agents working at the same time ([team work](workflow.md#working-as-a-team)). `1` = one at a time |
| `verify` | `on` | `on`: the crew cannot commit code until [`verify.js`](tools/verify.md) has passed on it. `off`: not required |
| `verify_timeout` | `540` | Seconds for a whole `verify.js` run |
| `commit_policy` | `gated` | `gated`: small commits by the agent, large ones need your OK and carry your name. `human-only`: agents only suggest ([Git policy](git-policy.md)) |
| `agent_name`, `agent_email` | `Claude (gated-dev-crew)`, `noreply@anthropic.com` | Author of the small commits |
| `review_max_lines`, `review_max_files` | `150`, `8` | Above this a commit needs your review (test lines do not count) |
| `review_globs` | see `project.js` | Critical files: any change needs your review |
| `commit_lint` | `agents` | `all`: the git hook also validates the messages you write |
| `model_max`, `effort_max` | `opus`, `xhigh` | Ceiling for a subagent without your authorization |
| `test_budget_per_symbol` | `3` | New unit tests per new or modified function/method |
| `test_budget_max` | `10` | Max new unit tests per task |
| `e2e_budget_max` | `8` | Max new e2e/API tests per task |
| `unit_test_globs`, `e2e_globs`, `ui_globs`, `doc_globs`, `ops_globs` | see `payload/tools/lib/project.js` | Which files belong to which agent. Comma-separated (array in JSON). Replaces the whole default |

The same keys work in `.gdc/config.json` (it wins over `CLAUDE.md`) and, for all your projects, in `~/.claude/gdc.json` (the project wins). A trailing comment (`a11y: none   # …`) is ignored.

`e2e_globs` is checked before `unit_test_globs`. If your Playwright specs live in `tests/` next to unit tests, move them (`e2e/` or `*.e2e.ts`) or list them in `e2e_globs`.

---

## 4. Permissions

In a chat Claude Code asks before each new command. With `gdc-run.js` nobody can answer: a command that is not allowed is rejected, the agent reports `BLOCKED` and the runner stops. Allow the commands in advance.

Global, in `~/.claude/settings.json` (the crew's tools are the same everywhere):

```json
{
  "permissions": {
    "allow": [
      "Bash(node ~/.claude/tools/*)",
      "Bash(git diff *)",
      "Bash(git status *)"
    ]
  }
}
```

Per project, in `.claude/settings.json` (JS/TS example):

```json
{
  "permissions": {
    "allow": ["Bash(npx tsc *)", "Bash(npx vitest *)", "Bash(npx playwright test *)", "Bash(npx eslint *)", "Bash(npx prettier *)"]
  }
}
```

`allow` lists from different files add up. Allowing a git write command here does not bypass the [git policy](git-policy.md): `guard.js` still blocks it.

---

## 5. Models and effort

Each agent pins its model and effort in its front matter:

```yaml
model: {{MODEL_SONNET}}   # payload/models.json
effort: medium
```

| Agent | Model | Effort | Tech Leader per-call override |
|---|---|---|---|
| `tech-leader` / `/pipeline` | `claude-sonnet-5-6` | medium | — |
| `dev-coder` | `claude-sonnet-5-6` | medium | by task `level` |
| `unit-tester` | `claude-sonnet-5-6` | medium | `run` mode → `haiku` + `low` |
| `qa` | `claude-sonnet-5-6` | medium | `run` mode → `haiku` + `low` |
| `ui-designer` | `claude-sonnet-5-6` | medium | by `level` (complex `propose` → `hard`) |
| `debugger` | `claude-sonnet-5-6` | high | by `level`; second cycle goes one level up |
| `code-reviewer` | `claude-sonnet-5-6` | medium | by `level`; plan close with a `hard` task → `opus` + `high` |
| `documenter` | `claude-haiku-5-5` | low | — |
| `devops` | `claude-sonnet-5-6` | medium | by task `level` |

### Model versions

`payload/models.json` is the only place with version numbers. Agent files use `{{MODEL_SONNET}}` and similar, which the installer resolves. When a new model ships: change the ID there and run `node install.js`.

`claude-opus-5-6` and `claude-sonnet-5-6` need Claude Code 2.1.354 or later (`node install.js --check` tells you).

### Power per task

The Tech Leader sets a `level` on each task and passes `model` + `effort` on each call. The hook tells the agent which power it is running with.

| Level | Model / effort | Who decides |
|---|---|---|
| `low` (and every `run` mode) | `haiku` / `low` | Tech Leader |
| `std` | the agent's own | Tech Leader |
| `hard` | `opus` / `high` | Tech Leader, or the agent asks with `REQUEST: power` (once per task) |
| `max` | `fable` / `max` | Only you: `autorizo dev-coder fable max T-003` |

The hook blocks a `hard` brief launched with less power, and anything above `model_max`/`effort_max` without your authorization. Per-call `model` only accepts aliases; per-call `effort` needs Claude Code 2.1.292 or later. If `CLAUDE_CODE_EFFORT_LEVEL` is set, it overrides both.

**Globally**: edit `payload/agents/<agent>.md` and run `node install.js`.

**Per project**: copy the **installed** agent into the project and edit the copy:

```bash
mkdir -p .claude/agents
cp ~/.claude/agents/dev-coder.md .claude/agents/dev-coder.md
```

A project agent wins over the global one with the same name. Copy the installed file, not the one in `payload/`: it already has paths and Tech Leader rules resolved. The project copy is **not** updated on reinstall.

---

## 6. Agent instructions and global rules

| To change | Globally | Per project |
|---|---|---|
| What an agent does | `payload/agents/<agent>.md` + reinstall | Copy in `.claude/agents/` |
| Adding a rule to an agent, or limiting it | [`rules.js --global`](tools/rules.md) | [`rules.js`](tools/rules.md) |
| Tech Leader rules (pipeline, phases, plan) | `payload/shared/tech-leader-core.md` + reinstall (embedded into `tech-leader.md` and `/pipeline`) | Copy of `~/.claude/agents/tech-leader.md` in `.claude/agents/` |
| Rules for every session | `payload/CLAUDE.md` + reinstall | Project `CLAUDE.md` |

In `~/.claude/CLAUDE.md` the installer writes between `<!-- gated-dev-crew:start -->` and `<!-- gated-dev-crew:end -->`. **Do not edit inside the markers**: the block is replaced on reinstall. Your own rules go outside.

---

## 7. Checking that it applied

| What | How |
|---|---|
| Which settings files Claude Code loaded | `/status` inside Claude Code, "Setting sources" |
| Errors in a settings file | `claude doctor` |
| The installation, including that hooks really run | `node install.js --check` |
| Installed analysis tools | `node ~/.claude/tools/ensure-tools.js --check` |
| Project git hooks and policy | `node ~/.claude/tools/git-hooks.js status` |
| What changed and whether tests are needed | `node ~/.claude/tools/change-detect.js` |
| Which project commands exist and whether they work | `node ~/.claude/tools/init.js --check` |
| What applies here and which level it comes from | `node ~/.claude/tools/rules.js` |
| Whether the pipelines match those commands | `node ~/.claude/tools/pipeline.js --check` |
| Plan in progress | `node ~/.claude/tools/gdc-run.js --status`, or `estado` in the chat |
| Token use per agent | `node ~/.claude/tools/usage-report.js --last 3` |
