# qa

**English** · [Español](../../es/agents/qa.md) · [Agents](README.md)

Verifies user-visible behavior: UI flows with Playwright and HTTP/API contracts. Never unit tests (that is [`unit-tester`](unit-tester.md)).

- **Runs**: step d, only with `surface: ui|api|both` (the hook blocks `none`) and types `feat` or `fix`.
- **Input**: `task_id`, `mode`, `surface`, `changed`, `acceptance`, `a11y`, `e2e_cmd` (UI) and/or `api_test_cmd` (API), optional `base_url`.
- **Tools**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Model Sonnet 5.6 / medium (Haiku / low in `run`), max 25 turns (twice that with `level: hard`).

## Modes

| Mode | When | Does |
|---|---|---|
| `write+run` | new or changed screen, flow, endpoint or response shape | Writes a few e2e/API tests, runs the affected ones |
| `run` | fallback, only if [`verify.js`](../tools/verify.md) cannot run those specs | Runs affected e2e/API tests; never writes files |

## Environment

- No tests set up yet: [`init.js --e2e`](../tools/init.md#ui-and-api-tests---e2e) prepares them for an app in any language.
- The app is started and stopped by `webServer` in `playwright.config` (inside the test command). No `webServer` and no `base_url` → `BLOCKED`. It never starts a dev server itself.
- Token-saving flags: `--reporter=line`, only affected specs or `--grep`, `--only-changed`, `--last-failed` on the re-run, `trace: 'retain-on-failure'` (it reports the trace path, not its content).
- To explore the live UI it uses `playwright-cli` (writes snapshots to disk) when installed, never Playwright MCP. Reading the component source comes first.

## What it tests

**UI** (`surface: ui|both`)
- Locators by role, label or text (`getByRole`, `getByLabel`, `getByText`). Needing a `data-testid` because there is no accessible name is reported as an `A11Y` finding.
- Web-first assertions; never `waitForTimeout`.
- One flow per acceptance item plus one error path (validation, empty state or API failure).
- With `a11y` ≠ `none`: one `@axe-core/playwright` scan per new/changed screen with WCAG 2.0/2.1/2.2 A and AA tags (AAA adds `wcag2aaa`), and a keyboard check (Tab to reach, Enter/Space to operate, visible focus).

**API** (`surface: api|both`), with the Playwright `request` fixture or the project's tool
- Success status and response shape per changed endpoint.
- One invalid input → 4xx without stack traces or internal details.
- Auth: missing/invalid token → 401/403; another user's resource → 403/404 (OWASP A01/A07). An injection payload only where free text reaches a query (A05).
- Schemathesis, if it is in `api_test_cmd`, on the changed operations only.

## Limits

- **Budget**: `e2e_budget_max` new tests per task (default 8), enforced by the hook. Priority: acceptance > auth/error > a11y > edge.
- Writes only `e2e_globs` files and `playwright.config.*`. No visual snapshots unless the project already has them. No new framework or dependency (missing `@axe-core/playwright` → `A11Y: skipped`).
- Max 3 test commands per run; never `--headed`, `--ui`, `--debug`. Read-only git.

## Output

```
PASS: <task_id> — mode — surface — tests: <n> — new: <n> (ui, api, a11y) — files — cmd
FAIL: <test> · kind: test-fail|PROD BUG|A11Y · at · expected · actual · repro · trace · suspect (guess)
SUMMARY: <task_id> — pass: <n> fail: <n> — handoff: debugger|ui-designer|none
```

`PROD BUG` goes to `debugger`; `A11Y` goes to `ui-designer apply`.
