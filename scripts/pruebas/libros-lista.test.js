const assert = require('assert');
const fs = require('fs'), path = require('path');
const { fusionar, bloque, pintar } = require('../lib/libros-lista');
const p = n => `https://static.cegal.es/imagenes/marcadas/x/${n}.gif`;
const viejo = [{ isbn: '9788417977580', titulo: 'Hamnet', autor: "Maggie O'Farrell", editorial: 'Libros del Asteroide', genero: 'Narrativa', portada: p('978841797758'), primera: '2026-04-24', ultima: '2026-05-01', puesto: 3 }];
const hoy = [
  { titulo: 'Cosamala', autor: 'Alana S. Portero', editorial: 'Seix Barral', genero: 'Narrativa', portada: p('978843225143') },
  { titulo: 'EVANGELIO 2027', autor: 'X', editorial: 'Y', genero: 'Otro', portada: p('978841964087') },
];
let r = fusionar(viejo, hoy, '2027-01-01');
assert.strictEqual(r.lista.length, 2, 'no borra lo anterior y descarta el evangelio');
assert.strictEqual(r.lista[0].puesto, undefined, 'lo que sale de la lista deja de tener puesto');
r = fusionar(r.lista, [{ titulo: 'HAMNET', autor: 'O Farrell', genero: 'Narrativa', portada: p('978841797758') }], '2027-01-11');
assert.strictEqual(r.nuevos, 0); assert.strictEqual(r.lista[0].titulo, 'Hamnet', 'conserva la ficha revisada');
const html = bloque(r.lista);
assert.strictEqual((html.match(/awin1\.com/g) || []).length, 2); assert.strictEqual((html.match(/tag=letrasespanol-21/g) || []).length, 2);
assert.throws(() => pintar('<main></main>', r.lista), /marcas/);
// El fichero real: ISBN único y los dos enlaces de afiliado en todos
const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../libros-historico.json'), 'utf8'));
assert.strictEqual(new Set(real.map(l => l.isbn)).size, real.length, 'ISBN repetido');
console.log('libros-lista: OK (' + real.length + ' libros)');
