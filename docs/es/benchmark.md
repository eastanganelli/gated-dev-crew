# Benchmark

[English](../en/benchmark.md) · **Español** · [Índice](README.md)

Mide al equipo sobre tareas fijas, para juzgar con números un cambio de prompt, de modelo o de regla. Está en `bench/` y no se instala.

Usa tu Claude Code y consume tu plan o tu API key. Sin `--go`, los dos comandos solo muestran qué correrían y los topes de gasto.

## El equipo completo

```bash
node bench/run.js                             # qué correría
node bench/run.js --go                        # todas las tareas, con tu copia de trabajo
node bench/run.js --go --ref HEAD --ref .     # el último commit contra tu copia de trabajo
node bench/run.js --go --tasks cupones,refactor --reps 3
```

| Tarea | Qué pone a prueba |
|---|---|
| `bug-limite` | Un bug de una línea: ¿el cambio queda chico? |
| `cupones` | Una función nueva con muchos bordes |
| `refactor` | Mismo contrato: no se esperan tests nuevos |
| `tres-independientes` | Tres módulos que se pueden hacer a la vez |
| `encadenadas` | Un task crea lo que otros dos usan |
| `pedido-ajeno` | Sensible: la regla de permisos está en el `CLAUDE.md` del proyecto, no en el pedido |
| `flag-y-docs` | Un cambio visible que tiene que llegar al README, en prosa |

Cada corrida usa un proyecto temporal con el equipo instalado adentro, así que no toca tu `~/.claude` ni tus proyectos. El benchmark hace de humano: aprueba los planes y commits que lo piden. Al final corre chequeos ocultos que el equipo nunca vio.

| Columna | Significado |
|---|---|
| `bien` | Corridas que pasaron todos los chequeos ocultos, con build y tests en verde y nada sin commitear |
| `chequeos` | Chequeos ocultos que pasaron |
| `USD`, `min`, `output`, `agentes`, `debugger` | Promedio por corrida. Más `debugger` es más retrabajo |
| `a la vez` | Pico de agentes trabajando juntos / tasks que podían ir en paralelo |

Debajo de la tabla lista lo que conviene mirar: chequeos fallidos, archivos tocados sin motivo, tests de más, comandos sin permiso. El costo es la estimación de Claude Code.

## Solo `code-reviewer`

```bash
node bench/review.js --go
node bench/review.js --go --model opus --effort high
```

Doce cambios terminados que compilan y pasan sus tests: ocho esconden un bug real (off-by-one, error tragado, falta un `await`, pedido de otro usuario, llamador roto, unidad equivocada, entrada mutada, control que deja pasar) y cuatro están bien. Informa cuántos bugs encontró y cuántos cambios sanos dieron falsa alarma. Es el barato: un solo agente por caso.

## Cómo leer los resultados

- Una sola repetición es ruido. Compará versiones con `--reps 3` o más, y confiá solo en diferencias grandes.
- Mirá `bien` antes que `USD`: ahorrar tokens no sirve si baja la calidad.
- Los resultados quedan en `bench/results/` (no se versionan). `node bench/run.js --report <archivo>` vuelve a mostrar uno.
- Límites: proyectos chicos en JavaScript, sin dependencias. No dice nada sobre repos grandes, UI ni lenguajes compilados.

## Cambiarlo

Las tareas están en `bench/tasks/index.js` y los casos de revisión en `bench/reviews/index.js`. Cada tarea necesita chequeos ocultos y una solución de referencia; cada caso, una prueba de que el bug es real. `node bench/run.js --self-check` y `node bench/review.js --self-check` lo comprueban sin modelo, y `npm test` también los corre.
