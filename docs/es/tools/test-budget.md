# test-budget.js

[English](../../en/tools/test-budget.md) · **Español** · [Tools](README.md)

Cuenta los casos de test agregados en el diff y los compara con el tope. `guard.js` aplica el mismo conteo en vivo, en cada Edit/Write; este script sirve para chequear a mano o en CI.

```bash
node ~/.claude/tools/test-budget.js [--base HEAD] [--kind unit|e2e|all] [--budget N] [--task T-001]
```

```
tests: +5 (unit 5, e2e 0) — budget 6 — ok — tests/a.test.ts +5
```

- **Tope** sin `--budget`: unit sale de `.gdc/changes/<task>.json` (lo escriben `change-detect --task` o el hook) o se recalcula con el diff; e2e sale de `e2e_budget_max` (8); `all` suma los dos.
- **Patrones que cuenta**: `it(`, `test(`, `specify(`, `testWidgets(` (y `.only`, `.skip`, `.each`…; `describe` y `test.describe` no cuentan), `def test_`, `[Fact]`, `[Theory]`, `[Test]`, `[TestMethod]`, `[UnityTest]`, `TEST(`, `TEST_F(`, `TEST_CASE(`, `func Test`, `#[test]`, `@Test`; RSpec y Minitest (`it '…'`, `def test_`), PHPUnit y Pest (`function test…`, `#[Test]`, `it(`), XCTest y Swift Testing, ExUnit.
- Un archivo cuenta como unit o e2e según `unit_test_globs` / `e2e_globs`.

Sale con `0` dentro del tope, `1` se pasa, `2` error.
