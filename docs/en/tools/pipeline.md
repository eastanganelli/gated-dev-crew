# pipeline.js

**English** · [Español](../../es/tools/pipeline.md) · [Tools](README.md)

Generates, checks and runs the project's pipelines: a local one with Docker Compose, GitHub Actions, GitLab CI and Azure Pipelines, in containers whenever possible. **The easy way**: `/gdc-devops`. From a terminal:

```bash
node ~/.claude/tools/pipeline.js                       # show what it would generate; writes nothing
node ~/.claude/tools/pipeline.js --write --local       # npm run compile, debug, release… and building in a container
node ~/.claude/tools/pipeline.js --write --github      # create it (also --gitlab, --azure; several at once)
node ~/.claude/tools/pipeline.js --check               # security, unpinned versions, differences with CLAUDE.md
node ~/.claude/tools/pipeline.js --run                 # run the CI on your machine, in the cloud's container
node ~/.claude/tools/pipeline.js --run api test        # one project, one step
node ~/.claude/tools/pipeline.js --run api setup release   # build the deliverable; it ends up in ci/out/
```

## Shortcuts: `npm run compile`

`--local` creates `ci/run.cjs`, a launcher with everything the project knows how to do, so you never type `cmake …`, `dotnet …` or `docker compose …`:

```bash
npm run compile          # build on your machine
npm run test
npm run debug            # debug with the tool of its language
npm run release          # build what you deliver
npm run docker:compile   # build in a Linux container and get the result in ci/out/
npm run docker:test
npm run docker:debug     # debug inside the container; closes when you leave the debugger
```

- They work **in any language**, and the same on Windows, macOS and Linux. They need Node, which Claude Code's hooks already use; there is nothing to install.
- Only the ones that make sense for the project appear. `node ci/run.cjs` shows them all.
- With several projects in the repo: `npm run compile -- api`. Without a name, all of them.
- The commands come from the `CLAUDE.md`. If one changes there, `--check` says so.

### `npm run debug`, in each language

It uses the debugger of each project's language, and when it starts it says how to go on:

| Language | What it opens |
|---|---|
| Python | pdb, in the terminal |
| Node, Deno | The inspector, waiting for Chrome or your editor |
| Web interfaces (Vite, Next…) | The development server; breakpoints go in the browser |
| .NET | The app with symbols, to attach from Visual Studio or VS Code |
| Java, Kotlin, Spring | Waits for the debugger on port 5005 |
| Android, Flutter, Dart | The debug version, with its DevTools or Android Studio |
| C, C++, Rust | gdb or lldb if you have one; otherwise, it says which file to open |
| Swift | lldb |
| PHP, Ruby, Elixir | Xdebug, rdbg, IEx |
| ESP32 and other boards | `pio debug` or OpenOCD, with a debug probe |

`npm run docker:debug` exists for Python, Ruby, Node, Deno, Java with Maven, C, C++ and Rust; in the others, `devops` can create it.

You can change it: `debug_cmd` in the `CLAUDE.md`, one per folder if there are several (`debug_cmd[api]`). If it does not know how a project is debugged, it says so and does not create the shortcut.

### Changing what a shortcut runs

Each shortcut is a name and a command, in `scripts` in the `package.json`. Both can be changed, and [`devops`](../agents/devops.md) does it when you ask ("make `docker:debug` open the server and not the client"). By hand:

```bash
node ~/.claude/tools/pipeline.js --script "docker:debug=node ci/run.cjs docker:debug app server"
node ~/.claude/tools/pipeline.js --script "flash=node ci/flash.cjs"   # a new one
node ~/.claude/tools/pipeline.js --script "flash="                    # delete it
```

What you change is kept when the files are regenerated. If what is wrong is the build or test command itself, change it in the `CLAUDE.md`: every shortcut and the CI follow it.

### If the project is already Node

Its `package.json` stays its own: scripts and dependencies are not changed. The shortcuts are added with the `local:` prefix, so they do not clash with yours: `npm run local:compile`, `npm run local:docker:compile`. If a `local:` name is already taken, it is left as it is.

If it is not Node, a `package.json` is created in the root with only the shortcuts. It has no dependencies, there is no need to run `npm install`, and the crew does not take the project for a Node one. In a Deno project none is created: use `node ci/run.cjs compile`.

## Local pipeline: `--local`

Behind `npm run docker:compile` is `ci/compose.yaml`, which builds the project in a Linux container and leaves the result on your machine. It also works by hand, with only Docker:

```bash
docker compose -f ci/compose.yaml run --rm app                    # build; the result ends up in ci/out/app/
docker compose -f ci/compose.yaml run --rm app setup build test   # other steps
```

