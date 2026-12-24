# ensure-tools.js

**English** · [Español](../../es/tools/ensure-tools.md) · [Tools](README.md)

Installs and updates the analysis tools the agents use: **Opengrep** (SAST), **osv-scanner** (SCA), **gitleaks** (secrets) and **actionlint** (GitHub workflows), into `~/.claude/tools/bin/`. One install serves every project.

```bash
node ~/.claude/tools/ensure-tools.js                    # ensure all (no network if checked < 7 days ago)
node ~/.claude/tools/ensure-tools.js opengrep gitleaks  # only these
node ~/.claude/tools/ensure-tools.js --update           # check for new versions now
node ~/.claude/tools/ensure-tools.js --check            # local status, no network
node ~/.claude/tools/ensure-tools.js --path             # print the bin folder
node ~/.claude/tools/ensure-tools.js --remove           # delete installed tools
```

| Option | Variable | Effect |
|---|---|---|
| `--min-age-days N` | `GDC_TOOLS_MIN_AGE_DAYS` | Only releases published at least N days ago (default 7; `0` = latest) |
| `--check-every-days N` | `GDC_TOOLS_CHECK_EVERY_DAYS` | How often to look for new versions (default 7) |
| `--require-signature` | — | Fail if a signed tool cannot be verified (needs `cosign`) |
| `--dir <dir>` | — | Install folder (default `~/.claude/tools`) |
| `--platform <os-arch>` | — | Download for another machine (`windows-x64`, `windows-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`); needs `--dir` |

`GITHUB_TOKEN`/`GH_TOKEN` avoids the API rate limit (sent only to api.github.com). `HTTPS_PROXY`/`NO_PROXY` are honored. Variables are also read from the `env` blocks of the settings files; the terminal wins.

## Platforms

Windows 10/11 (x64, ARM64), macOS (Intel, Apple Silicon), Linux (x64, ARM64). `.zip` and `.tar.gz` are extracted in pure JavaScript (no system `tar`). On Windows it creates launchers for bash and `.cmd`; on ARM64 Opengrep uses the x64 binary under emulation (no native build). On macOS it removes the quarantine attribute. Tools that ship with each SDK (`dotnet format`, `flutter analyze`, `pio check`…) are not installed here.

## Security

- Official sources only: fixed repos (`opengrep/opengrep`, `google/osv-scanner`, `gitleaks/gitleaks`, `rhysd/actionlint`), HTTPS, GitHub hosts only.
- Ignores drafts and prereleases, and waits a minimum age (default 7 days): a compromised release is usually pulled within hours or days.
- SHA-256 checked against GitHub's digest and the release checksums file (when present); both must match, and without either it does not install. Opengrep's Sigstore signature is verified with `cosign` when installed.
- Smoke test (`--version`) before replacing the previous version; on failure nothing changes.

Agents cannot install tools any other way: `guard.js` blocks `curl -o`, `wget`, `curl | sh`, `winget`, `pip install`, `npm -g`, `go install` and similar for crew agents.
