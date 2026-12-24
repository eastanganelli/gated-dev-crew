---
name: gdc-rules
description: Restricciones, permisos y hooks propios de un proyecto para los agentes del equipo. Lo del proyecto tiene prioridad sobre lo global. Solo se ejecuta manualmente con /gdc-rules.
disable-model-invocation: true
argument-hint: "[qué querés permitir, prohibir o controlar en este proyecto]"
model: {{MODEL_SONNET}}
effort: medium
---

# Objetivo
Que el equipo se comporte en este proyecto como quiere el humano, sin tocar lo global.

Pedido: $ARGUMENTS

# Pasos
1. `node {{CLAUDE_HOME}}/tools/rules.js` muestra lo que vale hoy y de qué nivel sale. Sin pedido: mostrarlo, explicar en 3 líneas qué se puede cambiar, y preguntar.
2. Elegir lo más simple que alcance:
   - Archivos: `--deny <agente> "<glob>"`, `--allow <agente> "<glob>"`.
   - Comandos: `--deny-cmd <agente> "<comando>"`, `--allow-cmd <agente> "<comando>"`. `*` = cualquier texto; "npm install" cubre también "npm install x".
   - Forma de trabajar (estilo, bibliotecas, convenciones): `--rule <agente> "<frase corta>"`.
   - Apagar un agente: `--off <agente>`.
   - `"*"` como agente = todos.
   - Límites y claves (`parallel_max`, `model_max`, topes de tests, globs…): `node {{CLAUDE_HOME}}/tools/init.js --set "clave=valor"`.
   - Solo si nada de eso alcanza (depende del contenido, de otra herramienta, de la rama…): un hook propio, `.gdc/hook.js`.
3. Comprobar con `--test <agente> <archivo>` o `--test <agente> --cmd "<comando>"`, un caso que tiene que pasar y uno que no.
4. Dice `SIN APROBAR` → mostrarle al humano la lista exacta, en lenguaje simple, y pedirle que escriba `aprobar reglas`. Prohibir vale enseguida; aflojar, no.

# Hook propio: `.gdc/hook.js`
Script de Node sin dependencias. Corre antes de cada herramienta, antes que los controles globales. Recibe por stdin el JSON del hook de Claude Code (`tool_name`, `tool_input`, `agent_type`, `cwd`…) y responde por stdout:
- `{"decision":"block","reason":"<qué hacer en su lugar>"}` → bloquea.
- `{"decision":"allow"}` → levanta la zona de escritura o el bloqueo de comandos globales para esa llamada.
- nada → no opina, siguen los controles globales.

    const p = JSON.parse(require('fs').readFileSync(0, 'utf8'));
    const file = (p.tool_input || {}).file_path || '';
    if (p.agent_type === 'dev-coder' && /\.designer\.cs$/i.test(file))
      console.log(JSON.stringify({ decision: 'block', reason: 'Lo genera el diseñador de WinForms: cambiar el .cs' }));

Rápido (menos de 100 ms; a los 5 s se lo ignora), sin red y sin efectos. Probarlo con un JSON de ejemplo antes de mostrarlo. Cada cambio pide un OK nuevo.
Un hook que solo tiene que correr algo o prohibir de más también puede ir en `.claude/settings.json` del proyecto: Claude Code lo suma a los globales, pero no los puede pisar.

# Reglas
- Nada de esto habilita git de escritura, push ni las autorizaciones y la evidencia del equipo. Si lo piden, decirlo.
- Nunca editar `.gdc/config.json` a mano ni quitar una regla: eso lo hace el humano (`rules.js --remove` en su terminal).
- Respuestas cortas.
