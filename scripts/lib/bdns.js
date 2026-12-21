/* LA BDNS COMO FUENTE DE CONCURSOS (21/12/2026).

   Por que existe: el 21/12 se vio que 137 de los 151 concursos del listado venian de
   escritores.org, y sus condiciones piden autorizacion a las webs con animo de lucro.
   Antes de pedirla hacia falta un plan B por si dicen que no. Este es: la Base de Datos
   Nacional de Subvenciones, donde ayuntamientos, diputaciones y comunidades estan
   obligados a publicar los premios con dotacion que convocan.

   Lo que la hace distinta de las otras fuentes: NO pasa por el modelo. La API devuelve
   la fecha de cierre, el organo convocante y la dotacion ya estructurados, asi que no
   cuesta ni un token y no se inventa nada.

   Lo que NO trae: concursos de editoriales, fundaciones o asociaciones privadas, ni de
   Latinoamerica. Esos siguen saliendo de las otras fuentes y de concursos-fijos.json.

   Condiciones de reutilizacion (aviso legal de infosubvenciones.es, leido el 21/12/2026):
   se permite el uso comercial, pero hay que citar «Origen de los datos: Intervencion
   General de la Administracion del Estado», poner la fecha de actualizacion y no dar a
   entender que la Administracion patrocina la web. La cita va en el pie del listado. */

const API = 'https://www.infosubvenciones.es/bdnstrans/api/convocatorias';
const FICHA = 'https://www.infosubvenciones.es/bdnstrans/GE/es/convocatorias/';

/* Busquedas sobre el titulo de la convocatoria. Comprobado el 21/12/2026 que la API
   busca por SUBCADENA y sin distinguir tildes («poesia» y «poesía» dan las mismas 31;
   «literari» da 69 y «literario» 51), asi que bastan las raices. El ruido que traen se
   quita despues con esLiteraria(). */
const BUSQUEDAS = ['literari', 'literatura', 'poesi', 'poema', 'relato', 'microrelat', 'cuento',
                   'novela', 'narrativ', 'ensayo', 'dramat', 'teatral', 'certamen', 'certame'];

function normal(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/* Decide si una convocatoria es un concurso literario. Se exige que sea un premio o
   concurso Y que tenga una palabra de escritura, y se descarta lo administrativo
   (convenios, subvenciones nominativas, resoluciones) y lo que es de otra disciplina.
   Aparte para poder probarlo con titulos reales. */
const ES_CONCURSO = /\b(premios?|concursos?|certamen|certamenes|certame|concurs|premi)\b/;
const LITERARIO_FUERTE = /(poesi|poema|poetic|\brelatos?\b|microrrelat|microrelat|novela|narrativ|\bcuentos?\b|ensayo|texto teatral|textos teatrales|dramaturgi|dramatic)/;
const LITERARIO_DEBIL = /(literari|literatura|escritura|\bcartas?\b|teatr)/;
const ADMINISTRATIVO = /(convenio|nominativa|subvencion|ayuda directa|escolar|centros educativos|centros docentes|alumnado|colegios|resolucion de|concesion de los premios|justificacion|aprobacion del gasto|fallo del|designacion|jurado de|adjudicacion)/;
const OTRA_DISCIPLINA = /(fotograf|pintura|cartel|dibujo|cortometraje|video|musica|musical|cancion|escultura|grafiti|graffiti|comic|ilustracion|diseno)/;

function esLiteraria(descripcion) {
  const t = normal(descripcion);
  if (/(audiovisual|cortometraje|video)/.test(t)) return false;
  if (!ES_CONCURSO.test(t)) return false;
  if (ADMINISTRATIVO.test(t)) return false;
  const fuerte = LITERARIO_FUERTE.test(t);
  if (!fuerte && !LITERARIO_DEBIL.test(t)) return false;
  /* «Concurso de fotografia y relato» se queda; «concurso de carteles de las fiestas
     de literatura» no: con otra disciplina hace falta una palabra fuerte. */
  if (OTRA_DISCIPLINA.test(t) && !fuerte) return false;
  /* «Concurso de teatro aficionado» es de grupos que actuan, no de quien escribe. */
  if (/teatr/.test(t) && !fuerte && !/(literari|escritura|autor|texto|obra)/.test(t)) return false;
  return true;
}

/* Las categorias con los mismos nombres que usa el resto del listado, para que las
   paginas por genero (que filtran por subcadena) las recojan igual. */
function categoria(descripcion) {
  const t = normal(descripcion);
  const c = [];
  if (/poesi|poema|poetic/.test(t)) c.push('Poesia');
  if (/microrrelat|microrelat/.test(t)) c.push('Microrrelato');
  else if (/\brelatos?\b|\bcuentos?\b/.test(t)) c.push('Relato corto');
  if (/novela/.test(t)) c.push('Novela');
  if (/ensayo/.test(t)) c.push('Ensayo');
  if (/teatr|dramat/.test(t)) c.push('Teatro');
  if (/infantil/.test(t)) c.push('Infantil');
  if (!c.length && /narrativ/.test(t)) c.push('Narrativa');
  return c.length ? c.join('|') : 'Otro';
}

/* Muchos titulos llegan en mayusculas y con la coletilla administrativa delante
   («EXP. 9687/2026.- CONVOCATORIA PARA LA CONCESION ... DE LOS»). Se deja la frase en
   minusculas con la primera en mayuscula, y se respetan los numeros romanos. */
function limpiarTitulo(s) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^exp(\.|ediente)?\s*[\w\/.-]+\s*[.:-]+\s*/i, '');
  /* «Decreto de Alcaldia por el que se aprueba la convocatoria y las bases que regiran
     la realizacion del XII Concurso...», «Resolucion num. ... por la que se convoca el
     XXVII Concurso...»: se corta por la ultima de esas formulas si detras viene el
     nombre del concurso. */
  const formulas = /(se convoca|realizaci[oó]n|bases reguladoras|convocatoria|concesi[oó]n)\s+(del|de la|de los|de las|el|la|los|las)\s+/gi;
  let corte = -1, mm;
  while ((mm = formulas.exec(t))) corte = mm.index + mm[0].length;
  if (corte > 0 && /(concurso|premio|certamen|concurs|premi)/i.test(t.slice(corte))) t = t.slice(corte);
  t = t.replace(/^(bases reguladoras( y convocatoria)?|convocatoria( y bases)?( reguladoras)?|bases( de( la)? convocatoria)?)\s+(del?|de la|de los|de las|para)?\s*/i, '');
  t = t.replace(/^(anticipada|de tramitaci[oó]n anticipada|la concesi[oó]n( del| de la| de los| de)?)\s+/i, '');
  t = t.replace(/\s*\((convocatoria )?(de )?tramitaci[oó]n anticipada\)\s*/i, ' ').trim();
  const letras = t.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, '');
  const mayus = letras.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, '').length;
  if (letras.length && mayus / letras.length > 0.6) {
    t = t.toLowerCase().replace(/\b([ivxlc]+)\b/g, (m) => /^(?=[mdclxvi])m*(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3})$/.test(m) ? m.toUpperCase() : m);
  }
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (t.length > 160) t = t.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  return t;
}

