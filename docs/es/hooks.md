# Hooks: `guard.js`

[English](../en/hooks.md) · **Español** · [Índice](README.md)

El instalador registra `~/.claude/hooks/guard.js` en `settings.json`. Es la parte del equipo que no depende de que el modelo siga instrucciones.

En Linux y macOS se lanza con `hooks/run.sh`, que encuentra node aunque la app se haya abierto desde el escritorio y nvm, fnm, volta o Homebrew no estén en su `PATH`.

**Falla en abierto**: si algo interno falla (entrada rara, una librería que falta), no bloquea nada. **Bloquear** = código de salida 2 y un mensaje por stderr, que Claude recibe como motivo y puede usar para corregir.

## Modos

| Modo | Evento (matcher) | Qué hace |
|---|---|---|
| `loop` | PreToolUse `Bash\|Grep\|Glob\|Read` | Bloquea la misma llamada repetida `GUARD_MAX_REPEAT` veces sin cambios en archivos entre medio. A los agentes del equipo les bloquea descargas e instalaciones globales (`curl -o`, `wget`, `curl \| sh`, `winget`, `pip install`, `npm -g`, `go install`…) y los manda a `ensure-tools.js`; también les bloquea publicar, desplegar y cambiar la nube (`docker push`, `npm publish`, `kubectl apply`, `terraform apply`, `az`/`aws`/`gcloud` que crean o cambian algo…): eso es siempre tuyo. Aplica la [política de git](git-policy.md). Con el Tech Leader en el hilo principal, te pregunta antes de todo lo que no sea mirar o correr lo que el proyecto ya tiene ([consola](#consola-del-tech-leader)). |
| `reset` | PostToolUse `Edit\|Write\|MultiEdit` | Borra los contadores de repetición. |
| `spawn-pre` | PreToolUse `Agent\|Task` | Tope de subagentes en paralelo (`parallel_max`, o `GUARD_MAX_PARALLEL`). Gates de equipo y de flujo, abajo. |
| `spawn-start` | SubagentStart | Convierte la reserva en cupo activo, guarda modo, task y tope de tests del brief, y le informa al agente su modelo, effort y tus autorizaciones (`RUNTIME: …`). |
| `user-prompt` | UserPromptSubmit | Registra lo que autorizás en el chat, abajo. |
| `spawn-done` | SubagentStop | Libera el cupo; anota el transcript para [`usage-report`](tools/usage-report.md). Registra el `VERDICT` de `code-reviewer`; si falta la línea, la pide una vez. |
| `write-guard` | PreToolUse `Edit\|Write\|MultiEdit\|NotebookEdit` | Tech Leader: solo `.gdc/plan.json`. Subagentes: zonas de escritura y tope de tests, abajo. |
| `plan-hint` | SessionStart | Borra las autorizaciones de la sesión (salvo tras una compactación automática). Si hay un `.gdc/plan.json`, se lo avisa a Claude. |
| `ctx` | PostToolUse `Agent\|Task` | Mide el contexto del Tech Leader; pasado `GUARD_CTX_LIMIT` o `GUARD_PHASE_AGENTS` le pide cerrar la fase. |

## Gates de flujo (`spawn-pre`)

| Agente | Se bloquea cuando | El mensaje le pide |
|---|---|---|
| `unit-tester` | Falta `mode`; `mode: write+run` pero [`change-detect`](tools/change-detect.md) no encuentra funciones/métodos nuevos ni modificados en el `changed` del brief | Saltear `unit-tester` y seguir con [`verify.js`](tools/verify.md), que corre los tests existentes. No cuenta como reintento. |
| `qa` | `surface` no es `ui`, `api` ni `both`; falta `mode` | No invocar `qa` con `surface: none`. |
| `ui-designer` | `mode` no es `propose`, `review` ni `apply` | Agregar el modo. |
| `code-reviewer` | Falta `changed`; el task no tiene evidencia vigente de [`verify.js`](tools/verify.md) | Correr `verify.js` primero. No cuenta como reintento. |
| `dev-coder`, `devops` | El `CLAUDE.md` del proyecto no tiene `project_type`, `project_structure` o `project_context` | Preguntártelo. No cuenta como reintento. |

Para `unit-tester` además guarda el análisis en `.gdc/changes/<task>.json` (lo usa `test-budget.js`).

## Gate de equipo

Deja trabajar a varios agentes a la vez solo cuando es seguro: la tabla está en [Flujo de trabajo](workflow.md#trabajar-en-equipo). También bloquea a un `dev-coder` cuyo task tiene `deps` sin commitear o comparte archivos con uno en curso, y a `verify.js` mientras alguien escribe. El mensaje empieza con `BLOQUEADO (equipo)` y significa "todavía no": no es un error ni cuenta como reintento.

**Dueño de cada archivo** (`write-guard`): un archivo es del task abierto que lo lista, o del primero que lo escribe. Un agente de otro task recibe `lo está usando T-00N`. Cuando arrancan juntos varios agentes del mismo tipo, el hook los distingue leyendo el `task_id` en el transcript de cada uno; si no puede, no aplica la propiedad.

Un agente ocupa su cupo hasta que termina. Claude Code no siempre dispara SubagentStop (por ejemplo, al llegar al límite de turnos): en ese caso el hook lee el aviso de fin en el transcript de la sesión. Si el aviso llegó y el cupo sigue tomado, escribí `liberar T-001` (o `liberar qa`, si no tiene task). Asegurate de que ese agente ya no esté trabajando.

Dos tasks chocan si nombran el mismo archivo o si uno nombra una carpeta que contiene lo del otro.

## Turnos

El hook cuenta los turnos de cada subagente. Cuando quedan 4 le avisa, y el último queda solo para el reporte: si falta algo, lo dice en una línea `PARTIAL`. El tope es 15 para `dev-coder`, `debugger` y `code-reviewer`, 20 para `unit-tester` y `ui-designer`, 25 para `qa` y `devops`, y 10 para `documenter`. Con `level: hard` o `max` se duplica. El `maxTurns` de cada agente es más alto a propósito: es el respaldo, y corta sin reporte.

## Gate de potencia

Vale para todos los agentes: `level: hard|max` en el brief exige el `model`/`effort` que corresponde, y pasar `model_max`/`effort_max` exige tu autorización. Ver [Configuración](configuration.md#potencia-por-task).

## Autorizaciones temporales

Las escribís vos en el chat, al principio del mensaje. El modelo no puede escribirlas por vos.

| Escribís | Efecto |
|---|---|
| `autorizo unit-tester write+run T-003` | Puede editar tests aunque no haya cambiado ninguna función |
| `autorizo qa write+run`, `autorizo ui-designer apply` | La misma idea para sus modos |
| `autorizo debugger tests` | Suma una zona de escritura: `tests`, `docs`, `codigo` o `ui` |
| `autorizo dev-coder fable max T-003` | Levanta el techo de modelo y effort |
| `autorizo consola docker build` | El Tech Leader corre ese comando, con cualquier argumento, sin preguntar |
| `autorizo consola` | Lo mismo para cualquier comando |
| `revocar` | Las quita todas |
| `liberar T-001` | Suelta el cupo de un agente que ya terminó y quedó registrado como activo |

Con ID de task valen solo para ese task. Duran esta sesión: `/clear`, un chat nuevo o `--resume` empiezan sin ninguna. Cuando un agente necesita una devuelve `REQUEST: mode`, y el Tech Leader te da la frase exacta. `aprobar T-003` es para commits: ver [Política de git](git-policy.md#aprobar). `aprobar comandos` guarda los comandos del proyecto que propuso [`init.js`](tools/init.md).

## Consola del Tech Leader

Con `claude --agent tech-leader`:

| Comando | Qué pasa |
|---|---|
| Mirar: `ls`, `cat`, `grep`, `find`, `git log`, `docker ps`, `--version`… | Corre |
| Correr lo que el proyecto tiene: `npm run X`, `npm test`, `npm ci`, `node archivo.js`, los comandos del `CLAUDE.md`, las tools del equipo | Corre |
| Cualquier otra cosa: `npm install <paquete>`, `node -e`, `npx` de un paquete que no tenés, `docker run`, `rm`, escribir un archivo con `>`, `sudo`, un script de afuera del proyecto, un `npm run` que despliega o que no termina (`dev`, `start`) | Claude Code te pregunta, con el motivo |
| Git de escritura, push, publicar, desplegar, instalar global | Bloqueado, aun con permiso |

- "Corre" quiere decir que este hook no lo frena. Claude Code puede preguntarte igual, según tus [permisos](configuration.md#4-permisos).
- Para que no pregunte más: `autorizo consola <comando>` en esta sesión, o una [regla](tools/rules.md) para este proyecto: `node ~/.claude/tools/rules.js --allow-cmd tech-leader "dotnet *"` y después `aprobar reglas`. Escribir archivos y `sudo` se preguntan siempre, salvo con `autorizo consola` solo.
- En los modos `bypassPermissions` y `dontAsk` la pregunta puede no llegarte nunca, así que el hook bloquea y el Tech Leader te da la frase para escribir.
- En las [corridas desatendidas](tools/gdc-run.md) nadie puede contestar: bloquea y deja el comando en tus pendientes.
- Con `/pipeline`, tu sesión normal hace de Tech Leader: esta tabla es una instrucción, no un límite del hook, y valen los permisos de Claude Code.

## Reglas del proyecto

Antes de aplicar sus propios límites, `guard.js` mira el hook del proyecto (`.gdc/hook.js`), después sus reglas (`.gdc/config.json`) y después tus reglas globales (`~/.claude/gdc.json`). Decide el primero que opina, así que el proyecto tiene prioridad. El mensaje dice qué nivel bloqueó: `regla de este proyecto` o `regla global`. Detalle: [reglas](tools/rules.md).

Un agente no puede escribir esos archivos. `aprobar reglas` en el chat aprueba lo que afloja un límite.

## Zonas de escritura y tope de tests (`write-guard`)

| Agente | Puede escribir | Nunca |
|---|---|---|
| `dev-coder`, `debugger` | Todo menos tests y docs | Tests unitarios, e2e/API, docs |
| `unit-tester` | Tests unitarios (`unit_test_globs`); nada en modo `run` | Código de producción, tests e2e/API |
| `qa` | Tests e2e/API (`e2e_globs`) y `playwright.config.*`; nada en modo `run` | Código de producción, tests unitarios |
| `ui-designer` | Solo en `apply`: archivos de UI (`ui_globs`) y `design_tokens` | Lógica, tests, docs |
| `code-reviewer` | Nada | — |
| `documenter` | El hook no lo restringe (su prompt lo limita a docs y comentarios) | — |
| `devops` | Pipelines, contenedores y archivos de comandos locales (`ops_globs`) | Código del producto, tests, docs |

**Sin Go**: ningún agente del equipo puede crear archivos `.go` ni un `go.mod` en un proyecto que no los tiene.

**Tope de tests**: cada Edit/Write/MultiEdit se mide como "casos de test después menos antes" (`it(`, `test(`, `testWidgets(`, `[Fact]`, `[Theory]`, `[Test]`, `def test_`, `TEST(`, `TEST_F(`, `func Test`, `#[test]`, `@Test`, RSpec, PHPUnit, XCTest, ExUnit…). Cuando el total acumulado de ese agente pasaría su tope (`unit-tester`: el de `change-detect`, 3 por símbolo, máx. 10; `qa`: `e2e_budget_max`, 8), la escritura se bloquea.

## Límites

- Las zonas cubren Edit/Write/MultiEdit/NotebookEdit. Un archivo escrito desde Bash (`echo >`, `sed -i`) no queda cubierto.
- La detección de símbolos es por regex (ver [`change-detect`](tools/change-detect.md)): una sintaxis rara puede leerse mal.

## Variables

`GUARD_MAX_REPEAT`, `GUARD_MAX_PARALLEL`, `GUARD_TTL`, `GUARD_PENDING_TTL`, `GUARD_CTX_LIMIT`, `GUARD_PHASE_AGENTS`: ver [Configuración](configuration.md#2-variables-de-entorno).

## Código

`payload/hooks/guard.js` más la librería compartida de `payload/tools/lib/` (`project.js`, `changes.js`, `git-policy.js`, `plan.js`, `verify.js`, `commit.js`, `commit-msg.js`, `setup.js`, `detect.js`, `ops.js`, `rules.js`). Tests: `test/tools.test.js`.
