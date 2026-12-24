# usage-report.js

[English](../../en/tools/usage-report.md) · **Español** · [Tools](README.md)

Cuántos tokens gastó cada agente del equipo.

```bash
node ~/.claude/tools/usage-report.js                 # todas las sesiones registradas
node ~/.claude/tools/usage-report.js --last 3        # las últimas 3 sesiones
node ~/.claude/tools/usage-report.js --since 2026-11-20
node ~/.claude/tools/usage-report.js --session <id>
node ~/.claude/tools/usage-report.js --json
```

Lee `~/.claude/tools/usage-log.jsonl` (lo escribe `guard.js` al terminar cada subagente) y los transcripts de Claude Code (subagentes y sesión principal), y suma tokens de entrada, caché y salida por agente y modelo.

El **costo** es una estimación con precios de API por millón de tokens (tabla `PRICES`, editable), con el precio de lectura de caché propio de cada modelo y la tarifa más alta de Haiku 5.5 en pedidos de más de 100k tokens de entrada. En planes de suscripción no es lo que pagás, pero muestra el peso relativo de agentes y modelos.

Medí 2–3 tareas reales antes y después de cada cambio al equipo, y anotá también los ciclos de debugger y los escalados: ahorrar tokens no sirve si baja la calidad.
