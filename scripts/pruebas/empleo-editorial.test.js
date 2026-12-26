const assert = require('assert');
const { leerPenguin, interesa, grupo, pintar } = require('../empleo-editorial.js');
const fila = (t, l) => `<tr class="data-row"><a href="/PRH_GRUPO/job/x/1/" class="jobTitle-link">${t}</a><span class="jobLocation">\n ${l}\n </span>`;
const L = leerPenguin(fila('Gestor/a de Producción', 'Barcelona, Travessera de Gràcia, 47-49, Spain') + fila('Brand &amp; Partnerships', 'Mexico, X, Mexico') +
  fila('Jefe/a de Equipo', "Barcelona, Carrer de l'Or 1, Spain") + fila('Senior Data Scientist / AI Engineer', 'Barcelona, T, Spain') + fila('Prácticas- Edición (Madrid)', 'Madrid, Luchana, Spain'));
assert.strictEqual(L.length, 5);
assert.strictEqual(L[1].titulo, 'Brand & Partnerships');
assert.deepStrictEqual(L.map(interesa), [true, false, false, false, true]);
assert.strictEqual(grupo(L[4].titulo), 'practicas');
assert.strictEqual(grupo('Editor/a de ficción'), 'edicion');
assert.strictEqual(grupo('Productor/a Senior de Audiolibros'), 'produccion');
assert.ok(pintar([]).includes('no hay ofertas'));
assert.ok(!pintar([{ titulo: '<b>x', url: 'https://a', empresa: 'P', ciudad: 'M', grupo: 'otros' }]).includes('<b>'));
console.log('empleo-editorial: bien');
