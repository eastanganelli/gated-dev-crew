# changed-coverage.js

**English** · [Español](../../es/tools/changed-coverage.md) · [Tools](README.md)

Lists the changed lines (diff against `HEAD`) that no test executes, so `unit-tester` writes tests only for those, without reading whole files.

```bash
node ~/.claude/tools/changed-coverage.js [--report <file>]… [--base HEAD] [--files a.ts,b.ts] [--max 20]
```

```
src/a.ts: sin cubrir 12-14,20 (7/10 cubiertas)
changed-coverage: 7/10 líneas cambiadas cubiertas
```

## Reports

Run `cov_cmd` first. Formats are auto-detected:

| Format | Typical producer | Default location searched |
|---|---|---|
| lcov | Vitest/Jest (`lcov`), `flutter test --coverage`, gcovr | `coverage/lcov.info`, `lcov.info` |
| Istanbul JSON | Vitest/Jest (`json`), nyc | `coverage/coverage-final.json` |
| coverage.py JSON | `pytest --cov --cov-report=json` | `coverage.json` |
| Cobertura XML | coverlet (`XPlat Code Coverage`), `pytest-cov --cov-report=xml`, gcovr `--xml` | `coverage.xml`, `TestResults/**/coverage.cobertura.xml` |

Only lines the report considers executable count (comments and braces do not). Only code and UI files are checked.

Exit `0` everything covered, `1` uncovered changed lines, `2` error (no repo, no report, unreadable report).
