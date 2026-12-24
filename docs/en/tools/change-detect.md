# change-detect.js

**English** · [Español](../../es/tools/change-detect.md) · [Tools](README.md)

What actually changed in the working tree compared with `HEAD`. Each task is committed when it closes, so everything not yet committed is "the change". It decides whether new tests are needed.

```bash
node ~/.claude/tools/change-detect.js [--base HEAD] [--files a.ts,b.ts] [--changed "src/a.ts:10-40,src/b.ts"] [--task T-001] [--json]
```

```
kind: code — new: parse,Foo — changed: run — unit: write+run (budget 9) — surface: api — files: 3
```

| Field | Meaning |
|---|---|
| `kind` | `none`, `format` (whitespace only), `docs`, `config`, `tests`, `ui`, `code` |
| `new` / `changed` | Functions, methods and classes added / modified (signature or body) |
| `unit` | `write+run` only with new or modified symbols; `run` if there is code but no symbol change (no new tests: [`verify.js`](verify.md) runs the existing ones); `skip` if there is no code |
| `budget` | `test_budget_per_symbol` × symbols, at least 1, at most `test_budget_max` (3 and 10 by default) |
| `surface` | Hint: `ui` (files in `ui_globs`), `api` (code under `routes`, `controllers`, `api`, `handlers`…), `both`, `none` |

`--changed` restricts the analysis to the brief's ranges (`path:start-end`). `--task T-00N` saves the JSON result in `.gdc/changes/<task>.json`. `--json` prints the full result.

## How it works

- Reads `git diff --unified=0` plus untracked files.
- Ignores lines whose only change is whitespace, and comment lines.
- Finds declarations with per-language regexes: JS/TS (also Vue/Svelte), C#, C/C++ (including `Class::method`, `IRAM_ATTR`), Dart, Python, Go, Rust, Java, Kotlin, Scala, PHP, Ruby, Swift and Elixir. For Shell, PowerShell, Lua, Zig, R, Haskell and other languages it looks for the usual keywords (`function`, `def`, `fn`, `class`…) and, if it finds none, counts the file as one change: better to allow one test too many than to leave a language without tests.
- A changed line that is not a declaration is attributed to the closest declaration above it in the current file (its enclosing function).
- A declaration present in both removed and added lines is "changed"; only in added lines, "new".

It does not compile anything: unusual syntax (macros, very long signatures across lines) can be misread. The hook uses it as a gate, so a miss means one gate decision may be wrong, not that the code is wrong.

Exit `0` ok, `2` error (not a git repo).
