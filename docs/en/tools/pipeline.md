# pipeline.js

**English** · [Español](../../es/tools/pipeline.md) · [Tools](README.md)

Generates, checks and runs the project's pipelines: a local one with Docker Compose, GitHub Actions, GitLab CI and Azure Pipelines, in containers whenever possible. **The easy way**: `/gdc-devops`. From a terminal:

```bash
node ~/.claude/tools/pipeline.js                       # show what it would generate; writes nothing
node ~/.claude/tools/pipeline.js --write --local       # build in a Linux container and get the binary back
node ~/.claude/tools/pipeline.js --write --github      # create it (also --gitlab, --azure; several at once)
node ~/.claude/tools/pipeline.js --check               # security, unpinned versions, differences with CLAUDE.md
node ~/.claude/tools/pipeline.js --run                 # run the CI on your machine, in the cloud's container
node ~/.claude/tools/pipeline.js --run api test        # one project, one step
node ~/.claude/tools/pipeline.js --run api setup release   # build the deliverable; it ends up in ci/out/
```

## Local pipeline: `--local`

Creates `ci/compose.yaml`, which builds the project in a Linux container and leaves the result on your machine. From then on it only needs Docker, not this tool:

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

Only a `webapp`, `webapi` or `webservice` stays running, in any language. If [`project_type`](../configuration.md#project-keys) says it is one, `--local` also creates `ci/services.yaml`, separate from the one that builds:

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
