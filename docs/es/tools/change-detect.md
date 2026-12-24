# change-detect.js

[English](../../en/tools/change-detect.md) · **Español** · [Tools](README.md)

Qué cambió de verdad en el working tree respecto de `HEAD`. Cada task se commitea al cerrarse, así que todo lo que todavía no se commiteó es "el cambio". Decide si hacen falta tests nuevos.

```bash
node ~/.claude/tools/change-detect.js [--base HEAD] [--files a.ts,b.ts] [--changed "src/a.ts:10-40,src/b.ts"] [--task T-001] [--json]
```

```
kind: code — new: parse,Foo — changed: run — unit: write+run (budget 9) — surface: api — files: 3
```

| Campo | Significado |
|---|---|
| `kind` | `none`, `format` (solo espacios), `docs`, `config`, `tests`, `ui`, `code` |
| `new` / `changed` | Funciones, métodos y clases agregados / modificados (firma o cuerpo) |
| `unit` | `write+run` solo con símbolos nuevos o modificados; `run` si hay código pero ningún símbolo cambió (sin tests nuevos: los existentes los corre [`verify.js`](verify.md)); `skip` si no hay código |
| `budget` | `test_budget_per_symbol` × símbolos, mínimo 1, máximo `test_budget_max` (3 y 10 por defecto) |
| `surface` | Sugerencia: `ui` (archivos de `ui_globs`), `api` (código bajo `routes`, `controllers`, `api`, `handlers`…), `both`, `none` |

`--changed` limita el análisis a los rangos del brief (`ruta:inicio-fin`). `--task T-00N` guarda el resultado en `.gdc/changes/<task>.json`. `--json` imprime el resultado completo.

## Cómo funciona

- Lee `git diff --unified=0` más los archivos sin seguimiento.
- Ignora las líneas que solo cambiaron espacios y las líneas de comentario.
- Encuentra declaraciones con regex por lenguaje: JS/TS (también Vue/Svelte), C#, C/C++ (incluye `Clase::metodo`, `IRAM_ATTR`), Dart, Python, Go, Rust, Java, Kotlin, Scala, PHP, Ruby, Swift y Elixir. En Shell, PowerShell, Lua, Zig, R, Haskell y otros busca las palabras habituales (`function`, `def`, `fn`, `class`…) y, si no encuentra ninguna, cuenta el archivo como un cambio: mejor permitir un test de más que dejar un lenguaje sin tests.
- Una línea cambiada que no es declaración se atribuye a la declaración más cercana hacia arriba en el archivo actual (la función que la contiene).
- Una declaración que está en las líneas quitadas y en las agregadas es "modificada"; solo en las agregadas, "nueva".

No compila nada: una sintaxis rara (macros, firmas largas en varias líneas) puede leerse mal. El hook la usa como gate, así que un error significa que una decisión del gate puede estar mal, no que el código lo esté.

Sale con `0` ok, `2` error (no es repo git).
