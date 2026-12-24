'use strict';

const BULK_MIN = 10;
const BULK_RATE = 0.1;

// items: [{ qty, price }], price en centavos. 10% de descuento por cantidad en cada línea.
function lineTotal(item) {
  const gross = item.qty * item.price;
  return item.qty >= BULK_MIN ? Math.round(gross * (1 - BULK_RATE)) : gross;
}

function total(items) {
  return items.reduce((sum, it) => sum + lineTotal(it), 0);
}

module.exports = { lineTotal, total, BULK_MIN };
