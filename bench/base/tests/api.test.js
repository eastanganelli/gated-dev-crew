'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { handle } = require('../src/api');

test('GET /orders: solo los del usuario', async () => {
  const r = await handle({ method: 'GET', path: '/orders', headers: { authorization: 'Bearer tok-ana' } });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.map((o) => o.id), [1, 3]);
});

test('GET /orders: sin token', async () => {
  assert.strictEqual((await handle({ method: 'GET', path: '/orders', headers: {} })).status, 401);
});
