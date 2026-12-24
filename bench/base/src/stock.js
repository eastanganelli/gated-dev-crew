'use strict';

const stock = new Map([['yerba', 12], ['cafe', 3], ['te', 0]]);

const list = () => [...stock].map(([sku, units]) => ({ sku, units }));
const units = (sku) => stock.get(sku) || 0;

module.exports = { list, units };
