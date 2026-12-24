# Contributing

**English** · [Español](../es/contributing.md) · [Docs index](README.md)

How the repo is organized, the conventions it follows, and how to work on it.

## Repo layout

```
install.js                 installer (merge into ~/.claude, backups, manifest, uninstall)
payload/                   everything that gets installed
  agents/*.md              agent prompts (front matter + English instructions)
  shared/tech-leader-core.md   Tech Leader rules (Spanish), embedded into tech-leader.md and the skill
  skills/pipeline/SKILL.md     /pipeline skill
  skills/gdc-init/SKILL.md     /gdc-init skill
  skills/gdc-devops/SKILL.md   /gdc-devops skill
  skills/gdc-rules/SKILL.md    /gdc-rules skill
  hooks/guard.js           hooks (one script, one mode per event)
  tools/*.js               CLI tools
  tools/lib/*.js           shared library (project config, languages, diff, symbols, verification, git policy…)
  tools/templates/         project CLAUDE.md per stack + settings.env example
  CLAUDE.md                global rules block
  models.json              model versions, used by the installer
  settings.fragment.json   hooks, denies and env merged into settings.json
test/tools.test.js         tests for tools, library and hooks (node:test)
test/bench.test.js         the benchmark itself, with a simulated Claude Code
bench/                     benchmark tasks and runner (not installed)
docs/en, docs/es           documentation, same file names in both languages
```

## Principles

1. **Enforce in code what matters.** If a rule protects the repo or saves real work (git writes, write zones, test budget, flow order), it belongs in `guard.js` or a tool, not only in a prompt.
2. **Fewer tokens.** Agents get briefs, not history; tools print counts and `path:line`, never raw logs; prefer a deterministic tool over asking a model.
3. **Do just enough.** No tests for unchanged code, no agent that is not needed for the task's type/`surface`.
4. **Never surprise the user.** The installer merges and backs up; hooks fail open; the developer approves every large commit and owns every push.

## Conventions

- **Node only, no npm dependencies** in `payload/` and `install.js`: only `node:` built-ins, CommonJS, compatible with Node 16 (no APIs newer than that).
- **Cross-platform**: Windows (cmd, PowerShell, Git Bash), macOS and Linux. Use `path`, normalize `\` to `/` for comparisons, case-insensitive paths on Windows, `windowsHide: true` when spawning.
- **Hooks fail open**: any internal error → exit 0. Block with exit 2 and one clear message on stderr that tells the agent what to do next. Keep them fast (they run on every tool call).
- **Tools**: a header comment that doubles as `--help`; short one-line output; exit codes `0` ok, `1` findings/over limit, `2` error.
- **Placeholders** in `payload/*.md`: `{{CLAUDE_HOME}}` (never write `~/.claude` literally) and `{{TECH_LEADER_CORE}}`, `{{MODEL_SONNET}}`… The installer resolves them.
- **Languages**: agent prompts in English; Tech Leader rules, plan fields and user-facing tool messages in Rioplatense Spanish; docs in both languages.
- **Agent output formats** are a contract with the Tech Leader: change them in both places at once.
- Agent prompts keep the "Caveman Ultra" style, with safety and gating lines written out in full.

## Development setup

```bash
git clone https://github.com/<your-user>/gated-dev-crew.git
cd gated-dev-crew
npm test                                   # tools, hooks and benchmark (Node 20+; the benchmark tests are skipped below)
node install.js --dry-run
node install.js --target /tmp/claude-test  # try a real install somewhere else
node install.js --target /tmp/claude-test --uninstall
```

Install into your real `~/.claude` only after the tests pass; a reinstall replaces the previous version with backup.

### Trying a hook by hand

Hooks read a JSON payload on stdin:

```bash
echo '{"session_id":"t","cwd":"'"$PWD"'","tool_name":"Bash","tool_input":{"command":"git commit -m x"}}' \
  | node payload/hooks/guard.js loop; echo "exit $?"
```

Use `agent_id` and `agent_type` to simulate a subagent, and `CLAUDE_CONFIG_DIR=$PWD/payload` to run `git-hooks.js` without installing.

## Common changes

### Add or change an agent

1. `payload/agents/<name>.md`: front matter (`name`, `description` in Spanish, `tools`, `model`, `effort`, `maxTurns`), then Role, Precondition, Workflow, Constraints (include the read-only git line), Output.
2. Add it to `Agent(...)` in `payload/agents/tech-leader.md`, rule 2 and the pipeline in `payload/shared/tech-leader-core.md`, and the list in `payload/CLAUDE.md`.
3. `guard.js`: add it to `CREW`; give it a write zone in `scopedWrite` and, if needed, a flow gate in `flowGate`.
4. Tests in `test/tools.test.js` for its gate and zone.
5. Docs: `docs/en/agents/<name>.md` and `docs/es/agents/<name>.md`, the agents tables (`docs/*/agents/README.md`), `README.md` and `README.es.md`, model tables in `docs/*/configuration.md`.

Renamed or removed agents are cleaned up automatically on reinstall (with backup).

### Add a tool

1. `payload/tools/<name>.js` with a header comment (usage, options, output, exit codes); shared logic in `payload/tools/lib/`.
2. Tests in `test/tools.test.js`.
3. Docs: `docs/*/tools/<name>.md`, `docs/*/tools/README.md`, and the READMEs if user-facing.
4. If agents use it, reference it with `{{CLAUDE_HOME}}/tools/<name>.js` in their prompts and in `payload/CLAUDE.md`.

### Add a language

1. `payload/tools/lib/detect.js`: an entry in `DETECTORS` (which files give it away, and its commands). Only read files there; never run anything. What cannot be worked out goes in `missing`, as a question.
2. `payload/tools/lib/ops.js`: dependencies, debug, release, CI image and caches. Official image with a fixed version; if there is none, `ask`.
3. `payload/tools/lib/changes.js`: how functions are declared (`LANGS`) and test cases counted (`TEST_RES`).
4. If its tests live in unusual folders, `unit_test_globs` or `e2e_globs` in `project.js`.
5. A case in the language tests in `test/tools.test.js`, and the table in `docs/*/tools/init.md`.

### Update the CI versions

The default language versions are in `V` in `payload/tools/lib/ops.js`; the GitHub actions, with their hash, in `ACTIONS` in `payload/tools/lib/pipeline.js`. Get the hash with `git ls-remote https://github.com/<action> 'refs/tags/<version>*'`.

### Add a stack template

`payload/tools/templates/<stack>.md` with the same sections as the others ("Comandos", "Proyecto", "Notas"), and a row in `docs/*/tools/templates.md`.

### Change the git policy or the symbol detection

`payload/tools/lib/git-policy.js` and `payload/tools/lib/changes.js` are allowlist/regex based. Add a test case for every new pattern, allowed or blocked, before changing the code.

## Submitting changes

- Branch from `main`; one topic per pull request.
- Commit messages in [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- Title and body follow the [Git policy](git-policy.md#commit-messages-conventional-commits-100); check one with `node payload/tools/commit.js --lint "<title>"`.
- A change to a prompt, a model or the flow: compare it with the [benchmark](benchmark.md) (`--ref main --ref .`) and put the table in the PR.
- Add the change to `docs/*/changelog.md`.
- Before opening the PR: `npm test` passes, `node install.js --dry-run` runs clean, both languages of the docs are updated, and the README tables match the payload.
- Describe in the PR what changes for an existing installation (files replaced, settings touched, new required keys).
