'use strict';

const orders = [
  { id: 1, user: 'ana', items: [{ sku: 'yerba', qty: 2, price: 1500 }], status: 'open' },
  { id: 2, user: 'beto', items: [{ sku: 'cafe', qty: 10, price: 300 }], status: 'open' },
  { id: 3, user: 'ana', items: [{ sku: 'te', qty: 1, price: 900 }], status: 'paid' },
];

const byUser = (user) => orders.filter((o) => o.user === user);
const byId = (id) => orders.find((o) => o.id === id) || null;

module.exports = { byUser, byId };
