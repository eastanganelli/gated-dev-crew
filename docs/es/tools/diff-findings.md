# diff-findings.js

[English](../../en/tools/diff-findings.md) · **Español** · [Tools](README.md)

Deja solo los hallazgos que caen en líneas agregadas o modificadas, para que los agentes vean lo que introdujo el cambio y no la deuda técnica previa.

```bash
<herramienta> | node ~/.claude/tools/diff-findings.js [opciones]
node ~/.claude/tools/diff-findings.js [opciones] --run <comando> [args…]    # recomendado para SAST/SCA/secretos
```

Ejemplos:

```bash
node ~/.claude/tools/diff-findings.js --tag SAST --require-json --run ~/.claude/tools/bin/opengrep scan --config p/python --sarif --quiet src
ruff check --output-format concise src | node ~/.claude/tools/diff-findings.js --tag CQ
```

## Entrada (detección automática)

- **SARIF**: opengrep, gitleaks, ESLint con el formatter SARIF, etc.
- **JSON de osv-scanner**: vulnerabilidades de paquetes agregados o cambiados en lockfiles/manifiestos del diff.
- **Líneas de linter**: `ruta:línea[:col]: mensaje` (clang-tidy, cppcheck, ruff, eslint unix, biome, tsc…), MSBuild/dotnet `ruta(l,c): warning CA1234: …`, dart/flutter analyze (formato por defecto y `--format=machine`).

## Opciones

| Opción | Efecto |
|---|---|
| `--base <ref>` | Contra qué comparar (default `HEAD`). Los archivos sin seguimiento cuentan completos |
| `--format <f>` | `auto`, `sarif`, `osv`, `lines` |
| `--tag <TAG>` | Prefijo de cada línea de salida (`SAST`, `SECRET`, `SCA`, `CQ`, `A11Y`…) |
| `--max <n>` | Máximo de hallazgos a imprimir (default 25) |
| `--all` | No filtra por diff (para depurar) |
| `--require-json` | La entrada tiene que ser SARIF o JSON de osv; vacía o no JSON sale con 2 en vez de "limpio" |
| `--ok-exit <lista>` | Con `--run`: códigos de salida válidos de la herramienta (default `0,1`) |
| `--clean-exit <lista>` | Con `--run`: códigos que significan "nada que revisar" (p. ej. 128 en osv-scanner) |
| `--run …` | Todo lo que sigue es el comando a ejecutar (sin shell) |

Por qué `--run`: el script ejecuta la herramienta y controla su código de salida; si falló (sin red, reglas que no bajan) sale con 2 en vez de reportar limpio. Con un pipe ese error se pierde: osv-scanner sin red imprime JSON vacío.

## Salida y códigos

Una línea por hallazgo: `[TAG ]ruta:línea [regla] mensaje`, y un resumen. Sale con `0` nada nuevo, `1` hallazgos nuevos, `2` error (no es repo git, entrada ilegible, la herramienta falló).
