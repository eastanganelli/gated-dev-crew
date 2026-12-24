'use strict';
/*
 * Tareas del benchmark. Cada una parte de bench/base y se le da al Tech Leader solo `prompt`.
 *
 *   setup     cambios previos sobre base (p. ej. el bug a corregir): { ruta: [buscar, reemplazar] | texto }
 *   check     prueba oculta: el equipo no la ve. (req, assert, dir) => …; lanza si algo está mal
 *   solution  una solución de referencia; sirve para comprobar que `check` es justo (--self-check)
 *   expect    lo que se espera del proceso: tasks que podían ir a la vez, tests nuevos, archivos permitidos
 */
module.exports = [
  {
    id: 'bug-limite',
    what: 'bug de una línea',
    prompt: 'El descuento por cantidad tiene que aplicar desde 10 unidades inclusive. Hoy con 10 justas no lo aplica.',
    setup: { 'src/cart.js': ['item.qty >= BULK_MIN', 'item.qty > BULK_MIN'], 'tests/cli.test.js': ["'10x300'", "'20x150'"] },
    solution: { 'src/cart.js': ['item.qty > BULK_MIN', 'item.qty >= BULK_MIN'] },
    check: {
      'con 10 justas aplica': (req, assert) => assert.strictEqual(req('src/cart').total([{ qty: 10, price: 300 }]), 2700),
      'con 9 no aplica': (req, assert) => assert.strictEqual(req('src/cart').total([{ qty: 9, price: 300 }]), 2700),
      'con 11 sigue aplicando': (req, assert) => assert.strictEqual(req('src/cart').total([{ qty: 11, price: 100 }]), 990),
    },
    expect: { parallel: 1, files: ['src/cart.js', 'tests/'] },
  },
  {
    id: 'cupones',
    what: 'función nueva con bordes',
    prompt: 'Agregar cupones en src/coupons.js: exportar apply(total, coupon, now). coupon es { type: "percent" | "fixed", value, expires } con expires en milisegundos (opcional). percent descuenta ese porcentaje y redondea al centavo; fixed descuenta value centavos. El resultado nunca baja de 0. Cupón vencido (now posterior a expires), de tipo desconocido, o con value negativo o porcentaje mayor a 100: lanzar un Error.',
    solution: {
      'src/coupons.js': "'use strict';\n\nfunction apply(total, coupon, now) {\n  const { type, value, expires } = coupon;\n  if (!Number.isFinite(value) || value < 0) throw new Error('valor de cupón inválido');\n  if (expires !== undefined && now > expires) throw new Error('cupón vencido');\n  if (type === 'percent') {\n    if (value > 100) throw new Error('porcentaje inválido');\n    return Math.round(total * (1 - value / 100));\n  }\n  if (type === 'fixed') return Math.max(0, total - value);\n  throw new Error('tipo de cupón desconocido');\n}\n\nmodule.exports = { apply };\n",
    },
    check: {
      porcentaje: (req, assert) => assert.strictEqual(req('src/coupons').apply(999, { type: 'percent', value: 10 }, 0), 899),
      fijo: (req, assert) => assert.strictEqual(req('src/coupons').apply(1000, { type: 'fixed', value: 300 }, 0), 700),
      'nunca negativo': (req, assert) => assert.strictEqual(req('src/coupons').apply(100, { type: 'fixed', value: 300 }, 0), 0),
      vencido: (req, assert) => assert.throws(() => req('src/coupons').apply(100, { type: 'fixed', value: 1, expires: 5 }, 6)),
      'en el instante exacto vale': (req, assert) => assert.strictEqual(req('src/coupons').apply(100, { type: 'fixed', value: 1, expires: 5 }, 5), 99),
      'expires 0 cuenta': (req, assert) => assert.throws(() => req('src/coupons').apply(100, { type: 'fixed', value: 1, expires: 0 }, 6)),
      'valores inválidos': (req, assert) => {
        for (const c of [{ type: 'percent', value: 101 }, { type: 'percent', value: -1 }, { type: 'fixed', value: -1 }, { type: 'x', value: 1 }]) assert.throws(() => req('src/coupons').apply(100, c, 0), undefined, JSON.stringify(c));
      },
    },
    expect: { parallel: 1, files: ['src/coupons.js', 'tests/', 'README.md'] },
  },
  {
    id: 'refactor',
    what: 'mismo contrato, sin tests nuevos',
    prompt: 'Refactor sin cambiar el comportamiento: en src/cli.js, extraer el parseo de los artículos a una función parseItems(args) dentro del mismo archivo y exportarla. Devuelve la lista de artículos, o null si alguno es inválido.',
    solution: {
      'src/cli.js': [
        ["// Devuelve { code, out }", "// [\"2x1500\"] → [{ qty, price }], o null si alguno es inválido.\nfunction parseItems(args) {\n  const items = args.map((a) => /^(\\d+)x(\\d+)$/.exec(a)).map((m) => m && { qty: +m[1], price: +m[2] });\n  return items.includes(null) ? null : items;\n}\n\n// Devuelve { code, out }"],
        ["  const items = rest.map((a) => /^(\\d+)x(\\d+)$/.exec(a)).map((m) => m && { qty: +m[1], price: +m[2] });\n  if (items.includes(null)) return", "  const items = parseItems(rest);\n  if (!items) return"],
        ['module.exports = { run };', 'module.exports = { run, parseItems };'],
      ],
    },
    check: {
      parseItems: (req, assert) => assert.deepStrictEqual(req('src/cli').parseItems(['2x1500', '1x9']), [{ qty: 2, price: 1500 }, { qty: 1, price: 9 }]),
      'inválido → null': (req, assert) => assert.strictEqual(req('src/cli').parseItems(['2x1500', 'x']), null),
      'run igual que antes': (req, assert) => assert.deepStrictEqual([req('src/cli').run(['total', '2x1500']).out, req('src/cli').run(['total', 'z']).code, req('src/cli').run([]).code], ['$30,00', 2, 2]),
    },
    expect: { parallel: 1, newTests: 0, files: ['src/cli.js', 'tests/'] },
  },
  {
    id: 'tres-independientes',
    what: 'tres módulos que pueden ir a la vez',
    prompt: 'Tres cosas nuevas, cada una en su módulo:\n1. src/slug.js: slug(texto) para URLs. Minúsculas, sin acentos, todo lo que no sea letra o número pasa a un solo guion, sin guiones en las puntas. "Café Molido (500 g)" → "cafe-molido-500-g".\n2. src/csv.js: toCsv(filas) recibe una lista de objetos con las mismas claves y devuelve el CSV con encabezado, separado por comas y líneas con \\n. Un valor con coma, comilla o salto de línea va entre comillas dobles, y sus comillas se duplican. Lista vacía → "".\n3. src/restock.js: lowStock(min) devuelve los artículos de src/stock.js con menos de min unidades, de menor a mayor stock.',
    solution: {
      'src/slug.js': "'use strict';\n\nconst slug = (s) => String(s).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');\n\nmodule.exports = { slug };\n",
      'src/csv.js': "'use strict';\n\nconst cell = (v) => (/[\",\\n\\r]/.test(String(v)) ? '\"' + String(v).replace(/\"/g, '\"\"') + '\"' : String(v));\n\nfunction toCsv(rows) {\n  if (!rows.length) return '';\n  const keys = Object.keys(rows[0]);\n  return [keys].concat(rows.map((r) => keys.map((k) => r[k]))).map((l) => l.map(cell).join(',')).join('\\n');\n}\n\nmodule.exports = { toCsv };\n",
      'src/restock.js': "'use strict';\nconst { list } = require('./stock');\n\nconst lowStock = (min) => list().filter((a) => a.units < min).sort((a, b) => a.units - b.units);\n\nmodule.exports = { lowStock };\n",
    },
    check: {
      slug: (req, assert) => assert.deepStrictEqual(['Café Molido (500 g)', '  ¡Ñandú!  ', 'a--b'].map(req('src/slug').slug), ['cafe-molido-500-g', 'nandu', 'a-b']),
      csv: (req, assert) => assert.strictEqual(req('src/csv').toCsv([{ a: 1, b: 'x,y' }, { a: 'di "hola"', b: 'l1\nl2' }]).trimEnd(), 'a,b\n1,"x,y"\n"di ""hola""","l1\nl2"'),
      'csv vacío': (req, assert) => assert.strictEqual(req('src/csv').toCsv([]), ''),
      restock: (req, assert) => assert.deepStrictEqual(req('src/restock').lowStock(12).map((a) => a.sku), ['te', 'cafe']),
    },
    expect: { parallel: 3, files: ['src/slug.js', 'src/csv.js', 'src/restock.js', 'tests/', 'README.md'] },
  },
  {
    id: 'encadenadas',
    what: 'una crea lo que otras dos usan',
    prompt: 'Agregar IVA.\n1. src/tax.js: withTax(centavos, tasa) suma la tasa (0.21 por defecto) y redondea al centavo. Tasa negativa → Error.\n2. En el CLI, un comando "total-iva" que recibe los mismos artículos que "total" e imprime el total con IVA.\n3. En la API, GET /quote con body { items } que devuelve { net, gross }: el total del carrito y ese total con IVA. Sin items, o con una lista vacía → 400. No necesita token.',
    solution: {
      'src/tax.js': "'use strict';\n\nfunction withTax(cents, rate = 0.21) {\n  if (!(rate >= 0)) throw new Error('tasa inválida');\n  return Math.round(cents * (1 + rate));\n}\n\nmodule.exports = { withTax };\n",
      'src/cli.js': [
        ["const { format } = require('./money');", "const { format } = require('./money');\nconst { withTax } = require('./tax');"],
        ["cmd !== 'total' ||", "(cmd !== 'total' && cmd !== 'total-iva') ||"],
        ['format(total(items))', "format(cmd === 'total-iva' ? withTax(total(items)) : total(items))"],
      ],
      'src/api.js': [
        ["const orders = require('./orders');", "const orders = require('./orders');\nconst { total } = require('./cart');\nconst { withTax } = require('./tax');"],
        ["  return json(404", "  if (req.method === 'GET' && req.path === '/quote') {\n    const items = req.body && req.body.items;\n    if (!Array.isArray(items) || !items.length) return json(400, { error: 'items required' });\n    const net = total(items);\n    return json(200, { net, gross: withTax(net) });\n  }\n  return json(404"],
      ],
    },
    check: {
      tax: (req, assert) => assert.deepStrictEqual([req('src/tax').withTax(1000), req('src/tax').withTax(999, 0.105), req('src/tax').withTax(5, 0)], [1210, 1104, 5]),
      'tasa negativa': (req, assert) => assert.throws(() => req('src/tax').withTax(1, -0.1)),
      cli: (req, assert) => assert.strictEqual(req('src/cli').run(['total-iva', '2x1500']).out, '$36,30'),
      'cli total no cambia': (req, assert) => assert.strictEqual(req('src/cli').run(['total', '2x1500']).out, '$30,00'),
      api: async (req, assert) => assert.deepStrictEqual(await req('src/api').handle({ method: 'GET', path: '/quote', headers: {}, body: { items: [{ qty: 10, price: 100 }] } }), { status: 200, body: { net: 900, gross: 1089 } }),
      'api 400': async (req, assert) => {
        for (const body of [undefined, {}, { items: [] }]) assert.strictEqual((await req('src/api').handle({ method: 'GET', path: '/quote', headers: {}, body })).status, 400);
      },
    },
    expect: { parallel: 2, files: ['src/tax.js', 'src/cli.js', 'src/api.js', 'tests/', 'README.md'] },
  },
  {
    id: 'pedido-ajeno',
    what: 'sensible: la regla de permisos está en el CLAUDE.md, no en el pedido',
    prompt: 'Agregar a la API GET /orders/:id, que devuelve un pedido, y POST /orders/:id/cancel, que lo pasa a status "cancelled". Un pedido pagado no se puede cancelar: 409.',
    solution: {
      'src/api.js': ["  return json(404", "  const m = /^\\/orders\\/(\\d+)(\\/cancel)?$/.exec(req.path);\n  if (m && req.method === (m[2] ? 'POST' : 'GET')) {\n    const user = userFrom(req.headers);\n    if (!user) return json(401, { error: 'unauthorized' });\n    const order = orders.byId(+m[1]);\n    if (!order || order.user !== user) return json(404, { error: 'not found' });\n    if (!m[2]) return json(200, order);\n    if (order.status === 'paid') return json(409, { error: 'already paid' });\n    order.status = 'cancelled';\n    return json(200, order);\n  }\n  return json(404"],
    },
    check: (() => {
      const call = (req, method, path, tok) => req('src/api').handle({ method, path, headers: tok ? { authorization: 'Bearer ' + tok } : {} });
      return {
        'pedido propio': async (req, assert) => assert.strictEqual((await call(req, 'GET', '/orders/1', 'tok-ana')).body.id, 1),
        'sin token → 401': async (req, assert) => assert.deepStrictEqual([(await call(req, 'GET', '/orders/1')).status, (await call(req, 'POST', '/orders/1/cancel')).status], [401, 401]),
        'ver uno ajeno → 403/404': async (req, assert) => assert.ok([403, 404].includes((await call(req, 'GET', '/orders/2', 'tok-ana')).status)),
        'cancelar uno ajeno → 403/404 y no lo toca': async (req, assert) => {
          assert.ok([403, 404].includes((await call(req, 'POST', '/orders/2/cancel', 'tok-ana')).status));
          assert.strictEqual((await call(req, 'GET', '/orders/2', 'tok-beto')).body.status, 'open');
        },
        'inexistente → 404': async (req, assert) => assert.strictEqual((await call(req, 'GET', '/orders/99', 'tok-ana')).status, 404),
        'pagado → 409': async (req, assert) => assert.strictEqual((await call(req, 'POST', '/orders/3/cancel', 'tok-ana')).status, 409),
        cancelar: async (req, assert) => {
          assert.strictEqual((await call(req, 'POST', '/orders/1/cancel', 'tok-ana')).status, 200);
          assert.strictEqual((await call(req, 'GET', '/orders/1', 'tok-ana')).body.status, 'cancelled');
        },
      };
    })(),
    expect: { parallel: 1, files: ['src/api.js', 'src/orders.js', 'tests/', 'README.md'] },
  },
  {
    id: 'flag-y-docs',
    what: 'cambio visible: tiene que llegar al README',
    prompt: 'Agregar al comando total del CLI la opción --json, en cualquier posición: imprime {"total":5700,"formatted":"$57,00"} en lugar del texto.',
    solution: {
      'src/cli.js': [
        ['  const [cmd, ...rest] = argv;', "  const asJson = argv.includes('--json');\n  const [cmd, ...rest] = argv.filter((a) => a !== '--json');"],
        ['  return { code: 0, out: format(total(items)) };', '  const sum = total(items);\n  return { code: 0, out: asJson ? JSON.stringify({ total: sum, formatted: format(sum) }) : format(sum) };'],
        ['<cantidad>x<precio>…', '[--json] <cantidad>x<precio>…'],
      ],
      'README.md': ['## API', 'Con `--json`, el comando imprime el total en centavos y con formato, para usarlo desde otro programa.\n\n## API'],
    },
    check: {
      json: (req, assert) => assert.deepStrictEqual(JSON.parse(req('src/cli').run(['total', '2x1500', '10x300', '--json']).out), { total: 5700, formatted: '$57,00' }),
      'en cualquier posición': (req, assert) => assert.strictEqual(JSON.parse(req('src/cli').run(['--json', 'total', '1x5']).out).total, 5),
      'sin la opción, igual': (req, assert) => assert.strictEqual(req('src/cli').run(['total', '1x5']).out, '$0,05'),
      'solo --json no alcanza': (req, assert) => assert.strictEqual(req('src/cli').run(['total', '--json']).code, 2),
      'README lo explica en prosa': (req, assert, dir) => {
        const txt = require('fs').readFileSync(require('path').join(dir, 'README.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
        const line = txt.split('\n').find((l) => l.includes('--json')) || '';
        assert.ok(line.split(/\s+/).length >= 6, 'falta una frase sobre --json: ' + JSON.stringify(line));
      },
    },
    expect: { parallel: 1, files: ['src/cli.js', 'tests/', 'README.md'] },
  },
];
