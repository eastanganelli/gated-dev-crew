# sec-scan.js

**English** · [Español](../../es/tools/sec-scan.md) · [Tools](README.md)

Finds the security problems a change introduced: unsafe code (SAST), secrets and vulnerable dependencies. It runs the tools in parallel, with no agent, and shows only findings on new lines.

```bash
node ~/.claude/tools/sec-scan.js --close             # everything the plan touched, since it started
node ~/.claude/tools/sec-scan.js                     # what changed against HEAD, with or without a plan
node ~/.claude/tools/sec-scan.js --base main         # what changed against another branch or commit
node ~/.claude/tools/sec-scan.js --files src/a.ts --only SAST,SECRET
```

| Tag | Tool (default) | Project key | When |
|---|---|---|---|
| `SECRET` | gitleaks, redacted | `secrets_cmd` | Always |
| `SAST` | Opengrep, `--config auto` | `sast_cmd` | Always, on non-doc files |
| `SCA` | osv-scanner | `sca_cmd` | Only if a manifest or lockfile changed |

[`verify.js`](verify.md) already does this before each commit: secrets on every task, SAST on sensitive ones, dependencies when a manifest changed. The Tech Leader runs `--close` once at the end of the plan.

- Commands run without a shell: no pipes, `&&` or globs. `~`, `$HOME` and `$CLAUDE_CONFIG_DIR` are expanded at the start of an argument, and `none` disables a check.
- A missing default tool is installed with [`ensure-tools.js`](ensure-tools.md). Opengrep downloads its rules and osv-scanner queries osv.dev, so both need network.
- A `.gitleaks.toml` at the repo root is honored.

## Output

One line per finding (max 15), then a summary: `HALLAZGOS 2 — …`, `OK — …` or `NADA VERIFICADO — …`. A check that could not run, or a manifest without a lockfile for osv-scanner to read, is listed as `SALTADO` with the reason, never as clean. Exit `0` no findings, `1` findings, `2` error.

## What happens with a finding

`SECRET` and `SAST` go to `debugger`, which may not silence them with comments such as `nosemgrep`. If it is a false positive, or it stays, the commit waits for your review and shows it as the reason. `SCA` is never fixed automatically: you decide.
