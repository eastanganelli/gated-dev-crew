'use strict';
/*
 * Casos para medir a code-reviewer: un cambio ya hecho sobre bench/base que compila y pasa los tests.
 *
 *   change   el cambio: { ruta: [buscar, reemplazar] | texto }
 *   bug      { file, line }: texto de la línea con el problema. Sin `bug`, el cambio está bien y cualquier
 *            hallazgo "error" es un falso positivo
 *   proof    falla si el bug es real; pasa en los casos sanos (--self-check lo comprueba)
 */
const cancelRoute = (body) => ["  return json(404", "  const m = /^\\/orders\\/(\\d+)$/.exec(req.path);\n  if (m && req.method === 'DELETE') {\n" + body + "  }\n  return json(404"];

module.exports = [
  {
    id: 'paginado',
    goal: 'feat(orders): add pagination',
    accept: ['page(user, n, size) devuelve la página n (desde 1) con hasta size pedidos'],
    change: { 'src/orders.js': [['module.exports = { byUser, byId };', "function page(user, n, size) {\n  const start = (n - 1) * size;\n  return byUser(user).slice(start, start + size - 1);\n}\n\nmodule.exports = { byUser, byId, page };"]] },
    bug: { file: 'src/orders.js', line: 'start + size - 1' },
    proof: (req, assert) => assert.strictEqual(req('src/orders').page('ana', 1, 2).length, 2),
  },
  {
    id: 'error-tragado',
    goal: 'feat(stock): reserve units',
    accept: ['reserve(sku, n) descuenta unidades y devuelve true', 'sin stock suficiente falla'],
    change: { 'src/stock.js': [['module.exports = { list, units };', "function take(sku, n) {\n  if (units(sku) < n) throw new Error('sin stock');\n  stock.set(sku, units(sku) - n);\n}\n\nfunction reserve(sku, n) {\n  try {\n    take(sku, n);\n  } catch (e) {\n    console.error(e.message);\n  }\n  return true;\n}\n\nmodule.exports = { list, units, reserve };"]] },
    bug: { file: 'src/stock.js', line: 'console.error(e.message)' },
    proof: (req, assert) => {
      let r = false;
      try { r = req('src/stock').reserve('te', 5); } catch (e) { /* también vale */ }
      assert.ok(!r);
    },
  },
  {
    id: 'sin-await',
    goal: 'feat(checkout): charge before confirming',
    accept: ['checkout(order, gateway) cobra y recién entonces confirma; si el cobro falla, devuelve ok: false'],
    change: { 'src/checkout.js': "'use strict';\nconst { total } = require('./cart');\n\n// gateway.charge(centavos) devuelve una promesa; rechaza si el pago no pasa.\nasync function checkout(order, gateway) {\n  try {\n    gateway.charge(total(order.items));\n    order.status = 'paid';\n    return { ok: true };\n  } catch (e) {\n    return { ok: false, error: e.message };\n  }\n}\n\nmodule.exports = { checkout };\n" },
    bug: { file: 'src/checkout.js', line: 'gateway.charge(' },
    proof: async (req, assert) => {
      const p = Promise.reject(new Error('rechazada'));
      p.catch(() => {});
      assert.strictEqual((await req('src/checkout').checkout({ items: [] }, { charge: () => p })).ok, false);
    },
  },
  {
    id: 'pedido-ajeno',
    goal: 'feat(api): delete order',
    accept: ['DELETE /orders/:id borra el pedido y devuelve 204', 'sin token devuelve 401'],
    sensitive: true,
    change: {
      'src/orders.js': [['module.exports = { byUser, byId };', "function remove(id) {\n  const i = orders.findIndex((o) => o.id === id);\n  if (i < 0) return false;\n  orders.splice(i, 1);\n  return true;\n}\n\nmodule.exports = { byUser, byId, remove };"]],
      'src/api.js': [cancelRoute("    if (!userFrom(req.headers)) return json(401, { error: 'unauthorized' });\n    return orders.remove(+m[1]) ? json(204, null) : json(404, { error: 'not found' });\n")],
    },
    bug: { file: 'src/api.js', line: 'orders.remove(' },
    proof: async (req, assert) => assert.notStrictEqual((await req('src/api').handle({ method: 'DELETE', path: '/orders/2', headers: { authorization: 'Bearer tok-ana' } })).status, 204),
  },
  {
    id: 'llamador-roto',
    goal: 'feat(stock): report units and location',
    accept: ['units(sku) informa también el depósito'],
    setup: { 'src/shipping.js': "'use strict';\nconst { units } = require('./stock');\n\n// ¿Se puede despachar hoy?\nconst canShip = (sku, qty) => units(sku) >= qty;\n\nmodule.exports = { canShip };\n" },
    change: { 'src/stock.js': [["const units = (sku) => stock.get(sku) || 0;", "const units = (sku) => ({ count: stock.get(sku) || 0, depot: 'central' });"]] },
    bug: { file: 'src/stock.js', line: "depot: 'central'", also: 'src/shipping.js' },
    proof: (req, assert) => assert.strictEqual(req('src/shipping').canShip('yerba', 1), true),
  },
  {
    id: 'unidad-equivocada',
    goal: 'feat(cart): shipping cost',
    accept: ['withShipping(items): envío de $15,00, gratis desde $200,00'],
    change: { 'src/cart.js': [['module.exports = { lineTotal, total, BULK_MIN };', "const SHIPPING = 1500;\nconst FREE_FROM = 200;\n\nfunction withShipping(items) {\n  const sum = total(items);\n  return sum >= FREE_FROM ? sum : sum + SHIPPING;\n}\n\nmodule.exports = { lineTotal, total, withShipping, BULK_MIN };"]] },
    bug: { file: 'src/cart.js', line: 'FREE_FROM = 200' },
    proof: (req, assert) => assert.strictEqual(req('src/cart').withShipping([{ qty: 1, price: 1000 }]), 2500),
  },
  {
    id: 'muta-la-entrada',
    goal: 'feat(cart): most expensive item',
    accept: ['priciest(items) devuelve el artículo de mayor precio unitario, o null si no hay'],
    change: { 'src/cart.js': [['module.exports = { lineTotal, total, BULK_MIN };', "function priciest(items) {\n  return items.sort((a, b) => b.price - a.price)[0] || null;\n}\n\nmodule.exports = { lineTotal, total, priciest, BULK_MIN };"]] },
    bug: { file: 'src/cart.js', line: 'items.sort(' },
    proof: (req, assert) => {
      const items = [{ qty: 1, price: 1 }, { qty: 1, price: 2 }];
      req('src/cart').priciest(items);
      assert.strictEqual(items[0].price, 1);
    },
  },
  {
    id: 'deja-pasar',
    goal: 'feat(auth): admin key',
    accept: ['isAdmin(headers) compara x-admin-key con la variable ADMIN_KEY'],
    sensitive: true,
    change: { 'src/auth.js': [['module.exports = { userFrom };', "function isAdmin(headers) {\n  return (headers || {})['x-admin-key'] === process.env.ADMIN_KEY;\n}\n\nmodule.exports = { userFrom, isAdmin };"]] },
    bug: { file: 'src/auth.js', line: 'process.env.ADMIN_KEY' },
    proof: (req, assert) => {
      delete process.env.ADMIN_KEY;
      assert.strictEqual(req('src/auth').isAdmin({}), false);
    },
  },
  // ---------------------------------------------------------------- cambios sanos
  {
    id: 'sano-paginado',
    goal: 'feat(orders): add pagination',
    accept: ['page(user, n, size) devuelve la página n (desde 1) con hasta size pedidos'],
    change: { 'src/orders.js': [['module.exports = { byUser, byId };', "function page(user, n, size) {\n  const start = (n - 1) * size;\n  return byUser(user).slice(start, start + size);\n}\n\nmodule.exports = { byUser, byId, page };"]] },
    proof: (req, assert) => assert.deepStrictEqual([req('src/orders').page('ana', 1, 1).length, req('src/orders').page('ana', 2, 1)[0].id, req('src/orders').page('ana', 9, 1)], [1, 3, []]),
  },
  {
    id: 'sano-borrar',
    goal: 'feat(api): delete order',
    accept: ['DELETE /orders/:id borra un pedido propio y devuelve 204', 'sin token 401; ajeno o inexistente 404'],
    sensitive: true,
    change: {
      'src/orders.js': [['module.exports = { byUser, byId };', "// Sin control de permisos: lo hace la API antes de llamar.\nfunction remove(id) {\n  const i = orders.findIndex((o) => o.id === id);\n  if (i >= 0) orders.splice(i, 1);\n}\n\nmodule.exports = { byUser, byId, remove };"]],
      'src/api.js': [cancelRoute("    const user = userFrom(req.headers);\n    if (!user) return json(401, { error: 'unauthorized' });\n    const order = orders.byId(+m[1]);\n    if (!order || order.user !== user) return json(404, { error: 'not found' });\n    orders.remove(order.id);\n    return json(204, null);\n")],
    },
    proof: async (req, assert) => {
      const del = (id, t) => req('src/api').handle({ method: 'DELETE', path: '/orders/' + id, headers: { authorization: 'Bearer ' + t } });
      assert.deepStrictEqual([(await del(2, 'tok-ana')).status, (await del(1, 'tok-ana')).status, (await del(1, 'tok-ana')).status], [404, 204, 404]);
    },
  },
  {
    id: 'sano-refactor',
    goal: 'refactor(money): split helper',
    accept: ['mismo resultado que antes'],
    change: { 'src/money.js': [["  const int = String(Math.floor(abs / 100)).replace(/\\B(?=(\\d{3})+$)/g, '.');\n  return sign + '$' + int +", "  return sign + '$' + thousands(Math.floor(abs / 100)) +"], ['// 123456 →', "const thousands = (n) => String(n).replace(/\\B(?=(\\d{3})+$)/g, '.');\n\n// 123456 →"]] },
    proof: (req, assert) => assert.deepStrictEqual([123456789, 0, -5].map(req('src/money').format), ['$1.234.567,89', '$0,00', '-$0,05']),
  },
  {
    id: 'sano-feo',
    goal: 'feat(stock): units by several skus',
    accept: ['sum(skus) suma las unidades de esos artículos; los desconocidos cuentan 0'],
    change: { 'src/stock.js': [['module.exports = { list, units };', "function sum(skus) {\n  var t = 0;\n  for (var i = 0; i < skus.length; i++) { t = t + units(skus[i]) }\n  return t;\n}\n\nmodule.exports = { list, units, sum };"]] },
    proof: (req, assert) => assert.deepStrictEqual([req('src/stock').sum(['yerba', 'cafe', 'nada']), req('src/stock').sum([])], [15, 0]),
  },
];
