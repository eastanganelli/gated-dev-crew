'use strict';
const { userFrom } = require('./auth');
const orders = require('./orders');

const json = (status, body) => ({ status, body });

async function handle(req) {
  if (req.method === 'GET' && req.path === '/health') return json(200, { ok: true });
  if (req.method === 'GET' && req.path === '/orders') {
    const user = userFrom(req.headers);
    if (!user) return json(401, { error: 'unauthorized' });
    return json(200, orders.byUser(user));
  }
  return json(404, { error: 'not found' });
}

module.exports = { handle };
