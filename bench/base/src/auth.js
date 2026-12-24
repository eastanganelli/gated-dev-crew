'use strict';

const tokens = new Map([
  ['tok-ana', 'ana'],
  ['tok-beto', 'beto'],
]);

// Devuelve el usuario del encabezado "Authorization: Bearer <token>", o null.
function userFrom(headers) {
  const m = /^Bearer (\S+)$/.exec((headers && headers.authorization) || '');
  return (m && tokens.get(m[1])) || null;
}

module.exports = { userFrom };