function organoBonito(s) {
  const t = String(s || '').trim();
  if (!t) return '';
  if (t !== t.toUpperCase()) return t;
  const menores = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'i', 'en', "d'", 'a']);
  return t.toLowerCase().split(' ').map((w, i) => (i && menores.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function fechaES(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

function euros(n) {
  const v = Number(n);
  if (!v || v <= 0) return '';
  return v.toLocaleString('es-ES', { maximumFractionDigits: 0 }).replace(/(\d)(?=(\d{3})+$)/g, '$1.') + ' €';
}

/* De una ficha de la API a un concurso del listado. Devuelve null si no tiene fecha de
   cierre: sin fecha no se puede decir si esta en plazo, y aqui no se inventa ninguna. */
function aConcurso(det) {
  const fecha = fechaES(det.fechaFinSolicitud);
  if (!fecha) return null;
  const organo = organoBonito(det.organo && (det.organo.nivel3 || det.organo.nivel2));
  const dot = euros(det.presupuestoTotal);
  return {
    titulo: limpiarTitulo(det.descripcion),
    organizacion: organo,
    categoria: categoria(det.descripcion),
    premio: dot ? 'Dotación total: ' + dot : 'Consultar bases',
    fecha_limite: fecha,
    descripcion: 'Convocatoria pública' + (organo ? ' de ' + organo : '') +
                 '. Las bases oficiales están en su ficha de la Base de Datos Nacional de Subvenciones.',
    url: FICHA + encodeURIComponent(det.codigoBDNS),
    pais: 'España',
    origen: 'bdns',
  };
}

const esperar = (ms) => new Promise(r => setTimeout(r, ms));

/* LA API CORTA CON 429 SI SE LE PIDE SEGUIDO. Probado el 21/12/2026: unas cuarenta
   fichas pedidas sin pausa y todas las demas dieron 429. Por eso va una peticion cada
   1,2 s, y ante un 429 se espera y se reintenta dos veces antes de dar esa por perdida. */
async function pedir(url) {
  for (let intento = 0; ; intento++) {
    await esperar(1200);
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
                                 signal: AbortSignal.timeout(20000) });
    if (r.status === 429 && intento < 2) { await esperar(15000 * (intento + 1)); continue; }
    if (!r.ok) throw new Error('HTTP ' + r.status + ' en ' + url);
    return r.json();
  }
}

/* Pide las convocatorias recibidas en los ultimos `dias` dias, filtra las literarias y
   baja la ficha de cada una para tener la fecha de cierre.

   LAS FICHAS SE GUARDAN (bdns-vistos.json). Una convocatoria publicada no cambia de
   plazo, y pedir cada dia las cien fichas haria saltar el 429 y alargaria el bot. Asi
   solo se piden las que no se habian visto nunca, tambien las que no traen fecha de
   cierre, que se guardan igual para no volver a pedirlas.

   `limiteMs` es un tope de tiempo: si se agota, las fichas que faltan se dejan para el
   dia siguiente, que ya no las tendra que pedir todas. */
async function buscarBDNS({ dias = 150, hoy = new Date(), log = console, vistos = {}, limiteMs = 150000 } = {}) {
  const t0 = Date.now();
  const desde = new Date(hoy.getTime() - dias * 86400000);
  const dd = (n) => String(n).padStart(2, '0');
  const fechaDesde = dd(desde.getDate()) + '/' + dd(desde.getMonth() + 1) + '/' + desde.getFullYear();
  const candidatas = new Map();
  let fallos = 0;
  for (const q of BUSQUEDAS) {
    const u = API + '/busqueda?vpd=GE&pageSize=500&fechaDesde=' + encodeURIComponent(fechaDesde) +
              '&descripcion=' + encodeURIComponent(q);
    try {
      const d = await pedir(u);
      for (const x of (d.content || [])) {
        if (!candidatas.has(x.numeroConvocatoria) && esLiteraria(x.descripcion)) candidatas.set(x.numeroConvocatoria, x);
      }
    } catch (e) { fallos++; log.warn('BDNS: fallo en la busqueda «' + q + '»: ' + e.message); }
  }
  if (fallos === BUSQUEDAS.length) throw new Error('todas las busquedas a la BDNS han fallado');
  let pedidas = 0, pendientes = 0, perdidas = 0;
  for (const num of candidatas.keys()) {
    if (vistos[num]) continue;
    if (Date.now() - t0 > limiteMs) { pendientes++; continue; }
    try {
      const det = await pedir(API + '?vpd=GE&numConv=' + encodeURIComponent(num));
      pedidas++;
      /* Se guarda la ficha EN BRUTO, no el concurso ya montado: asi, si se mejora la
         limpieza de titulos o el filtro, se aplica tambien a lo guardado. */
      vistos[num] = { descripcion: det.descripcion, organo: det.organo, codigoBDNS: det.codigoBDNS,
                      fechaFinSolicitud: det.fechaFinSolicitud, presupuestoTotal: det.presupuestoTotal,
                      visto: hoy.toISOString().slice(0, 10) };
    } catch (e) { perdidas++; log.warn('BDNS: no se ha podido leer la convocatoria ' + num + ': ' + e.message); }
  }
  const hoy0 = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const out = [];
  let sinFecha = 0, vencidas = 0;
  for (const num of candidatas.keys()) {
    if (!vistos[num] || !esLiteraria(vistos[num].descripcion)) continue;
    const c = aConcurso(vistos[num]);
    if (!c) { sinFecha++; continue; }
    const [d, m, a] = c.fecha_limite.split('/').map(Number);
    if (new Date(a, m - 1, d) < hoy0) { vencidas++; continue; }
    out.push(c);
  }
  log.log('BDNS: ' + candidatas.size + ' convocatorias literarias desde el ' + fechaDesde +
          ' (' + pedidas + ' fichas pedidas hoy' + (pendientes ? ', ' + pendientes + ' para mañana por tiempo' : '') +
          (perdidas ? ', ' + perdidas + ' con error' : '') + ') → ' + out.length + ' en plazo, ' +
          vencidas + ' vencidas y ' + sinFecha + ' sin fecha de cierre (se descartan: no se inventa el plazo)');
  return out;
}

/* El mismo concurso en la BDNS y en otra fuente se escribe distinto («PREMIO DE POESIA
   BLAS DE OTERO-ANGELA FIGUERA 2027» frente al titulo de escritores.org). Se considera el
   mismo si cierra el mismo dia y comparte al menos el 60 % de las palabras significativas
   del titulo mas corto. Gana la otra fuente, que suele traer el premio concreto. */
const RELLENO = new Set(('de del la el los las y en a al para por con concurso concursos certamen ' +
  'premio premios edicion convocatoria literario literaria literarios o e un una bases nacional internacional').split(' '));
function palabras(t) {
  return normal(t).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !RELLENO.has(w) && !/^20\d\d$/.test(w));
}
function yaEsta(c, otros) {
  const A = new Set(palabras(c.titulo + ' ' + c.organizacion));
  return otros.some(o => {
    if (String(o.fecha_limite || '').trim() !== c.fecha_limite) return false;
    const B = new Set(palabras(o.titulo + ' ' + (o.organizacion || '')));
    const comunes = [...A].filter(w => B.has(w)).length;
    return comunes >= 2 && comunes / Math.min(A.size, B.size) >= 0.6;
  });
}

/* Lo guardado de hace mas de 200 dias ya no puede salir en la busqueda (que mira 150),
   asi que se tira para que el fichero no crezca sin fin. */
function podarVistos(vistos, hoy = new Date()) {
  const lim = new Date(hoy.getTime() - 200 * 86400000).toISOString().slice(0, 10);
  for (const k of Object.keys(vistos)) if (!vistos[k].visto || vistos[k].visto < lim) delete vistos[k];
  return vistos;
}

module.exports = { buscarBDNS, podarVistos, esLiteraria, categoria, limpiarTitulo, aConcurso, yaEsta };
