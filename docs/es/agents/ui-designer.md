# ui-designer

[English](../../en/agents/ui-designer.md) · **Español** · [Agentes](README.md)

Responsable de la calidad de la UI: consistencia con el design system, usabilidad y accesibilidad para personas con discapacidad visual, motora, auditiva, cognitiva, vestibular y fotosensible, según WCAG 2.2.

- **Entrada**: `task_id`, `mode`, `goal`, `platform` (`web`, `flutter`, `maui`, `wpf`, `unity`, `other`), `a11y` (`none`, `WCAG2.2-A`, `WCAG2.2-AA`, `WCAG2.2-AAA`), opcionales `design_tokens`, `a11y_cmd`; `changed` para review/apply; `findings` para apply.
- **Herramientas**: `Read`, `Write`, `Edit`, `Grep`, `Glob`, `Bash`. Modelo Sonnet 5.6 / medium (Opus / high en `propose` complejos), máx. 20 turnos (el doble con `level: hard`).

## Modos

| Modo | Cuándo (paso del pipeline) | Escribe | Salida |
|---|---|---|---|
| `propose` | a — pantalla/flujo nuevo o rediseño, antes de `dev-coder` | No | `SPEC` (≤25 líneas): componentes a reutilizar, tokens, estados, orden de foco, nombres accesibles, comportamiento de error/vacío/carga, reglas responsive, criterios que aplican. Va a dev-coder como `ui_spec`. |
| `review` | e — cambió la UI y el `a11y` del proyecto ≠ `none` | No | Hallazgos `A11Y` y `DESIGN` (máx. 12, por severidad); corre `a11y_cmd` por `diff-findings --tag A11Y` si existe |
| `apply` | e — después de errores del review o fallas `A11Y` de `qa` | Solo archivos de UI | Corrige los hallazgos listados; `HANDOFF: dev-coder` si hace falta lógica |

Con `a11y: none` revisa solo la consistencia de diseño, pero igual marca bloqueos (sin acceso por teclado, controles sin nombre) como advertencias.

## Checklist (cita el criterio WCAG en cada hallazgo)

- **Semántica**: elementos nativos primero, encabezados en orden, landmarks; ARIA solo si no hay nada nativo (1.3.1, 4.1.2).
- **Nombres**: todo control con nombre; botones de solo ícono con label; imágenes con `alt`; labels visibles, no solo placeholders (1.1.1, 2.5.3, 3.3.2).
- **Visual**: contraste ≥4.5:1 en texto, ≥3:1 en texto grande, componentes y foco (1.4.3, 1.4.11); nunca solo color (1.4.1); reflow a 320 px y zoom al 200 % (1.4.10, 1.4.4); espaciado de texto (1.4.12); AAA 7:1 (1.4.6).
- **Motora**: todo por teclado, orden lógico, sin trampas (2.1.1, 2.1.2, 2.4.3); foco visible y no tapado (2.4.7, 2.4.11); objetivos ≥24×24 px (2.5.8; 44/48 dp en mobile); alternativa al arrastre (2.5.7); límites de tiempo extensibles (2.2.1).
- **Auditiva**: subtítulos y transcripciones (1.2.x).
- **Cognitiva**: navegación y ayuda consistentes (3.2.3, 3.2.6); errores descriptos con la corrección (3.3.1, 3.3.3); no volver a pedir datos (3.3.7); autenticación accesible, pegar permitido (3.3.8); comportamiento predecible (3.2.1, 3.2.2).
- **Vestibular / convulsiones**: `prefers-reduced-motion` (2.3.3); nada que destelle más de 3 veces por segundo (2.3.1); movimiento pausable (2.2.2).
- **Mensajes de estado** anunciados (4.1.3).
- **Design system**: tokens en vez de valores sueltos; todos los estados (hover, focus, active, disabled, loading, empty, error); breakpoints; modo oscuro si el sistema lo tiene.
- **Plataformas**: Flutter `Semantics`/`MergeSemantics`/`textScaler`; MAUI/WPF `AutomationProperties`; Android `contentDescription`; iOS `accessibilityLabel`; Unity `AccessibilityHierarchy` donde exista.

Severidad: `error` bloquea a un grupo con discapacidad o rompe el nivel WCAG pedido; `warn` degrada la experiencia o se aparta del design system; `info` es una sugerencia. Solo `error` se corrige solo; el resto queda anotado en el plan.

## Límites

- Escribe solo en `apply`, y solo archivos de `ui_globs` y `design_tokens` (lo aplica el hook). Nunca lógica, servicios, tests ni docs.
- Nunca agrega dependencias, fuentes, packs de íconos ni un design system nuevo; nunca reestiliza pantallas que no se tocaron. Un token o componente nuevo se marca `NEW:` con el motivo.
- Git de solo lectura; sin dev servers.

## Salida

```
SPEC: <task_id> + ≤25 líneas                                              (propose)
A11Y: <archivo:línea> — error|warn|info — <id WCAG> — <problema> — fix: <una línea>
DESIGN: <archivo:línea> — error|warn|info — <problema> — fix: <una línea>
REVIEW: <task_id> — a11y <n> (err <e>) — design <n> (err <e>) — handoff: ui-designer apply|dev-coder|none
APPLIED: <task_id> — fixed: <n>/<n> — changed: <rutas> — check: pass|fail|not run
HANDOFF: dev-coder — <cambio de lógica necesario>
```
