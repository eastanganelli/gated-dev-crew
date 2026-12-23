# plan.js

[English](../../en/tools/plan.md) · **Español** · [Tools](README.md)

Lee y actualiza `.gdc/plan.json` para que el Tech Leader nunca tenga que leer ni reescribir el archivo entero.

El archivo es para Claude, no para personas: una línea por task abierto, sin campos vacíos. Un task commiteado se borra (queda en git log) y el plan se borra al cerrar. Lo único que queda es `.gdc/last.json`, una línea que se pisa cada vez. Lo que tengas que saber se dice en el chat.

```bash
node ~/.claude/tools/plan.js status                  # resumen corto (lo que muestra "estado")
node ~/.claude/tools/plan.js next                    # solo el próximo task abierto, o los datos del cierre
node ~/.claude/tools/plan.js check                   # valida y normaliza un plan recién escrito
node ~/.claude/tools/plan.js set T-001 done changed=src/a.ts:1-9,tests/a.test.ts api=yes
node ~/.claude/tools/plan.js add "fix(api): handle null" files=src/a.ts
node ~/.claude/tools/plan.js drop T-001 | note "…" | human "…" | wait | ok | close
```

Estados: `todo`, `doing`, `done` (falta el commit), `review` (espera tu OK), `blocked`. `done` exige pasar antes por `doing`: ahí se registra qué archivos ya tenías modificados.

Los archivos del plan se excluyen con `.git/info/exclude`, sin tocar tu `.gitignore`.

## Si venís de `plan.md`

```bash
node ~/.claude/tools/plan.js migrate   # convierte un .gdc/plan.md sin terminar
node ~/.claude/tools/plan.js clean     # borra plan.md, archive/ y changes/ (solo desde tu terminal)
```
