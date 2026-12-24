# Benchmark

**English** · [Español](../es/benchmark.md) · [Docs index](README.md)

Measures the crew on fixed tasks, so a change to a prompt, a model or a rule can be judged by numbers and not by feel. It lives in `bench/` and is not installed.

It uses your Claude Code and spends from your plan or API key. Without `--go`, both commands only show what they would run and the spending caps.

## The whole crew

```bash
node bench/run.js                             # what it would run
node bench/run.js --go                        # all tasks, with your working copy
node bench/run.js --go --ref HEAD --ref .     # last commit against your working copy
node bench/run.js --go --tasks cupones,refactor --reps 3
```

| Task | What it tests |
|---|---|
| `bug-limite` | One-line bug: does it stay small? |
| `cupones` | A new function with many edge cases |
| `refactor` | Same contract: no new tests expected |
| `tres-independientes` | Three modules that can be built at the same time |
| `encadenadas` | One task creates what two others use |
| `pedido-ajeno` | Sensitive: the permission rule is in the project's `CLAUDE.md`, not in the request |
| `flag-y-docs` | A visible change that must reach the README, in prose |

Each run happens in a temporary project with the crew installed inside it, so your `~/.claude` and your projects are not touched. The benchmark plays the human: it approves the plans and commits that ask for it. At the end it runs hidden checks the crew never saw.

| Column | Meaning |
|---|---|
| `bien` | Runs that passed every hidden check, with build and tests green and nothing left uncommitted |
| `chequeos` | Hidden checks passed |
| `USD`, `min`, `output`, `agentes`, `debugger` | Average per run. More `debugger` means more rework |
| `a la vez` | Peak of agents working at once / tasks that could go in parallel |

Below the table it lists what to look at: failed checks, files touched for no reason, unneeded tests, denied commands. Cost is Claude Code's own estimate.

## Only `code-reviewer`

```bash
node bench/review.js --go
node bench/review.js --go --model opus --effort high
```

Twelve finished changes that build and pass their tests: eight hide a real bug (off-by-one, swallowed error, missing `await`, someone else's order, broken caller, wrong unit, mutated input, fail-open check) and four are fine. It reports how many bugs were found and how many healthy changes raised a false alarm. This is the cheap one: a single agent per case.

## Reading the results

- One repetition is noise. Compare versions with `--reps 3` or more, and trust large differences only.
- Look at `bien` before `USD`: saving tokens is pointless if quality drops.
- Results are saved in `bench/results/` (not versioned). `node bench/run.js --report <file>` prints one again.
- Limits: small JavaScript projects with no dependencies. It says nothing about large repos, UI or compiled languages.

## Changing it

Tasks are in `bench/tasks/index.js` and review cases in `bench/reviews/index.js`. Each task needs hidden checks and a reference solution; each case, a proof that the bug is real. `node bench/run.js --self-check` and `node bench/review.js --self-check` verify that without a model, and `npm test` runs them too.
