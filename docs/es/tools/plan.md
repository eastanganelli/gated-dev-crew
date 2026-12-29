# plan.js

[English](../../en/tools/plan.md) · **Español** · [Tools](README.md)

Lee y actualiza `.gdc/plan.json` para que el Tech Leader nunca tenga que leer ni reescribir el archivo entero.

El archivo es para Claude, no para personas: una línea por task abierto, sin campos vacíos. Un task commiteado se borra (queda en git log) y el plan se borra al cerrar. Lo único que queda es `.gdc/last.json`, una línea que se pisa cada vez. Lo que tengas que saber se dice en el chat.

```bash
node ~/.claude/tools/plan.js status                  # tablero: en curso, en review, listos, esperan, bloqueados (lo que muestra "estado")
node ~/.claude/tools/plan.js next                    # lo que está en curso y lo que se puede lanzar ya, o los datos del cierre (--all: con detalle)
node ~/.claude/tools/plan.js check                   # valida un plan recién escrito y muestra qué tasks van juntos
node ~/.claude/tools/plan.js set T-001 done changed=src/a.ts:1-9,tests/a.test.ts api=yes
node ~/.claude/tools/plan.js add "fix(api): handle null" files=src/a.ts
node ~/.claude/tools/plan.js drop T-001 | note "…" | human "…" | wait | ok | close
```

`deps=T-001,T-002` lista los tasks que tienen que estar commiteados antes. Rechaza tasks inexistentes, círculos y dependencias de una fase posterior. Descartar un task lo saca de los `deps` de los demás.

`check` avisa (sin rechazar) si un task declara carpetas o más de 5 archivos. Una carpeta choca con todo lo que tiene adentro.

`note` y `human` aceptan hasta 600 caracteres; una línea más larga se rechaza. Quedan las últimas 5 notas, y salen primero las que solo nombran tasks ya cerrados, que `next` marca `[obsoleta]`.

Estados: `todo`, `doing`, `done` (falta el commit), `review` (espera tu OK), `blocked`. `done` exige pasar antes por `doing`: ahí se registra qué archivos ya tenías modificados.

Los archivos del plan se excluyen con `.git/info/exclude`, sin tocar tu `.gitignore`.

## Si venís de `plan.md`

```bash
node ~/.claude/tools/plan.js migrate   # convierte un .gdc/plan.md sin terminar
node ~/.claude/tools/plan.js clean     # borra plan.md, archive/ y changes/ (solo desde tu terminal)
```
