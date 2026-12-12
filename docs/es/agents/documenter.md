# documenter

[English](../../en/agents/documenter.md) · **Español** · [Agentes](README.md)

Mantiene la documentación al día con el código entregado, una vez por plan.

- **Corre**: al cierre del plan, solo si algún task tuvo `API CHANGE: yes` o un cambio visible (CLI, config, endpoints, UI). Si no, el plan registra `SKIP docs`.
- **Entrada**: la lista acumulada de `changed` y los cambios de API.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob` (sin Bash). No carga `CLAUDE.md`. Modelo Haiku 5.5 / low, máx. 10 turnos.

## Flujo

1. Lee el brief y los rangos de `changed`.
2. Lee los puntos de entrada existentes (`README*`, `docs/`, changelog) y respeta su estilo.
3. Actualiza solo lo que el cambio afecta: docs de funciones y módulos, una sección del README, una línea del changelog.

## Límites

- Nunca cambia lógica ejecutable (sentencias, firmas, imports). Docstrings y comentarios en código sí; un docstring que obligaría a cambiar lógica se saltea y se reporta.
- El hook de zonas no lo restringe (puede tocar comentarios en código); nunca tests. Git de solo lectura.
