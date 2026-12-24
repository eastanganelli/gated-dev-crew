'use strict';
// "Compila": carga todos los módulos de src para detectar errores de sintaxis y de imports.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'src');
for (const f of fs.readdirSync(src)) if (f.endsWith('.js')) require(path.join(src, f));
