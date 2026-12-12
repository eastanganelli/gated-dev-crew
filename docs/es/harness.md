# Harness (`harness/`)

[English](../en/harness.md) · **Español** · [Índice](README.md)

Alternativa al Tech Leader y a `gdc-run.js` para corridas sin intervención: un orquestador en Node que decide el orden por su cuenta, corre build, tests, lint, SAST, SCA y secretos como procesos (sin tokens), controla con git qué tocó cada agente y le pide a cada rol una salida JSON validada. Funciona con tu suscripción (`claude -p`) o con API key (Agent SDK). Sin fases ni `/clear`: cada agente arranca con contexto limpio.

```bash
cd harness && npm install && npm link
gdc "agregar login con OAuth"
```

El harness tiene sus propios roles y prompts en `harness/` y todavía no incluye la división `unit-tester`/`qa`, `ui-designer` ni la política de commits que describe esta documentación. Detalles: [harness/README.md](../../harness/README.md).
