'use strict';

// 123456 → "$1.234,56"
function format(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const int = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return sign + '$' + int + ',' + String(abs % 100).padStart(2, '0');
}

module.exports = { format };
