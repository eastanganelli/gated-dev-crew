# Almacén

Tienda mínima de ejemplo.

## Uso

```bash
node src/cli.js total 2x1500 10x300
```

Imprime el total del carrito. Cada artículo se escribe `cantidadxprecio`, con el precio en centavos.

## API

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/health` | `200 {"ok":true}` |
| GET | `/orders` | Pedidos del usuario del token |
