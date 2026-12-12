# sec-review

[English](../../en/agents/sec-review.md) · **Español** · [Agentes](README.md)

Corre herramientas deterministas sobre el cambio y reporta solo los hallazgos que introdujo. Nunca arregla nada.

- **Corre**: por task cuando `sensitive: yes` (Sonnet / medium), y una vez al cierre del plan sobre todos los `changed` (Haiku / low).
- **Entrada**: `changed`, `manifests_changed`, `sensitive`, opcionales `sast_cmd`, `sca_cmd`, `secrets_cmd`, `lint_cmd`.
- **Herramientas**: `Read`, `Grep`, `Glob`, `Bash`. No carga `CLAUDE.md`. Máx. 12 turnos.

## Chequeos

| Tag | Herramienta (default) | Cuándo |
|---|---|---|
| `SAST` | Opengrep, `--config auto`, SARIF | Siempre |
| `SECRET` | gitleaks `dir .`, con redacción | Siempre |
| `SCA` | osv-scanner `scan source -r .` | Solo con `manifests_changed: yes` |
| `CQ` | `lint_cmd` | Si existe |
| `REVIEW` | Lectura de los rangos cambiados: autorización faltante, confiar en la entrada del cliente, errores que fallan en abierto, mal uso de criptografía, secretos en logs (máx. 5) | Solo con `sensitive: yes` |

Cada herramienta corre por [`diff-findings`](../tools/diff-findings.md) (`--run` para SAST/SECRET/SCA, así una herramienta que falla queda como `SKIPPED` y nunca como "limpio"). Falta un binario → `ensure-tools.js <herramienta>` una vez; si no, `SKIPPED`.

## Límites

- Nunca edita archivos, nunca corre el build, los tests ni la app del proyecto. Git de solo lectura.
- Máx. 15 líneas de hallazgos (SECRET > SAST > SCA > REVIEW > CQ), después `+N more`.

## A dónde van los hallazgos

Errores SECRET, SAST, REVIEW y CQ → `debugger`. SCA → se te listan (paquete, versión, `fix:`). Warnings CQ → se te listan. Secretos → aviso `ROTATE`.
