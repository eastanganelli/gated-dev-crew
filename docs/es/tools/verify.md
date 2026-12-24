# verify.js

[English](../../en/tools/verify.md) · **Español** · [Tools](README.md)

Corre el build, los tests, el lint y los chequeos de seguridad de un task como procesos comunes, sin gastar tokens de un agente, y guarda la evidencia que exige [`commit.js`](commit.md). Que un agente diga "los tests pasan" no alcanza para commitear.

```bash
node ~/.claude/tools/verify.js T-001             # lo que el task necesita
node ~/.claude/tools/verify.js T-001 T-002       # una tanda: un build para todos
node ~/.claude/tools/verify.js T-001 --full      # suites completas, también e2e/API
node ~/.claude/tools/verify.js T-001 --dry-run   # muestra los comandos sin correrlos
```

El task necesita `changed` antes: `plan.js set T-001 doing changed=src/a.ts,tests/a.test.ts`.

## Qué corre

En este orden, y frena en la primera falla. Los comandos salen de la [configuración](../configuration.md#comandos) del proyecto.

| Paso | Comando | Sobre qué archivos |
|---|---|---|
| build | `build_cmd` | — |
| tests | `test_cmd` | Los tests que tocó el task, más los que se llaman como el código que cambió (`auth.ts` → `auth.test.ts`, `test_auth.py`, `AuthTests.cs`). Si no hay ninguno, si son más de 30 o si no queda otro task abierto: la suite completa |
| e2e, API | `e2e_cmd`, `api_test_cmd` | Solo con esa `surface`, y solo los specs relacionados. Si no hay, se saltea y se informa |
| lint | `lint_cmd` | Los archivos cambiados, solo hallazgos en líneas nuevas. Informa, nunca bloquea |
| seguridad | [`sec-scan`](sec-scan.md) | Los archivos cambiados, solo líneas nuevas. Secretos en todos los tasks, SAST si es `sensitive`, dependencias si cambió un manifiesto. Un hallazgo no hace fallar la corrida, pero el commit va a pedir tu review |

- `{files}` se reemplaza por los archivos elegidos. Un marcador como `<Clase>` (`dotnet test --filter`) o `<test_dir>` (`pio test -f`) se completa con cada archivo de test. Para la suite completa, esa opción se quita.
- Si el task tocó pipelines o contenedores, primero les corre [`pipeline.js --check`](pipeline.md#--check). Esa falla va a `devops`.
- Los comandos con carpeta (`test_cmd[api]`) corren dentro de ella, y solo si el task tocó archivos ahí. El último task corre los de todas las carpetas que tocó el plan.
- Un comando sin `{files}` ni marcador (`ctest`, `cargo test`, `make test`) corre siempre entero.
- Si `lint_cmd` es igual a `build_cmd`, corre una sola vez.
- `verify_timeout` (540 s) es el tope de toda la corrida. Subilo solo fuera de Claude Code: su herramienta Bash corta a los 600 s.

## Salida

| Salida | Exit | Significa |
|---|---|---|
| `OK T-001 — build ok 3s · tests ok (2 archivos) 5s · lint limpio` | 0 | Verificado. Las líneas `CQ`, si hay, son hallazgos de lint en líneas nuevas; `SECRET`, `SAST` y `SCA` son hallazgos de seguridad. La última línea, `SIGUE: …`, es el próximo paso: `debugger`, `code-reviewer` o `commit` |
| `SIN COMANDOS T-001 …` | 0 | No hay `build_cmd` ni nada para testear: el commit va a pedir tu review |
| `FAIL: T-001 tests` + `kind`, `repro`, `exit`, `log` y las líneas relevantes | 1 | Va tal cual a `debugger` |
| `ERROR: …` | 2 | No hay plan, falta `changed`, o un comando tiene un marcador sin completar |

El log completo queda en `.gdc/changes/T-001.log` hasta que se commitea el task.

Con varios tasks, cada uno tiene su resultado. Una falla compartida se informa una vez, con el task cuyos archivos aparecen en la salida, y `SIN VERIFICAR` lista los que hay que volver a correr.

## La evidencia

Se guarda en `.git/gdc-verify.json`: una huella de los archivos del task más los comandos usados. Si cambia alguno de esos archivos o comandos, vence, y `commit.js` se niega hasta verificar de nuevo. Los agentes no pueden escribir ese archivo con sus herramientas de edición.

Cubre los archivos del task, no el resto del repo, y los tests relacionados se buscan por nombre: un test que se rompe en otro lado aparece en la suite completa del último task.

No hace falta para cambios que solo tocan docs, para commits que hacés desde tu terminal, ni con `verify: off` en la configuración del proyecto.
