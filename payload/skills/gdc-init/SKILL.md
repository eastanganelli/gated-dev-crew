---
name: gdc-init
description: Prepara un proyecto para el equipo, en cualquier lenguaje. Detecta cómo se compila y se prueba, comprueba los comandos, completa lo que falte preguntando y, si no hay pruebas e2e o de API, las arma. Solo se ejecuta manualmente con /gdc-init.
disable-model-invocation: true
argument-hint: "[e2e | algo que ya sepas: cómo se compila, qué puerto usa…]"
model: {{MODEL_SONNET}}
effort: medium
---

# Objetivo
Que el `CLAUDE.md` del proyecto diga qué es el proyecto y quede con los comandos correctos y probados. Son los que después deciden si un cambio está bien: uno equivocado frena todo o, peor, aprueba lo que no anda.

Pedido: $ARGUMENTS

# Pasos
1. `node {{CLAUDE_HOME}}/tools/init.js --check` con `timeout: 600000`. Muestra lo detectado, la propuesta, lo que `FALTA SABER` y qué comandos andan.
2. Qué es el proyecto. Preguntarlo siempre que falte, aunque parezca obvio, junto con lo demás del paso 3: tipo (`project_type`: webapp, webapi, webservice, cli, desktop, library, mobile, firmware, game u other; uno por carpeta si hay varios), estructura (`project_structure`: módulos principales y qué hace cada uno) y contexto (`project_context`: para qué es, quién lo usa, restricciones). Ofrecer lo que parece, nunca darlo por cierto. El tipo decide si un contenedor queda andando (webapp, webapi, webservice) o se cierra al compilar (el resto).
3. Completar lo que falta. Primero buscar en el repo, con Grep/Read y sin leer de más: README, CONTRIBUTING, Makefile, scripts, CI (`PISTAS`), Dockerfile. Lo que no esté ahí, preguntarlo todo junto, en un solo mensaje y en lenguaje simple. Nunca inventar un comando.
   `--set "clave=valor"`; para una carpeta, `--set "build_cmd[api]=…"` (corre dentro de `api/`).
   - Lenguaje no reconocido: alcanza con el comando que usaría una persona en la terminal. Tiene que terminar solo y salir con código distinto de 0 si falla.
   - `{files}` donde el comando acepte una lista de archivos: así se prueba solo lo afectado.
   - No hay compilación o no hay tests: `none`. Decirle al humano qué se pierde: sin tests, cada commit de código va a pedir su OK.
4. Un comando que da `FALLA`: leer el error. Falta instalar dependencias o un programa → darle al humano el comando exacto, no instalarlo. El comando está mal → corregirlo. Los tests están en rojo de antes → decirlo; no es motivo para sacar el comando.
5. e2e o API: si hay interfaz web o API sin pruebas, ofrecerlas. Con su sí: `init.js --e2e` (con `--start` y `--url` si no se detectó cómo se levanta). Crea la carpeta `e2e/` con Playwright, que prueba la app por HTTP en cualquier lenguaje. App móvil o de escritorio: no aplica; decir qué se usa en su plataforma.
6. Mostrar la propuesta tal como la imprime el script, con una línea por cada decisión que no sea obvia, y pedir: escribí `aprobar comandos` para guardarla. La guarda el hook; no editar vos el `CLAUDE.md` para esto.
   `setup_cmd`, `debug_cmd` y `release_cmd` también se proponen: preparar, depurar y compilar para entregar. No frenan nada si faltan.
7. Guardada: correr otra vez `init.js --check`, que ahora prueba también lo que se eligió a mano. Pasar al humano los pasos que queden (instalar e2e, git hooks: `node {{CLAUDE_HOME}}/tools/git-hooks.js install`). Sin CI en el repo: mencionar `/gdc-devops`.

# Reglas
- Nunca debilitar un comando para que dé verde: nada de `|| true`, `exit 0`, `echo`, ni de quitar tests.
- Respuestas cortas. Sin recap de pasos.
