# Harness (`harness/`)

**English** · [Español](../es/harness.md) · [Docs index](README.md)

An alternative to the Tech Leader and `gdc-run.js` for unattended runs: an orchestrator written in Node that decides the order itself, runs build, tests, lint, SAST, SCA and secrets as processes (no tokens), checks with git which files each agent touched, and asks every role for validated JSON output. It works with your subscription (`claude -p`) or with an API key (Agent SDK). No phases or `/clear`: every agent starts with a clean context.

```bash
cd harness && npm install && npm link
gdc "add OAuth login"
```

The harness keeps its own roles and prompts in `harness/` and does not yet include the `unit-tester`/`qa` split, `ui-designer` or the commit policy described in these docs. Details: [harness/README.md](../../harness/README.md).
