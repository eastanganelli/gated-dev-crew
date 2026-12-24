# test-budget.js

**English** · [Español](../../es/tools/test-budget.md) · [Tools](README.md)

Counts the test cases added in the diff and compares them with the budget. `guard.js` applies the same count live, per Edit/Write; this script is for checking by hand or in CI.

```bash
node ~/.claude/tools/test-budget.js [--base HEAD] [--kind unit|e2e|all] [--budget N] [--task T-001]
```

```
tests: +5 (unit 5, e2e 0) — budget 6 — ok — tests/a.test.ts +5
```

- **Budget** without `--budget`: unit from `.gdc/changes/<task>.json` (written by `change-detect --task` or the hook) or recomputed from the diff; e2e from `e2e_budget_max` (8); `all` adds both.
- **Counted patterns**: `it(`, `test(`, `specify(`, `testWidgets(` (and `.only`, `.skip`, `.each`…; `describe` and `test.describe` do not count), `def test_`, `[Fact]`, `[Theory]`, `[Test]`, `[TestMethod]`, `[UnityTest]`, `TEST(`, `TEST_F(`, `TEST_CASE(`, `func Test`, `#[test]`, `@Test`; RSpec and Minitest (`it '…'`, `def test_`), PHPUnit and Pest (`function test…`, `#[Test]`, `it(`), XCTest and Swift Testing, ExUnit.
- A file counts as unit or e2e according to `unit_test_globs` / `e2e_globs`.

Exit `0` within budget, `1` over budget, `2` error.
