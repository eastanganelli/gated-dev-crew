'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { run } = require('../src/cli');

test('total', () => {
  assert.deepStrictEqual(run(['total', '2x1500', '10x300']), { code: 0, out: '$57,00' });
  assert.strictEqual(run(['total', 'x']).code, 2);
});
