'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { format } = require('../src/money');

test('format: miles y centavos', () => {
  assert.strictEqual(format(123456), '$1.234,56');
  assert.strictEqual(format(5), '$0,05');
  assert.strictEqual(format(-1000), '-$10,00');
});