- **The container closes when it is done**, and is removed: whether it works, fails, hangs (30-minute limit) or you press Ctrl-C. Only the dependency cache stays, in a volume (`docker compose -f ci/compose.yaml down -v` deletes it).
- **Your folder is not touched**: it is mounted read-only and copied inside. Your `build/`, `node_modules/` and similar are not copied, because they belong to your system. The result ends up in your name, not root's.
- **C and C++**: with CMake it delivers what `install()` says; if there are no such rules, or with Meson or a Makefile, the executables and libraries it finds, without the tests.
- **The binary has to start on your machine**: one built on a newer Linux than yours fails with `GLIBC_… not found`. If yours is Linux, it picks an image that suits it and says so. Before sharing the binary with older systems, choose an older image: `--image app=debian:bullseye`.
- The result is for Linux. For Windows (`.exe`) or another architecture, ask [`devops`](../agents/devops.md) for a cross build.

## Services: `ci/services.yaml`

Only a `webapp`, `webapi` or `webservice` stays running, in any language. If [`project_type`](../configuration.md#project-keys) says it is one, `--local` also creates `ci/services.yaml`, separate from the one that builds. The shortcuts are `npm run docker:up`, `docker:logs` and `docker:down`; by hand:

```bash
docker compose -f ci/services.yaml up -d      # build and leave it running
docker compose -f ci/services.yaml logs -f    # see what it is doing
docker compose -f ci/services.yaml down       # stop it
```

- It starts with `start_cmd`, in the port it detects or the one you give with `--port <project>=<port>`. It only answers from your machine (`127.0.0.1`).
- If it crashes it restarts, up to 3 times. After changing the code: `up -d --force-recreate`.
- Without `project_type` it does not assume anything: everything builds and closes.
- It is for development. For production, ask [`devops`](../agents/devops.md) for the app's image.

## One source for every platform

```
CLAUDE.md commands ─► ci/ci.sh ─► GitHub · GitLab · Azure · your machine
```

Each platform file only says when to run, in which image and what to keep; the steps are in `ci/ci.sh`. That is why a failure in the cloud can be reproduced on your machine, and changing platform does not mean rewriting anything.

| File | What it is |
|---|---|
| `ci/ci.sh` | The steps of each project: `setup`, `lint`, `build`, `test`, `release`. Its `# gdc-ci` lines remember the image and the deliverables |
| `.github/workflows/ci.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml` | One job per project, on every PR and on the main branch. With a `v*` tag, also the deliverables |
| `ci/run.cjs`, `package.json` | The [shortcuts](#shortcuts-npm-run-compile) |
| `ci/compose.yaml` | The local pipeline: builds and closes |
| `ci/services.yaml` | The services, which stay running |
| `.github/dependabot.yml` | Weekly updates of the pinned actions, if you did not have one |

The commands come from the [`CLAUDE.md`](../configuration.md#3-project-commands-and-keys): `setup_cmd`, `lint_cmd`, `build_cmd`, `test_cmd`, `release_cmd`, and `key[folder]` for repos with several projects. If you change one, `--check` says so and `--write --force` updates the files.

## Images

It uses the language's official image, in the version the project declares (`.nvmrc`, `global.json`, `pom.xml`, `requires-python`…) or, if it declares none or only a minimum, the current one.

- `--image <project>=<image>` chooses another one and `--out <project>=<files>` says what `release_cmd` leaves (`bin:<folder>` = the binaries in that folder). It remembers them.
- If there is no official image (Android, Flutter, Zig…), it asks.
- Xcode uses a macOS machine and WPF/MAUI/Windows Forms a Windows one: no Linux container can build them. They stay out of GitLab, where those machines depend on your plan. Unity needs a license: ask `devops`.
- Azure requires glibc and bash in its containers. When the image does not have them or something has to be installed, that job runs directly on the virtual machine.

## `--check`

Errors (exit `1`): action not pinned by hash, missing `permissions` or `write-all`, data from a PR inside a command, a secret written in a file, an unpinned `Dockerfile` image, `ci/ci.sh` out of step with `CLAUDE.md`. Warnings: `|| true` and similar, `pull_request_target`, `curl | sh`, privileged containers, a container running as root. Also an error: a build container that does not close (`restart`, `sleep infinity`), or something in `ci/services.yaml` that is not a service.

For GitHub it adds [actionlint](https://github.com/rhysd/actionlint) if it is installed (`ensure-tools.js actionlint`), and [hadolint](https://github.com/hadolint/hadolint) for the `Dockerfile` if you have it. GitLab and Azure can only validate their full syntax on their own site; the tool says so (`SALTADO`).

[`verify.js`](verify.md) runs it on every task that touches these files.

## `--run`

Needs Docker or Podman. It works on a copy of the files git sees, as in the cloud: if something works only because of an ignored file, it fails here first. It leaves nothing in your folder except `ci/out/` when you ask for `release`. The dependency cache stays in a volume (`docker volume ls`, name `gdc-ci-…`).

`--timeout <seconds>` changes the limit (540). With another agent writing code, the hook makes it wait.

## Limits

- **It never publishes or deploys**, and does not generate steps that do. Ask [`devops`](../agents/devops.md) for them.
- It never overwrites a file it did not create.
- Tests with Playwright go into the CI if the app is in Node. If it is in another language, `devops` can build an image with both.
- With the repo in Azure Repos, PRs are validated with a branch policy: Azure ignores `pr:` in the file.

Exit `0` ok, `1` findings or failure, `2` error.
