/* La BDNS como fuente (21/12/2026). Titulos reales de la API: los que tienen que entrar,
   el ruido que tiene que quedarse fuera (subvenciones a asociaciones, certamenes solo para
   colegios, concursos audiovisuales) y la limpieza de las coletillas administrativas. */
const assert = require('assert');
const { esLiteraria, limpiarTitulo, categoria, aConcurso, yaEsta } = require('../lib/bdns.js');

const entran = [
  'PREMIO DE POESIA BLAS DE OTERO-ANGELA FIGUERA 2027',
  'BASES DE CONVOCATORIA DEL XXIII CONCURSO EL BROCENSE DE MICRORRELATOS 2027',
  'XLIX CERTAMEN LITERARIO COMARCAL.',
  'Convocatoria concurso literario de obras de teatro, microteatro, apropòsits, sainetes y patrimonio en valencià 2026-2027',
  'Premio de ensayo Miguel de Unamuno edicion XXVIII',
];
const fuera = [
  'Subvención directa a la asociación cultural amigos de nostromo, para colaborar en el premio literario nostromo -2026',
  'QUE REGIRAN LA PARTICIPACION DE LOS CENTROS ESCOLARES DE TORREJON DE ARDOZ EN EL `XXVII CERTAMEN LITERARIO ESCOLAR` CURSO 2026/2027',
  'CONVENIO DE COLABORACIÓN ENTRE EL AYUNTAMIENTO DE FENE Y EL CMI UNIDADE DE FENE PARA LA REALIZACIÓN DEL PREMIO DE POESÍA',
  'Subvención nominativa 2026. Ayuntamiento de Zafra. Participación en Premio Literario.',
  'RESOLUCIÓN UNIVERSIDAD REY JUAN CARLOS CONVOCATORIA CONCURSO DE PIEZAS AUDIOVISUALES 2026-27, III EDICIÓN, “DEL RELATO A LA PANTALLA”',
  'Concurso de teatro aficionado',
  'Certamen de bandas de música',
];
entran.forEach(t => assert.strictEqual(esLiteraria(t), true, 'debería entrar: ' + t));
fuera.forEach(t => assert.strictEqual(esLiteraria(t), false, 'debería quedar fuera: ' + t));

const titulos = [
  ['Decreto de Alcaldía por el que se aprueba la convocatoria y las bases que regirán la realización del XII Concurso de relatos breves', 'XII Concurso de relatos breves'],
  ['Resolución núm. 2026-1654, de 30 de Octubre de 2026, de la Alcaldía del Ilustre Ayuntamiento de Archidona por la que se convoca el XXVII Concurso de Relato Corto Ochavada 2027', 'XXVII Concurso de Relato Corto Ochavada 2027'],
  ['LA CONCESIÓN DEL XXX PREMIO FLOR DE JARA DE POESÍA 2027', 'XXX premio flor de jara de poesía 2027'],
  ['CONVOCATORIA ANTICIPADA CONCURSO CUENTOS DE NAVIDAD 2026-2027', 'Concurso cuentos de navidad 2026-2027'],
  ['XLVII Premio Iberoamericano de Poesía Juan Ramón Jiménez (Convocatoria de tramitación anticipada)', 'XLVII Premio Iberoamericano de Poesía Juan Ramón Jiménez'],
];
titulos.forEach(([a, b]) => assert.strictEqual(limpiarTitulo(a), b));

assert.strictEqual(categoria('LOS PREMIOS CIUDAD DE SALAMANCA DE POESÍA Y NOVELA 2027'), 'Poesia|Novela');
assert.strictEqual(categoria('XXIII CONCURSO EL BROCENSE DE MICRORRELATOS'), 'Microrrelato');

// Sin fecha de cierre no se publica: no se inventa el plazo.
assert.strictEqual(aConcurso({ descripcion: 'PREMIO DE POESIA', codigoBDNS: '1', fechaFinSolicitud: null }), null);
const c = aConcurso({ descripcion: 'PREMIO DE POESIA BLAS DE OTERO-ANGELA FIGUERA 2027', codigoBDNS: '949999',
  organo: { nivel3: 'AYUNTAMIENTO DE BILBAO' }, fechaFinSolicitud: '2027-05-30', presupuestoTotal: 11000 });
assert.strictEqual(c.fecha_limite, '30/05/2027');
assert.strictEqual(c.premio, 'Dotación total: 11.000 €');
assert.strictEqual(c.organizacion, 'Ayuntamiento de Bilbao');
assert.ok(c.url.endsWith('/convocatorias/949999'));

// El mismo concurso que ya trae escritores.org (caso real del 21/12) no se duplica.
const bdnsLasarte = { titulo: 'XL Concurso Literario de Lasarte-Oria 2026', organizacion: 'Ayuntamiento de Lasarte-oria', fecha_limite: '22/12/2026' };
const escritores = { titulo: 'CONCURSO LITERARIO DEL AYUNTAMIENTO DE LASARTE-ORIA 2026', organizacion: 'Ayuntamiento de Lasarte-Oria', fecha_limite: '22/12/2026' };
assert.strictEqual(yaEsta(bdnsLasarte, [escritores]), true);
assert.strictEqual(yaEsta(bdnsLasarte, [Object.assign({}, escritores, { fecha_limite: '15/01/2027' })]), false);

console.log('BDNS: ' + (entran.length + fuera.length) + ' filtros, ' + titulos.length + ' titulos y la deduplicacion, bien');
