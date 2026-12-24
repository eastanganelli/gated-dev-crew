# rules.js

[English](../../en/tools/rules.md) · **Español** · [Tools](README.md)

Reglas por agente: qué no puede tocar o correr, qué puede de más, cómo tiene que trabajar. Las globales valen en todos tus proyectos, y **las del proyecto tienen prioridad**. **La forma fácil**: `/gdc-rules` y decir qué querés. Desde la terminal:

```bash
node ~/.claude/tools/rules.js                                    # qué vale acá, y de qué nivel sale
node ~/.claude/tools/rules.js --deny dev-coder "src/legacy/**"   # no puede escribir ahí
node ~/.claude/tools/rules.js --allow dev-coder "docs/api/**"    # puede, aunque su zona no lo incluya
node ~/.claude/tools/rules.js --deny-cmd "*" "npm install"       # ningún agente puede correrlo
node ~/.claude/tools/rules.js --allow-cmd devops "docker push localhost:5000/*"
node ~/.claude/tools/rules.js --rule dev-coder "Sin LINQ en este proyecto"
node ~/.claude/tools/rules.js --off qa                           # apagar un agente (--on lo prende)
node ~/.claude/tools/rules.js --remove dev-coder "src/legacy/**" # quitar una regla
node ~/.claude/tools/rules.js --test dev-coder src/legacy/a.js   # ¿puede? ¿qué regla lo dice?
```

Con `--global`, lo mismo para todos tus proyectos.

## Quién gana

```
hook del proyecto ─► regla del proyecto ─► regla global ─► lo que trae el equipo
```

Decide el primero que opina. En el mismo nivel, el agente gana sobre `*` (todos), y prohibir gana sobre permitir.

| Nivel | Archivo | ¿Se versiona? |
|---|---|---|
| Proyecto | `.gdc/config.json` | Sí, si querés compartirlo con el equipo |
| Global | `~/.claude/gdc.json` | No. Reinstalar no lo toca |

```json
{
  "parallel_max": 2,
  "agents": {
    "dev-coder": { "deny": ["src/legacy/**"], "rules": ["Sin LINQ"] },
    "qa": { "off": true },
    "*": { "deny_cmd": ["npm install"] }
  }
}
```

En los mismos archivos van las demás [claves](../configuration.md#claves-del-proyecto).

## Prohibir vale enseguida; aflojar, con tu OK

Lo que un proyecto **prohíbe** vale desde el primer momento. Lo que **afloja** un límite (`allow`, `allow_cmd`, prender un agente que apagaste) y el hook del proyecto valen recién cuando escribís `aprobar reglas` en el chat, o corrés `rules.js --trust`. Así, un repo que clonás no puede traer sus propios permisos, y un agente no puede dárselos solo.

La aprobación es para esta máquina y para ese contenido exacto: si cambia, vuelve a pedirla.

## El hook propio del proyecto: `.gdc/hook.js`

Para lo que una regla no puede expresar: algo que depende del contenido, de la rama o de otra herramienta. Es un script de Node que corre antes de cada herramienta y **antes que los controles globales**. Recibe el mismo JSON que un hook de Claude Code y responde:

| Salida | Efecto |
|---|---|
| `{"decision":"block","reason":"…"}`, o código de salida 2 | Bloquea, y el agente lee el motivo |
| `{"decision":"allow"}` | Levanta la zona de escritura o el bloqueo global de comandos para esa llamada |
| Nada | No opina: siguen los controles globales |

```js
const p = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const file = (p.tool_input || {}).file_path || '';
if (p.agent_type === 'dev-coder' && /\.designer\.cs$/i.test(file)) {
  console.log(JSON.stringify({ decision: 'block', reason: 'Lo genera el diseñador de WinForms: cambiar el .cs' }));
}
```

Vale para todas las sesiones en ese proyecto, no solo para el equipo. Si falla o tarda más de 5 segundos, no opina.

**¿Por qué no `.claude/settings.json`?** Claude Code suma los hooks de todos los niveles: uno del proyecto puede prohibir de más, pero no levantar lo que bloquea uno global. Para lo primero sirve bien; para tener prioridad, usá `.gdc/hook.js`.

## Lo que nada habilita

Git de escritura, push, tus aprobaciones y la evidencia de verificación. Ninguna regla ni hook los levanta: ver [Política de git](../git-policy.md).

Exit `0` ok o permitido, `1` no permitido en `--test`, `2` error.
