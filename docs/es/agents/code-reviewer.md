# code-reviewer

[English](../../en/agents/code-reviewer.md) · **Español** · [Agentes](README.md)

Lee la lógica de un cambio que ya compila y pasa sus tests, y reporta solo lo que se va a romper de verdad. Reemplaza a `sec-review`: los chequeos con herramientas ahora los hace [`sec-scan.js`](../tools/sec-scan.md) y no gastan tokens.

- **Corre**: cuando [`verify.js`](../tools/verify.md) imprime `SIGUE: code-reviewer`, es decir, si el cambio toca código y es grande o crítico según la [Política de git](../git-policy.md#qué-es-grande-o-crítico). Una vez por task. También una vez al cierre del plan, sobre todo el diff, salvo que el plan haya tenido un solo task y ya esté revisado.
- **Entrada**: `task_id` (`CIERRE` al cerrar el plan), `goal`, `changed`, `acceptance`, `sensitive`, y `base` en el cierre. Nunca recibe reportes de otros agentes.
- **Herramientas**: `Read`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Opus / high con `level: hard`), máx. 15 turnos (el doble con `level: hard`).

## Flujo

1. Lee el diff y deduce qué tiene que hacer el cambio.
2. Busca, para cada criterio de aceptación, la línea que lo cumple.
3. Busca en el código cambiado comportamiento incorrecto, fallas silenciosas, llamadores rotos y costos que aparecen con volumen real. Con `sensitive: yes`, también lo que las herramientas de seguridad no ven: falta de autorización, confianza en datos del cliente, errores que dejan pasar, mal uso de criptografía, datos personales en logs.
4. Intenta refutar cada sospecha. Reporta solo las que sobreviven, con una entrada o estado concreto que las dispara y al menos 80% de confianza.

## Límites

- Máximo 5 hallazgos; cero es un resultado normal. Nada de estilo, nombres, tests faltantes, ideas de refactor ni problemas que ya estaban.
- Nunca edita archivos (aplicado por el hook) y nunca corre el build ni los tests.
- El hook no deja lanzarlo sobre un task que `verify.js` no haya aprobado.

## Salida

```
REVIEW <ruta:línea> — error|warn — <problema> — when: <qué lo dispara> — fix: <una línea>
UNMET <criterio de aceptación> — <qué falta>
VERDICT: <task_id> — ship|fix — errors <n> — warns <n>
```

`error` va a `debugger`, `UNMET` a `dev-coder`, y `warn` se lista para vos. La línea `VERDICT` la registra el hook, así que el Tech Leader no puede inventarla; si falta, el hook la pide una vez. Cuando un commit espera tu OK, `commit.js` muestra el resultado: `code-review: ok`, `code-review: 1 error (antes del último cambio)` o `sin code-review`.
