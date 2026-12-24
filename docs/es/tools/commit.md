# commit.js

[English](../../en/tools/commit.md) · **Español** · [Tools](README.md)

El único camino para que el equipo commitee. Un task del plan = un commit. Reglas: [Política de git](../git-policy.md).

```bash
node ~/.claude/tools/commit.js T-001 [--why "<por qué, 1-3 líneas>"]
node ~/.claude/tools/commit.js T-001 --check       # qué pasaría, sin commitear
node ~/.claude/tools/commit.js --lint "<título>"   # valida un título
```

| Salida | Exit | Significa |
|---|---|---|
| `OK T-001 <sha> <título> — <autor>` | 0 | Commiteado; el task sale del plan |
| `REVIEW T-001 …` | 3 | Grande o crítico: espera a que escribas `aprobar T-001` |
| `SUGERIDO T-001: <título>` | 0 | `human-only`: no commiteó, se lista al final |
| `ERROR: …` | 2 | Título inválido, task que no está `done`, sin verificar o cambiado después de pasar [`verify.js`](verify.md), o lo rechazó git o un hook del proyecto |

- Commitea solo los archivos del task (`changed`). Lo demás que tengas modificado o en staging queda como estaba.
- Los hooks `pre-commit` de tu proyecto corren normal. Si rechazan, el índice se restaura.
- No corre en medio de un merge o rebase. Nunca hace push.
