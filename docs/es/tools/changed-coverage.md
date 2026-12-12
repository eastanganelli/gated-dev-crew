# changed-coverage.js

[English](../../en/tools/changed-coverage.md) · **Español** · [Tools](README.md)

Lista las líneas cambiadas (diff contra `HEAD`) que ningún test ejecuta, para que `unit-tester` escriba tests solo para esas, sin leer archivos enteros.

```bash
node ~/.claude/tools/changed-coverage.js [--report <archivo>]… [--base HEAD] [--files a.ts,b.ts] [--max 20]
```

```
src/a.ts: sin cubrir 12-14,20 (7/10 cubiertas)
changed-coverage: 7/10 líneas cambiadas cubiertas
```

## Reportes

Primero corré `cov_cmd`. Los formatos se detectan solos:

| Formato | Lo genera | Dónde lo busca por defecto |
|---|---|---|
| lcov | Vitest/Jest (`lcov`), `flutter test --coverage`, gcovr | `coverage/lcov.info`, `lcov.info` |
| Istanbul JSON | Vitest/Jest (`json`), nyc | `coverage/coverage-final.json` |
| coverage.py JSON | `pytest --cov --cov-report=json` | `coverage.json` |
| Cobertura XML | coverlet (`XPlat Code Coverage`), `pytest-cov --cov-report=xml`, gcovr `--xml` | `coverage.xml`, `TestResults/**/coverage.cobertura.xml` |

Solo cuentan las líneas que el reporte considera ejecutables (comentarios y llaves no). Solo se revisan archivos de código y de UI.

Sale con `0` todo cubierto, `1` hay líneas cambiadas sin cubrir, `2` error (sin repo, sin reporte o reporte ilegible).
