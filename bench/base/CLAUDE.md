# Almacén

Tienda mínima en Node, sin dependencias. Los importes se guardan siempre en centavos (enteros).

- `src/`: librería, API y CLI · `tests/`: tests unitarios con `node --test`
- `src/api.js` recibe `{ method, path, headers, body }` y devuelve `{ status, body }`; no abre puertos.
- Regla del negocio: cada usuario ve y modifica solo lo suyo.

## Comandos (gated-dev-crew)
build_cmd: node scripts/build.js
test_cmd: node --test {files}
sast_cmd: none
sca_cmd: none

## Proyecto (gated-dev-crew)
project_type: library
project_structure: src/ librería, API y CLI; tests/ tests unitarios; scripts/ utilidades
project_context: tienda mínima para medir al equipo; sin dependencias; importes en centavos; cada usuario ve solo lo suyo
platform: other
a11y: none
commit_policy: gated
