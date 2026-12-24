# sec-scan.js

[English](../../en/tools/sec-scan.md) · **Español** · [Tools](README.md)

Busca los problemas de seguridad que introdujo un cambio: código inseguro (SAST), secretos y dependencias vulnerables. Corre las herramientas en paralelo, sin agente, y muestra solo los hallazgos en líneas nuevas.

```bash
node ~/.claude/tools/sec-scan.js --close             # todo lo que tocó el plan, desde que empezó
node ~/.claude/tools/sec-scan.js                     # lo que cambió contra HEAD, con o sin plan
node ~/.claude/tools/sec-scan.js --base main         # lo que cambió contra otra rama o commit
node ~/.claude/tools/sec-scan.js --files src/a.ts --only SAST,SECRET
```

| Etiqueta | Herramienta (default) | Clave del proyecto | Cuándo |
|---|---|---|---|
| `SECRET` | gitleaks, sin mostrar el valor | `secrets_cmd` | Siempre |
| `SAST` | Opengrep, `--config auto` | `sast_cmd` | Siempre, en archivos que no son docs |
| `SCA` | osv-scanner | `sca_cmd` | Solo si cambió un manifiesto o lockfile |

[`verify.js`](verify.md) ya lo hace antes de cada commit: secretos en todos los tasks, SAST en los sensibles, dependencias si cambió un manifiesto. El Tech Leader corre `--close` una vez, al final del plan.

- Los comandos corren sin shell: nada de pipes, `&&` ni comodines. `~`, `$HOME` y `$CLAUDE_CONFIG_DIR` se expanden al principio de un argumento, y `none` desactiva un chequeo.
- Si falta una herramienta default, se instala con [`ensure-tools.js`](ensure-tools.md). Opengrep descarga sus reglas y osv-scanner consulta osv.dev, así que los dos necesitan red.
- Respeta un `.gitleaks.toml` en la raíz del repo.

## Salida

Una línea por hallazgo (máx. 15) y un resumen: `HALLAZGOS 2 — …`, `OK — …` o `NADA VERIFICADO — …`. Un chequeo que no pudo correr, o un manifiesto sin lockfile que osv-scanner pueda leer, figura como `SALTADO` con el motivo, nunca como limpio. Exit `0` sin hallazgos, `1` hallazgos, `2` error.

## Qué pasa con un hallazgo

`SECRET` y `SAST` van a `debugger`, que no puede silenciarlos con comentarios como `nosemgrep`. Si es un falso positivo, o si sigue ahí, el commit espera tu review y lo muestra como motivo. `SCA` nunca se arregla solo: decidís vos.
