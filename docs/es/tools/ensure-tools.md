# ensure-tools.js

[English](../../en/tools/ensure-tools.md) · **Español** · [Tools](README.md)

Instala y actualiza las herramientas de análisis que usan los agentes: **Opengrep** (SAST), **osv-scanner** (SCA), **gitleaks** (secretos) y **actionlint** (workflows de GitHub), en `~/.claude/tools/bin/`. Una instalación sirve para todos los proyectos.

```bash
node ~/.claude/tools/ensure-tools.js                    # asegura todas (sin red si se chequearon hace < 7 días)
node ~/.claude/tools/ensure-tools.js opengrep gitleaks  # solo esas
node ~/.claude/tools/ensure-tools.js --update           # busca versiones nuevas ahora
node ~/.claude/tools/ensure-tools.js --check            # estado local, sin red
node ~/.claude/tools/ensure-tools.js --path             # imprime la carpeta bin
node ~/.claude/tools/ensure-tools.js --remove           # borra las herramientas instaladas
```

| Opción | Variable | Efecto |
|---|---|---|
| `--min-age-days N` | `GDC_TOOLS_MIN_AGE_DAYS` | Solo releases publicados hace al menos N días (default 7; `0` = la última) |
| `--check-every-days N` | `GDC_TOOLS_CHECK_EVERY_DAYS` | Cada cuánto buscar versiones nuevas (default 7) |
| `--require-signature` | — | Falla si una herramienta firmada no se puede verificar (requiere `cosign`) |
| `--dir <dir>` | — | Carpeta de instalación (default `~/.claude/tools`) |
| `--platform <os-arch>` | — | Bajar para otra máquina (`windows-x64`, `windows-arm64`, `darwin-x64`, `darwin-arm64`, `linux-x64`, `linux-arm64`); requiere `--dir` |

`GITHUB_TOKEN`/`GH_TOKEN` evita el límite de la API (solo se envía a api.github.com). Respeta `HTTPS_PROXY`/`NO_PROXY`. Las variables también se leen de los bloques `env` de los settings; gana la de la terminal.

## Plataformas

Windows 10/11 (x64, ARM64), macOS (Intel, Apple Silicon), Linux (x64, ARM64). Descomprime `.zip` y `.tar.gz` en JavaScript puro (sin el `tar` del sistema). En Windows crea lanzadores para bash y `.cmd`; en ARM64, Opengrep usa el binario x64 emulado (no hay build nativo). En macOS quita el atributo de cuarentena. Las herramientas que trae cada SDK (`dotnet format`, `flutter analyze`, `pio check`…) no se instalan acá.

## Seguridad

- Solo fuentes oficiales: repos fijos (`opengrep/opengrep`, `google/osv-scanner`, `gitleaks/gitleaks`, `rhysd/actionlint`), HTTPS y solo hosts de GitHub.
- Ignora drafts y prereleases, y espera una antigüedad mínima (7 días por defecto): un release comprometido suele retirarse en horas o días.
- SHA-256 contra el digest de GitHub y contra el archivo de checksums del release (si existe); tienen que coincidir, y sin ninguno no instala. La firma Sigstore de Opengrep se verifica con `cosign` si está instalado.
- Prueba de humo (`--version`) antes de reemplazar la versión anterior; si falla, no toca nada.

Los agentes no pueden instalar herramientas de otra forma: `guard.js` les bloquea `curl -o`, `wget`, `curl | sh`, `winget`, `pip install`, `npm -g`, `go install` y similares.
