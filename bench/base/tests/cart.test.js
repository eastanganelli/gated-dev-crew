'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { total } = require('../src/cart');

test('total: suma líneas', () => {
  assert.strictEqual(total([{ qty: 2, price: 1500 }, { qty: 1, price: 900 }]), 3900);
});

test('total: descuento por cantidad', () => {
  assert.strictEqual(total([{ qty: 20, price: 100 }]), 1800);
});
