'use strict';
const { total } = require('./cart');
const { format } = require('./money');

const USAGE = 'uso: node src/cli.js total <cantidad>x<precio>…';

// Devuelve { code, out } para poder probarlo sin lanzar un proceso.
function run(argv) {
  const [cmd, ...rest] = argv;
  if (cmd !== 'total' || !rest.length) return { code: 2, out: USAGE };
  const items = rest.map((a) => /^(\d+)x(\d+)$/.exec(a)).map((m) => m && { qty: +m[1], price: +m[2] });
  if (items.includes(null)) return { code: 2, out: USAGE };
  return { code: 0, out: format(total(items)) };
}

if (require.main === module) {
  const r = run(process.argv.slice(2));
  console.log(r.out);
  process.exitCode = r.code;
}

module.exports = { run };
