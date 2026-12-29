# Changelog

**English** · [Español](../es/changelog.md) · [Docs index](README.md)

## 3.3.0

- **An agent that was cut off no longer stalls the plan**: when it ends by turn limit, error or cancellation, its slot is freed on its own. If it is still taken, write `liberar T-001`. See [Team gate](hooks.md#team-gate).
- **An agent out of turns hands over what it did**: the hook warns it in advance and keeps the last turn for the report. With `level: hard` or `max` it gets twice as many. See [Turns](hooks.md#turns).
- Fixed: one agent finishing could free the slot of another that was still working.
- Fixed: `plan.js` and the hook did not see that a folder and something inside it overlap, and listed both tasks as ready at once.
- `plan.js check` warns when a task declares folders or more than 5 files.
- `plan.js note` and `human` reject a line over 600 characters instead of cutting it, and `next` marks notes about tasks already closed.

## 3.2.0

- **The Tech Leader can use the console**: it runs `node`, `npm run`, `npm test`, the project's commands and anything that only looks around. Before, it only had git and the crew's tools.
- **For anything else it asks you**, in Claude Code's own permission prompt and with the reason. `autorizo consola <command>` stops the question for this session. See [Tech Leader console](hooks.md#tech-leader-console).
- Git that writes, push, publish and deploy are still blocked.
- Fixed: the Tech Leader could write files with `cat > file` without anyone noticing. Now it asks.
- Fixed: `2>&1` and Windows paths in quotes (`"C:\Users\…"`) made valid commands fail.

## 3.1.0

- **One short command for everything on your machine**: `npm run compile`, `test`, `debug`, `release` and `docker:compile`, in any language. [`pipeline.js --local`](tools/pipeline.md#shortcuts-npm-run-compile) creates them, in `ci/run.cjs`.
- In a Node project they carry the `local:` prefix, and its scripts are not touched.
- `npm run docker:debug` debugs inside the container, which closes when you leave.
- What each shortcut runs can be changed (`pipeline.js --script`), and it is kept when regenerating.
- `npm run debug` uses the debugger of each project's language, and says how to connect to it.
- A project whose image is missing (Flutter, for example) also gets its shortcuts, without the container ones.

To get them in a project that already had a local pipeline: `node ~/.claude/tools/pipeline.js --write --local --force`.

## 3.0.0

### New

- **Setup in any language**: [`/gdc-init`](tools/init.md) and `init.js` detect how the project is built and tested, really run the commands and save them with your approval. If there are no UI or API tests, they prepare them.
- **[`devops`](agents/devops.md)** and `/gdc-devops`: debug and release commands, containers, a local pipeline that builds in a Linux container and returns the binary, and pipelines for GitHub Actions, GitLab CI and Azure Pipelines. [`pipeline.js`](tools/pipeline.md) generates them from your commands and runs them on your machine in the same container.
- **Commands per folder**: `build_cmd[api]: …`, for repos with several projects or languages.
- **Work in parallel**: the Tech Leader finds the tasks that can go at the same time and launches several `dev-coder` together. See [Working as a team](workflow.md#working-as-a-team).
- **Verified before every commit**: [`verify.js`](tools/verify.md) runs build, tests, lint and a secret scan with no agent, and `commit.js` refuses without its evidence.
- **[`code-reviewer`](agents/code-reviewer.md)**: a new agent that reads the logic of large or critical changes.
- **[`sec-scan.js`](tools/sec-scan.md)**: unsafe code, secrets and vulnerable dependencies, with no agent.
- **[Benchmark](benchmark.md)**: quality, cost and time of the crew on fixed tasks.
- `change-detect` and the test budget also understand PHP, Ruby, Swift, Kotlin, Scala and Elixir. In other languages, if it recognizes no function, it counts the file.
- **The Tech Leader asks what the project is** before building anything: type, structure and context.
- **Build containers always close**; only a webapp, webapi or webservice stays running, in `ci/services.yaml`.
- **The project takes priority over the global setup**: rules per agent, keys and its own hook ([`rules.js`](tools/rules.md), `/gdc-rules`).

### Changed

- `unit-tester` and `qa` are no longer launched just to run existing tests.
- `documenter` writes in full prose, checks what it cites, and does not rewrite whole pages on its own.
- `debugger` may not silence a finding with a comment.
- Up to 3 agents at once (it was 2), set with `parallel_max`.
- A commit in review, or a blocked task, no longer stops the tasks that do not depend on it.
- `usage-report` uses each model's real cache-read price. New reports show a lower cost for Sonnet, Opus and Fable than old ones: it is a correction, not a saving.
- An agent is considered gone after 30 minutes (it was 15), and `gdc-run.js` waits up to an hour for agents in the background (Claude Code's default is 10 minutes).
- No agent can publish, deploy or change the cloud: the hook blocks it.
- The crew does not write Go, scripts included, except in projects that are already in Go.
- `install.js --update` always installs the repo's main branch, whatever branch the folder is on. `--branch` installs another one.

### Removed

- The `sec-review` agent, replaced by `sec-scan.js` and `code-reviewer`.
- The `harness/` folder and the `GDC_HARNESS` variable, which turned the hooks off.

### Upgrading from 2.x

1. `node install.js --update`. It removes `sec-review` by itself, with a backup.
2. In each project, run `/gdc-init`: it keeps your commands and suggests what is missing. It will also ask for the project's type, structure and context, which are now required. Without `build_cmd` and tests, every code commit by the crew will ask for your OK.
3. `GUARD_MAX_PARALLEL` in your `settings.json` now only applies to projects that do not set `parallel_max`. Remove it to use the new default.
4. If you copied an agent into a project's `.claude/agents/`, copy it again: the old one does not know the new steps.
5. An unfinished plan keeps working. To go back to not requiring verification in a project: `verify: off`.

## 2.0.0

- Commits by the crew: small ones as the agent, large ones with your OK and your name (`commit_policy: gated`).
- Temporary authorizations from the chat, for one session.
- Compact plan in `.gdc/plan.json`, handled with `plan.js`. An unfinished `plan.md` is converted with `plan.js migrate`.
- `unit-tester` split from `qa`, and new `ui-designer`.
