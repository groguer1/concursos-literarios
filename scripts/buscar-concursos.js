const fs = require('fs');
const https = require('https');
const { buscarBDNS, podarVistos, yaEsta } = require('./lib/bdns');

const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;

/* Ventana de convocatorias que se publican. Estaba en 60 dias y por eso el certamen
   Mariana de Carvajal (15/10/2026) no entraba: quedaba a 62. */
const VENTANA_DIAS = 90;

/* LOS LEJANOS SE GUARDAN APARTE (30/09/2026). Antes, lo que el modelo devolvia con el
   plazo a mas de VENTANA_DIAS se descartaba sin guardarlo en ninguna parte, y como el
   modo incremental solo le oculta al modelo lo PUBLICADO, al dia siguiente lo volvia a
   extraer, y al otro, y se pagaba cada vez. El 30/09 devolvio 48 «nuevos» y solo se
   publicaron 5: los demas eran esos lejanos de siempre. Ahora se guardan en este
   fichero, se le ocultan al modelo igual que los publicados y entran solos en la web
   el dia que les toque, sin volver a pedirlos. El lunes, en barrido completo, el
   fichero se rehace desde cero con lo que devuelva el modelo. */
const FICHERO_LEJANOS = 'concursos-lejanos.json';
function esLejano(c) {
  if (c.fijo === true) return false;
  const d = diasHasta(c.fecha_limite);
  return d > VENTANA_DIAS;
}
function leerLejanos() {
  try {
    const raw = JSON.parse(fs.readFileSync(FICHERO_LEJANOS, 'utf8'));
    return Array.isArray(raw) ? raw.filter(c => c && c.titulo && diasHasta(c.fecha_limite) > 0) : [];
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('No se ha podido leer ' + FICHERO_LEJANOS + ' (' + e.message + '): se ignora');
    return [];
  }
}

/* Convocatorias metidas a mano, normalmente las que llegan por correo y el rastreo
   no ve. Se juntan con las rastreadas y CADUCAN SOLAS al pasar su fecha limite,
   asi que no hay que acordarse de retirarlas. Fichero: concursos-fijos.json */
function leerFijos() {
  try {
    const arr = JSON.parse(fs.readFileSync('concursos-fijos.json', 'utf8'));
    console.log('Concursos fijos leidos: ' + arr.length);
    /* Se marcan para que enPlazo() NO les aplique la ventana de 90 dias: un fijo lo ha
       metido una persona porque alguien pidio que se publicara, asi que la ventana no
       pinta nada. La marca viaja en el JSON publicado, de modo que al releer el listado
       de ayer sigue sabiendose cual era fijo. */
    return Array.isArray(arr) ? arr.map(c => Object.assign({}, c, { fijo: true })) : [];
  } catch (e) {
    console.warn('Sin concursos fijos (' + e.message + ')');
    return [];
  }
}

function claveTitulo(t) {
  return String(t || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/* El tope global estaba en 3 minutos y el script ya tardaba 3m16s: iba justo a
   quedarse a medias. Peor aun, salia con process.exit(0), o sea EXITO, asi que un
   planton se veia en el log como un dia normal. Ahora hay margen (el paso del workflow
   corta a los 10 min de todas formas) y sale con codigo 1 para que el run se marque en
   rojo y se vea. */
/* .unref() NO ES OPCIONAL: sin el, este temporizador mantiene vivo el proceso aunque el
   trabajo ya este hecho, asi que Node se queda esperando los 210 s y dispara el aviso
   DESPUES de haber actualizado el listado. Paso en la prueba del 6/09: escribio los 94
   concursos y aun asi el run acabo en rojo. Con unref, el temporizador solo salta si de
   verdad queda algo pendiente. Es el mismo fallo que tuvo el bot de novedades. */
const topeGlobal = setTimeout(() => {
  console.error('TIMEOUT GLOBAL: el script no ha terminado a tiempo. El listado NO se ha actualizado.');
  process.exit(1);
}, 540000);
topeGlobal.unref();

function httpsPost(hostname, path, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname, port: 443, path, method: 'POST',
      headers: { ...headers, 'Content-Length': bodyBuf.length },
      /* 90 s bastaban con max_tokens en 8.000. Al subirlo a 16.000 la respuesta de
         escritores.org tarda unos 90 s y empezo a dar Timeout: se arreglaba el truncado
         y se caia por el otro lado.
         EL 10/09 SE PLANTO OTRA VEZ, y el motivo es que 150 s nunca fueron aire: la
         llamada de escritores.org tardo 147 s en la ejecucion de las 07:09 de ESE MISMO
         DIA (18.186 tokens de salida), o sea que pasaba por tres segundos. A las 10:32
         no paso y el listado se quedo congelado. La causa de fondo es que max_tokens
         subio de 16.000 a 24.000 y este tope no se toco con el: correccion a medias.
         Ahora 240 s, que son 63 % de margen sobre lo medido, y el tope global sube a
         540 s para que sea SIEMPRE este timeout el que corte una fuente lenta y la otra
         se pueda seguir intentando.
         EL 18/09 SUBE A 420 s AL MISMO TIEMPO que max_tokens pasa de 24.000 a 48.000,
         para no repetir la correccion a medias de la vez anterior. La medida es real, de
         la ejecucion de las 18:56 de ese dia: 31.207 tokens de salida en 172 s, o sea
         5,5 ms por token. 48.000 salen a unos 264 s y 420 s dejan 59 % de margen; el tope
         global de 540 s sigue cubriendo esta fuente mas la otra, que tarda 9 s.
         EL PAR (max_tokens, timeout) HAY QUE MOVERLO JUNTO: si el modelo llega al tope
         nuevo y el timeout corta antes, se pierde la fuente ENTERA, que es peor que un
         corte por max_tokens, porque el corte al menos rescata lo que llego. */
      timeout: 420000,
    };
    const req = https.request(options, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch(e) { reject(new Error('JSON invalido')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.write(bodyBuf);
    req.end();
  });
}

/* Los listados enlazan la ficha de cada convocatoria con rutas RELATIVAS
   ("/recursos-para-escritores/42034-..."). Antes se copiaban tal cual al texto que ve el
   modelo, y el prompt le prohibe inventarse URLs: una ruta suelta no es una URL, asi que
   la descartaba. Resultado, el 08/09/2026: de los 8 concursos con enlace, 6 eran de
   guiadeconcursos.com (que enlaza en absoluto) y los otros 2 estaban metidos a mano en
   concursos-fijos.json. Del raspado de escritores.org no salia NI UNO.
   Aqui se resuelven contra la URL de la fuente antes de ensenarselas al modelo.
   Devuelve '' para mailto:, javascript:, #anclas y href rotos, para no meterle ruido. */
function absolutizar(href, base) {
  const h = String(href || '').trim();
  /* Las anclas ("#arriba") resuelven a la URL del propio listado, y entonces el modelo
     ve la portada de la fuente colgando de un enlace cualquiera y se la puede colocar a
     un concurso como si fueran sus bases. Fuera antes de resolver nada. */
  if (!h || h.startsWith('#')) return '';
  try {
    const u = new URL(h, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    u.hash = '';
    /* Mismo motivo con los enlaces a la propia pagina (el logo, "volver al listado",
       la paginacion): no son las bases de nada. */
    const sinBarra = x => String(x).replace(/\/+$/, '');
    if (sinBarra(u.href) === sinBarra(base)) return '';
    return u.href;
  } catch (e) { return ''; }
}

/* Filtro de lo que devuelve el modelo. Ahora que ve muchos mas enlaces, conviene
   comprobar que lo que pone en "url" es de verdad una URL y no un trozo de texto.
   Los enlaces le llegan como "texto [URL]", asi que a veces copia tambien los corchetes,
   y new URL("[https://...]") falla: se quitan antes de validar para no tirar un enlace bueno. */
function urlValida(u) {
  if (!u) return '';
  try {
    const x = new URL(String(u).trim().replace(/^[\[<("']+|[\]>)"']+$/g, ''));
    return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : '';
  } catch (e) { return ''; }
}

function limpiarHTML(texto, base) {
  return texto
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    /* Los enlaces se conservan COMO TEXTO antes de barrer las etiquetas. Si no, el
       replace de abajo se lleva por delante todos los href y luego le pedimos al modelo
       que rellene el campo "url" con enlaces que nunca ha visto: por eso salian 167
       concursos y solo 2 con enlace a las bases. Queda "titulo del enlace [URL]", que es
       justo lo que el prompt le pide que copie. */
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
             (m, url, dentro) => {
               const abs = absolutizar(url, base);
               const txt = dentro.replace(/<[^>]+>/g, ' ');
               return abs ? txt + ' [' + abs + '] ' : txt + ' ';
             })
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#[0-9]+;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/* Saca el array de concursos de la respuesta del modelo, AUNQUE VENGA CORTADO.
   Antes esto era un indexOf('[') + lastIndexOf(']'), y si la respuesta se truncaba no
   habia corchete de cierre: lastIndexOf devolvia -1 y se tiraba la fuente entera. Asi se
   perdio escritores.org —la fuente grande— dia tras dia, y el listado se quedaba en los
   fijos sin que nadie se enterase. Ahora, si falta el cierre, se recorta hasta el ultimo
   objeto completo y se cierra el array a mano: se pierde el ultimo concurso a medias, no
   los cincuenta que si habian llegado bien. */
function extraerJSON(respuesta, fuente) {
  const inicio = respuesta.indexOf('[');
  if (inicio === -1) return null;

  const fin = respuesta.lastIndexOf(']');
  if (fin > inicio) {
    try { return JSON.parse(respuesta.substring(inicio, fin + 1)); }
    catch (e) { console.warn('JSON ilegible en ' + fuente + ', intentando rescatarlo: ' + e.message); }
  }

  /* Rescate: cortar por el ultimo objeto que cerro y cerrar el array. */
  const trozo = respuesta.substring(inicio);
  const ultimo = trozo.lastIndexOf('}');
  if (ultimo === -1) return null;
  try {
    const rescatado = JSON.parse(trozo.substring(0, ultimo + 1) + ']');
    console.warn('RESCATADOS ' + rescatado.length + ' concursos de una respuesta cortada de ' + fuente);
    return rescatado;
  } catch (e) {
    console.error('No se ha podido rescatar el JSON de ' + fuente + ': ' + e.message);
    return null;
  }
}

/* LA SONDA DE GASTO. Este bot llama a un modelo todos los dias y hasta hoy no
   registraba lo que costaba: se estimaba a ojo, que es justo lo que no vale.
   Precios de Claude Haiku 4.5 a 09/09/2026: 1,00 $ por millon de tokens de
   entrada y 5,00 $ por millon de salida. SI SE CAMBIA DE MODELO HAY QUE CAMBIAR
   ESTO, o el numero que imprime deja de significar nada. */
const PRECIO_ENTRADA_POR_MILLON = 1.00;
const PRECIO_SALIDA_POR_MILLON  = 5.00;
const gasto = { entrada: 0, salida: 0, cacheLeida: 0, cacheEscrita: 0, llamadas: 0 };

function dolares() {
  return (gasto.entrada / 1e6) * PRECIO_ENTRADA_POR_MILLON +
         (gasto.salida  / 1e6) * PRECIO_SALIDA_POR_MILLON;
}

/* LA DECISION DE PUBLICAR O NO, aparte para poder probarla sin llamar a la API.
   Devuelve {bloquear, motivo}. Se exigen DOS condiciones para bloquear:
     a) el listado cae por debajo del 60 % de lo que habia ayer, y
     b) alguna fuente ha devuelto CERO concursos.
   Solo con (a) se bloquearia un dia en que venzan muchas convocatorias de golpe, y
   el bloqueo no se levantaria nunca. Atado a (b), en cuanto la fuente vuelve, publica. */
function decidirPublicacion(anterior, ahora, porFuente) {
  const caidas = Object.keys(porFuente || {}).filter(n => porFuente[n] === 0);
  const base = Array.isArray(anterior) ? anterior.length : 0;
  const desplome = base >= 12 && ahora < base * 0.6;
  if (desplome && caidas.length) {
    return { bloquear: true, caidas,
             motivo: 'el listado cae de ' + base + ' a ' + ahora +
                     ' y estas fuentes han dado cero: ' + caidas.join(', ') };
  }
  if (desplome) {
    return { bloquear: false, caidas,
             motivo: 'cae de ' + base + ' a ' + ahora + ', pero ninguna fuente ha fallado: parece real' };
  }
  return { bloquear: false, caidas, motivo: 'sin desplome' };
}

/* Fuentes que han dejado de leerse. MIN_ENLACES es deliberadamente bajo: las dos
   fuentes traen cientos (escritores.org ~411, guiadeconcursos ~170), asi que 20 solo
   salta cuando de verdad se ha roto el raspado, no por un dia flojo. Se mide sobre el
   texto limpio, o sea que no depende de lo que conteste el modelo. */
const MIN_ENLACES = 20;

function fuentesMudas(enlacesPorFuente) {
  return Object.keys(enlacesPorFuente || {}).filter(n => enlacesPorFuente[n] < MIN_ENLACES);
}

/* EL MODELO PUEDE OMITIR LOS ENLACES AUNQUE LOS VEA. El 11/09/2026 el cron leyo 420
   enlaces en escritores.org —los mismos que el dia anterior, con el mismo codigo— y
   devolvio 88 concursos con 0 enlaces, cuando la vispera habian sido 94 de 94. Se publico
   asi, en verde, porque nada lo miraba. Es variabilidad del modelo y no se puede quitar;
   lo que si se puede es no aceptarla en silencio: si la fuente trae enlaces de sobra y la
   respuesta casi no los usa, se repite la llamada una vez. Aparte para poder probarlo. */
function faltanEnlaces(total, conEnlace, visibles) {
  if (total < 20 || visibles < 20) return false;
  return conEnlace < total * 0.2;
}

/* ─────────────────────────────────────────────────────────────────────────────
   MODO INCREMENTAL. Anadido el 20/09/2026 porque el bot costaba 0,2021 $ AL DIA y
   el 80 % de eso era lo que el MODELO ESCRIBE, no lo que lee. Al comparar el
   listado del 19 con el del 20 POR URL salio el dato que lo justifica todo:

       170 concursos publicados · 169 ya estaban ayer · 1 era nuevo.

   O sea que se pagaba por reescribir 169 fichas identicas para encontrar una. Y
   habia un efecto secundario que nadie habia visto: comparando por TITULO salian
   "65 nuevos", y eran los mismos concursos con el titulo redactado de otra forma.
   64 convocatorias cambiaban de titulo de un dia para otro sin cambiar de URL, o
   sea que la web reescribia su contenido a diario sin motivo.

   Como funciona: se le pasa al modelo la lista de URLs que ya tenemos y se le pide
   que NO las devuelva. Lo conocido se conserva tal cual del fichero de ayer —con su
   titulo, que asi deja de bailar— y solo se poda por fecha, que no necesita modelo.

   POR QUE ES SEGURO: si el modelo ignora la instruccion y los devuelve todos, no se
   rompe nada —la fusion deduplica y el resultado es el de siempre—, solo se deja de
   ahorrar ese dia. El modo degradado es el comportamiento actual.

   BARRIDO COMPLETO LOS LUNES (decidido con David el 20/09). Un incremental
   indefinido nunca se enteraria de que una convocatoria ha cambiado de bases, de
   dotacion o de plazo, y arrastraria ese error mientras la fecha aguante. Una vez
   por semana se reprocesa todo y se corrige solo. Es la leccion de "un guard que
   conserva lo de ayer es correcto un dia y falso a los trece", aplicada por
   adelantado: al escribir un modo degradado, decidir cuanto puede durar. */
const DIA_BARRIDO_COMPLETO = 1;   /* 0=domingo, 1=lunes */

/* Se fuerza con BARRIDO_COMPLETO=1 para poder probarlo sin esperar al lunes. */
function esBarridoCompleto(anterior, hoy) {
  const d = hoy || new Date();
  if (process.env.BARRIDO_COMPLETO === '1') return { si: true, motivo: 'forzado por BARRIDO_COMPLETO=1' };
  if (!Array.isArray(anterior) || !anterior.length) return { si: true, motivo: 'no hay listado anterior' };
  if (anterior.length < 12) return { si: true, motivo: 'el listado anterior es muy corto (' + anterior.length + ')' };
  if (d.getDay() === DIA_BARRIDO_COMPLETO) return { si: true, motivo: 'es el dia del barrido semanal' };
  return { si: false, motivo: 'incremental' };
}

/* EL RECORTE, y esto es la segunda vuelta del ahorro (20/09, por la tarde).
   La primera version solo PEDIA al modelo que no repitiera lo ya publicado, y la medida
   real dijo que obedece a medias: de 98 concursos devueltos, 86 ya los teniamos. El
   gasto bajo de 0,2021 $ a 0,1422 $, un 30 %, cuando la estimacion era del 75 %. Es
   otra vez la leccion de "una estimacion de coste no vale hasta que se mide".

   Asi que en vez de PEDIRLE que los omita, se le QUITAN DEL TEXTO. El texto limpio es
   una secuencia de "titulo del concurso [URL de su ficha]", asi que se trocea por los
   [URL] y se tira el segmento entero de cada URL que ya tenemos publicada. Lo que el
   modelo no ve, no lo puede devolver: el ahorro deja de depender de que obedezca.

   SALVAGUARDA: si el recorte deja el texto por debajo de MIN_TEXTO_RECORTADO, se usa el
   completo. Un recorte que se lleva casi todo es sintoma de que las URLs conocidas
   casan con cualquier cosa, y ahi es preferible pagar de mas que publicar de menos. */
const MIN_TEXTO_RECORTADO = 2000;

function recortarConocidos(texto, urlsConocidas) {
  if (!Array.isArray(urlsConocidas) || !urlsConocidas.length) return { texto, quitados: 0 };
  const conocidas = new Set(urlsConocidas.map(claveURL).filter(Boolean));
  if (!conocidas.size) return { texto, quitados: 0 };

  /* El split con grupo de captura devuelve [texto, enlace, texto, enlace, ...], asi que
     cada par es "lo que se dice de un concurso" + "su enlace". */
  const partes = texto.split(/(\[https?:\/\/[^\]\s]+\])/);
  const fuera = [];
  let quitados = 0;
  for (let i = 0; i < partes.length; i += 2) {
    const trozo = partes[i] || '';
    const enlace = partes[i + 1] || '';
    const k = enlace ? claveURL(enlace.slice(1, -1)) : '';
    if (k && conocidas.has(k)) { quitados++; continue; }
    fuera.push(trozo + enlace);
  }
  const recortado = fuera.join(' ').replace(/\s+/g, ' ').trim();
  if (recortado.length < MIN_TEXTO_RECORTADO) {
    console.warn('El recorte dejaria el texto en ' + recortado.length + ' chars (menos de ' +
                 MIN_TEXTO_RECORTADO + '): se manda el texto completo por si acaso.');
    return { texto, quitados: 0 };
  }
  return { texto: recortado, quitados };
}

/* Normaliza una URL para compararla: sin barra final, sin querystring de campana y en
   minusculas. Sin esto, "…/42034-premio/" y "…/42034-premio" serian dos concursos. */
function claveURL(u) {
  const v = urlValida(u);
  if (!v) return '';
  try {
    const x = new URL(v);
    x.hash = '';
    x.search = '';
    return (x.host + x.pathname).toLowerCase().replace(/\/+$/, '');
  } catch (e) { return ''; }
}

/* La fusion. Prioridad: fijos (revisados a mano) > conocidos (titulo estable) > nuevos.
   Deduplica POR URL ademas de por titulo, que es lo que faltaba: el modelo reescribe el
   titulo cada dia, asi que dedupe solo por titulo dejaria entrar el mismo concurso dos
   veces en cuanto se conserve el de ayer. */
function fusionar(fijos, conocidos, nuevos) {
  const porTitulo = new Set();
  const porUrl = new Set();
  const out = [];
  for (const c of [].concat(fijos, conocidos, nuevos)) {
    const kt = claveTitulo(c.titulo);
    const ku = claveURL(c.url);
    if (!kt) continue;
    if (porTitulo.has(kt)) continue;
    if (ku && porUrl.has(ku)) continue;
    const gemelo = out.find(o => mismoConcurso(o, c));
    if (gemelo) {
      /* El que ya estaba manda, pero si le falta la fecha o el enlace se los da el
         repetido: de los tres «Manuel Nevado» uno no tenia fecha y otro no tenia URL. */
      if (!gemelo.fecha_limite && c.fecha_limite) gemelo.fecha_limite = c.fecha_limite;
      if (!urlValida(gemelo.url) && urlValida(c.url)) gemelo.url = c.url;
      porTitulo.add(kt);
      if (ku) porUrl.add(ku);
      continue;
    }
    porTitulo.add(kt);
    if (ku) porUrl.add(ku);
    out.push(c);
  }
  return out;
}

/* EL MISMO CONCURSO CON DOS TITULOS. escritores.org y guiadeconcursos.com escriben el
   mismo certamen de forma distinta («XXIII EDICION CONCURSO DE MICRORRELATOS MINEROS
   "MANUEL NEVADO MADRID"» frente a «XXIII Concurso de Microrrelatos Mineros MANUEL NEVADO
   MADRID 2026»), y como la URL tambien cambia, el 23/10/2026 salia TRES veces en la web.
   Se compara el titulo sin acentos, anos ni palabras de relleno. Dos reglas:
   1) mismas palabras significativas: es el mismo, sin mas;
   2) misma edicion (XXIII, 42...), al menos el 60 % de palabras en comun y fechas que no
      se contradicen (iguales o una vacia). La fecha es lo que separa «I Concurso de relatos
      cortos» (15/11) del «I Concurso internacional de relatos cortos escritos con IA»
      (15/01), que comparten el 60 % y son dos concursos distintos. */
const RELLENO = new Set(('de del la el los las y en a al para por con concurso concursos certamen ' +
  'premio premios edicion convocatoria literario literaria o e un una').split(' '));
function palabrasTitulo(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter(w => w && !RELLENO.has(w) && !/^20\d\d$/.test(w));
}
function edicionTitulo(t) {
  const w = palabrasTitulo(t).find(x => /^[ivxlc]+$/.test(x) || /^\d{1,3}[oa]?$/.test(x));
  return w ? w.replace(/[oa]$/, '') : '';
}
function mismoConcurso(a, b) {
  const A = new Set(palabrasTitulo(a.titulo));
  const B = new Set(palabrasTitulo(b.titulo));
  if (!A.size || !B.size) return false;
  const comunes = [...A].filter(w => B.has(w)).length;
  const union = new Set([...A, ...B]).size;
  if (comunes === union) return true;
  const ed = edicionTitulo(a.titulo);
  if (!ed || ed !== edicionTitulo(b.titulo)) return false;
  const fa = String(a.fecha_limite || '').trim(), fb = String(b.fecha_limite || '').trim();
  if (fa && fb && fa !== fb) return false;
  return comunes / union >= 0.6;
}

async function llamarIA(texto, fuente, base, insistir, urlsConocidas) {
  const hoy = new Date().toLocaleDateString('es-ES', {day:'2-digit',month:'2-digit',year:'numeric'});
  const limite = new Date();
  limite.setDate(limite.getDate() + VENTANA_DIAS);
  const fechaLimite = limite.toLocaleDateString('es-ES', {day:'2-digit',month:'2-digit',year:'numeric'});

  /* Antes se cortaba en 25.000 caracteres y la pagina de escritores.org tiene 57.000
     de texto limpio: se tiraba el 56% SIN MIRARLO. Asi se perdio el certamen Mariana
     de Carvajal, que cae en el caracter 39.110. Cabe entero de sobra en el contexto. */
  let textoLimpio = limpiarHTML(texto, base).substring(0, 120000);

  /* EL RECUENTO DE ENLACES SE HACE SOBRE EL TEXTO COMPLETO, ANTES DE RECORTAR, y el
     orden no es un detalle: esta cifra es el chivato de raspado roto (fuentesMudas), y
     el recorte le quita justamente los enlaces de los concursos que van bien. Medirla
     despues haria que el guard saltara mas cuanto mejor funcionase el ahorro, que es
     exactamente al reves de lo que tiene que hacer. */
  const enlacesVisibles = (textoLimpio.match(/\[https?:\/\//g) || []).length;
  console.log('Texto limpio de ' + fuente + ': ' + textoLimpio.length + ' chars, ' +
              enlacesVisibles + ' enlaces visibles');

  if (Array.isArray(urlsConocidas) && urlsConocidas.length) {
    const antes = textoLimpio.length;
    const r = recortarConocidos(textoLimpio, urlsConocidas);
    textoLimpio = r.texto;
    if (r.quitados) {
      console.log('Recorte en ' + fuente + ': fuera ' + r.quitados + ' concursos ya publicados · ' +
                  antes + ' -> ' + textoLimpio.length + ' chars (' +
                  Math.round(100 * textoLimpio.length / antes) + ' %) · ' +
                  (textoLimpio.match(/\[https?:\/\//g) || []).length + ' enlaces van al modelo');
    }
  }

  if (textoLimpio.length < 100) {
    console.warn('Texto demasiado corto, saltando ' + fuente);
    return { respuesta: '[]', enlacesVisibles };
  }

  /* El tope de 15 por fuente era el que mas convocatorias se comia: escritores.org
     publica cientos y la IA devolvia solo las 15 mas cercanas, que a 14/08/2026 no
     pasaban del 30/08. Por eso quedaban fuera el Perez-Taybili (31/08) y LuchaLibro
     (04/09), aun estando los dos dentro del plazo que el filtro si acepta. */
  const aviso = insistir
    ? 'ATENCION: en un intento anterior devolviste los concursos sin su "url" aunque el texto trae los enlaces. Esta vez copia el [URL] de cada concurso que lo tenga. '
    : '';

  /* EL AHORRO. Se le da la lista de lo que ya tenemos publicado y se le pide que no lo
     repita. Cuesta entrada (unos 20 tokens por URL, o sea centimos) y ahorra salida, que
     es lo que vale 5 veces mas. Si el modelo lo ignora, la fusion de mas abajo deduplica
     y no pasa nada: por eso esto es una optimizacion y no un punto de rotura. */
  const yaTenemos = Array.isArray(urlsConocidas) && urlsConocidas.length
    ? 'YA TENEMOS PUBLICADOS los concursos cuyas URLs se listan al final de este mensaje bajo "URLS YA PUBLICADAS". NO los incluyas en tu respuesta: devuelve UNICAMENTE los concursos cuya URL no aparezca en esa lista, y los que no tengan URL. Si todos los concursos del texto ya estan en la lista, devuelve exactamente: []. '
    : '';
  const prompt = aviso + yaTenemos + 'Analiza este texto de una web de concursos literarios espanoles. Extrae TODOS los concursos que encuentres, hasta un maximo de 150, con fecha limite entre hoy (' + hoy + ') y ' + fechaLimite + '. Si no hay fecha clara incluye el concurso con fecha_limite vacia. IMPORTANTE: incluye SOLO concursos LITERARIOS (poesia, relato, cuento, novela, teatro, ensayo, microrrelato, literatura infantil o juvenil). NO incluyas premios de pintura, fotografia, comic, musica, cine ni artes plasticas aunque aparezcan en el mismo listado. En "pais" indica el pais del organizador deducido del texto (nombre de la entidad, ciudad, moneda del premio): "Espana" si es de Espana o no hay indicios en contra, o el nombre del pais si es de Hispanoamerica u otro. En el texto, cada enlace aparece como "texto del enlace [URL]". Si junto al concurso (en su titulo, o en un "bases" o "mas informacion") hay un [URL], copia esa URL SIN los corchetes en "url": es obligatorio siempre que exista. No inventes URLs: si junto al concurso no hay ningun [URL], deja "url" vacia.Devuelve SOLO array JSON sin texto adicional ni marcadores de codigo. Ejemplo: [{"titulo":"nombre","organizacion":"entidad","categoria":"Poesia|Relato corto|Novela|Infantil|Teatro|Otro","premio":"dotacion","fecha_limite":"DD/MM/YYYY o vacia","descripcion":"descripcion breve max 100 caracteres","url":"url o vacia","pais":"Espana u otro pais","nuevo":false}] Si no hay ninguno devuelve solo: []\n\n' + textoLimpio +
    (yaTenemos ? '\n\nURLS YA PUBLICADAS (no devuelvas estos concursos):\n' + urlsConocidas.join('\n') : '');

  /* max_tokens estaba en 8.000 y ESA ERA LA CAUSA de que el listado se quedara en 9
     concursos. Se piden hasta 60 con nueve campos cada uno: eso son unos 9.000 tokens de
     respuesta, o sea que la respuesta se cortaba a mitad, el array se quedaba sin cerrar
     y mas abajo se descartaba la fuente ENTERA. Cuantos mas concursos encontraba, mas
     probable era que fallase. Se subio a 16.000, y al empezar a incluir tambien los
     enlaces la respuesta volvio a cortarse (el rescate salvo 121 de los concursos, que
     para eso esta), asi que 24.000.
     EL 17 Y EL 18/09 VOLVIO A CORTARSE, los dos dias exactos en 24.000 tokens de salida:
     la fuente crecio de 70 concursos a 136 y el tope se quedo corto otra vez. Lo que se
     pierde con un corte son los concursos del FINAL del texto de la fuente, que no son
     los mas lejanos en fecha (el texto no viene ordenado), asi que se caen convocatorias
     en plazo sin que nada lo diga salvo el AVISO del log.
     MEDIDO el mismo dia al quitar el tope: la fuente daba 177 concursos y 31.207 tokens,
     o sea que el corte se estaba comiendo 36 convocatorias en plazo, un 20 % del listado.
     Y crece deprisa (70 el 16/09, 136 el 17, 177 el 18), asi que 36.000 se quedaria corto
     en una semana: se pone 48.000, que es lo que cabe en el timeout de esta misma funcion.
     Subir el tope NO encarece por si solo: solo se paga lo que el modelo escriba. */
  const body = Buffer.from(JSON.stringify({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 48000,
    messages: [{ role: 'user', content: prompt }]
  }), 'utf8');

  const result = await httpsPost('api.anthropic.com', '/v1/messages', {
    'Content-Type': 'application/json',
    'x-api-key': ANTHROPIC_KEY,
    'anthropic-version': '2023-06-01',
  }, body);

  if (result.error) throw new Error(JSON.stringify(result.error));

  /* El uso REAL, no una estimacion. Sin esto no se puede decidir si merece la pena
     enriquecer las fichas: el coste se adivinaba. */
  const u = result.usage || {};
  gasto.entrada      += u.input_tokens  || 0;
  gasto.salida       += u.output_tokens || 0;
  gasto.cacheLeida   += u.cache_read_input_tokens     || 0;
  gasto.cacheEscrita += u.cache_creation_input_tokens || 0;
  gasto.llamadas     += 1;
  console.log('Gasto de ' + fuente + ': ' + (u.input_tokens || 0) + ' tokens de entrada, ' +
              (u.output_tokens || 0) + ' de salida');

  const respuesta = result.content[0].text;
  /* Si la respuesta se corta por el tope, el modelo lo dice en stop_reason. Antes no se
     miraba, asi que un truncado se veia igual que "no hay concursos": en silencio. */
  if (result.stop_reason === 'max_tokens') {
    console.warn('AVISO: la respuesta de ' + fuente + ' se ha CORTADO por max_tokens. ' +
                 'Se rescatara lo que haya llegado entero, pero conviene subir el tope.');
  }
  console.log('Respuesta IA: ' + respuesta.substring(0, 300));
  return { respuesta, enlacesVisibles };
}

function diasHasta(fechaStr) {
  if (!fechaStr) return 30;
  const parts = fechaStr.split('/');
  if (parts.length !== 3) return 30;
  return Math.ceil((new Date(parts[2], parts[1]-1, parts[0]) - new Date()) / 86400000);
}

/* UN CONCURSO ESTA EN PLAZO SI NO HA VENCIDO. La ventana de 90 dias solo se aplica a
   los RASTREADOS, para no llenar la web de convocatorias lejanas; los fijos se publican
   siempre, porque alguien ha pedido expresamente que salgan. Nacio del I Concurso de
   Relatos con IA (cierra el 15/01/2027, a 116 dias): metido a mano, no habria salido
   hasta el 17/10 y nadie se habria enterado de por que. */
function enPlazo(c) {
  const d = diasHasta(c.fecha_limite);
  return d > 0 && (c.fijo === true || d <= VENTANA_DIAS);
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* El bloque de la pagina de relato corto. El marcado es LETRA POR LETRA el mismo que
   pinta el <script> de esa pagina, para que lo que ve Google y lo que ve el visitante
   sean lo mismo. Si se cambia alli, hay que cambiarlo aqui. */
function buildRelatoHTML(arr) {
  return arr.map(c =>
    '<div class="concurso-item" style="border:1px solid #e2d9c8;border-radius:8px;padding:1rem 1.2rem;margin-bottom:.9rem;background:#fff">' +
    '<div style="font-weight:700;font-size:1rem;line-height:1.4;margin-bottom:.35rem">' + escapeHtml(c.titulo) + '</div>' +
    '<div style="font-size:.85rem;color:#6b5d4a;margin-bottom:.4rem">&#127942; ' + escapeHtml(c.premio || '—') +
    ' &nbsp;·&nbsp; &#128197; Cierre: ' + escapeHtml(c.fecha_limite || 'Consultar bases') +
    ' &nbsp;·&nbsp; ' + escapeHtml(c.organizacion || '') + '</div>' +
    '<p style="font-size:.88rem;margin:0;line-height:1.6">' + escapeHtml(c.descripcion || '') + '</p></div>'
  ).join('');
}

function buildStaticCardsHTML(arr) {
  return arr.map(c => {
    const cat = escapeHtml(c.categoria || 'Otro');
    const premio = escapeHtml(c.premio || 'Sin especificar');
    const fecha = c.fecha_limite ? ('Hasta ' + escapeHtml(c.fecha_limite)) : '';
    return '<div class="card"><div class="card-meta"><span class="card-cat">' + cat + '</span></div><h3 class="card-title">' + escapeHtml(c.titulo) + '</h3><div class="card-org">' + escapeHtml(c.organizacion || '') + '</div><div class="card-footer"><span class="card-premio">' + premio + '</span><span class="card-fecha">' + fecha + '</span></div></div>';
  }).join('');
}

/* PUBLICIDAD (tarifas y condiciones en _PUBLICIDAD.md). El bloque destacado NO puede
   escribirse a mano en index.html: este script reescribe el fichero entero cada dia a
   las 06:00 y se lo llevaria por delante. Vive en publicidad.json y CADUCA SOLO al
   pasar su fecha "hasta", igual que los concursos fijos, para que no siga publicado un
   anuncio ya vencido. Si algo falta o no cuadra, no se publica nada: mas vale hueco
   que un anuncio a medias. */
function leerPublicidad() {
  let p;
  try {
    p = JSON.parse(fs.readFileSync('publicidad.json', 'utf8'));
  } catch (e) {
    console.warn('Sin publicidad (' + e.message + ')');
    return null;
  }
  if (!p || p.activo !== true) { console.log('Publicidad: sin anunciante activo'); return null; }
  if (!p.titulo || !p.url) { console.warn('Publicidad ACTIVA pero le falta titulo o url: no se publica'); return null; }
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(String(p.hasta || ''))) {
    console.warn('Publicidad ACTIVA sin fecha "hasta" valida (DD/MM/AAAA): no se publica');
    return null;
  }
  const dias = diasHasta(p.hasta);
  if (dias <= 0) { console.log('Publicidad caducada el ' + p.hasta + ': no se publica'); return null; }
  console.log('Publicidad activa: ' + p.titulo + ' (quedan ' + dias + ' dias)');
  return p;
}

/* El rotulo "Publicidad" y el rel="sponsored nofollow noopener" NO son opcionales:
   el primero lo exige la LSSI-CE art. 20 y el segundo evita que Google lo lea como
   venta de enlaces, que penaliza la web entera. Ver _PUBLICIDAD.md, punto 4. */
function buildPublicidadHTML(p) {
  const url = escapeHtml(p.url);
  const img = p.imagen
    ? '<img class="publi-img" src="' + escapeHtml(p.imagen) + '" alt="' + escapeHtml(p.alt || p.titulo) + '" loading="lazy">'
    : '';
  const meta = [p.dotacion ? '<strong>' + escapeHtml(p.dotacion) + '</strong>' : '', escapeHtml(p.plazo || '')]
    .filter(Boolean).join(' &middot; ');
  return '<aside class="publi">' +
    '<span class="publi-label">Publicidad</span>' +
    '<a class="publi-in" href="' + url + '" rel="sponsored nofollow noopener" target="_blank">' +
    img +
    '<span class="publi-txt">' +
    '<span class="publi-tit">' + escapeHtml(p.titulo) + '</span>' +
    (p.organizacion ? '<span class="publi-org">' + escapeHtml(p.organizacion) + '</span>' : '') +
    (p.descripcion ? '<span class="publi-desc">' + escapeHtml(p.descripcion) + '</span>' : '') +
    (meta ? '<span class="publi-meta">' + meta + '</span>' : '') +
    '<span class="publi-cta">' + escapeHtml(p.cta || 'Ver las bases') + '</span>' +
    '</span></a></aside>';
}

/* LA CITA DE LAS FUENTES (21/12/2026). escritores.org pide que se cite la fuente, y el
   aviso legal de la BDNS exige citar a la IGAE y la fecha de actualizacion. El texto vive
   en el HTML entre FUENTES-START/END (fuera de los bloques que se reescriben), y aqui
   solo se pone al dia la fecha. Si alguien borra los marcadores, se avisa en el log. */
function fechaHoyES() {
  return new Date().toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function actualizarFuentes(html, archivo) {
  const rx = /(<!-- FUENTES-START -->[\s\S]*?Listado actualizado el )\d{2}\/\d{2}\/\d{4}/;
  if (!rx.test(html)) { console.warn('AVISO: ' + archivo + ' no tiene la cita de fuentes (FUENTES-START): hay que reponerla'); return html; }
  return html.replace(rx, '$1' + fechaHoyES());
}

async function main() {
  console.log('Iniciando busqueda de concursos...');
  if (!ANTHROPIC_KEY) { console.error('ANTHROPIC_KEY no configurado'); process.exit(1); }

  /* "base" tiene que ser la MISMA URL que descarga el workflow en el paso
     "Descargar paginas de concursos" (.github/workflows/actualizar-concursos.yml).
     Es contra lo que se resuelven los enlaces relativos de cada listado: si aqui se
     pone otra cosa, los enlaces salen apuntando a donde no es. */
  const fuentes = [
    { archivo: '/tmp/fuente1.html', nombre: 'escritores.org',
      base: 'https://www.escritores.org/concursos/concursos-1/concursos-literarios' },
    { archivo: '/tmp/fuente2.html', nombre: 'guiadeconcursos.com',
      base: 'https://www.guiadeconcursos.com/' },
  ];

  /* El listado de ayer y el modo del dia. Se lee ANTES del bucle porque decide que se
     le pide al modelo. Si el fichero no existe o no se entiende, se va a barrido
     completo: fallar al lado seguro es reprocesar de mas, nunca de menos. */
  let anteriorPublicado = null;
  try {
    const raw = JSON.parse(fs.readFileSync('concursos.json', 'utf8'));
    if (Array.isArray(raw)) anteriorPublicado = raw;
    else console.warn('concursos.json no es un array: se hace barrido completo');
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('No se ha podido leer concursos.json (' + e.message + '): barrido completo');
  }
  const modo = esBarridoCompleto(anteriorPublicado);
  /* Solo se conservan los que siguen EN PLAZO: lo caducado no se arrastra ni se le
     manda al modelo como "ya publicado", porque entonces no volveria a salir nunca. */
  const conocidos = (!modo.si && anteriorPublicado)
    ? anteriorPublicado.filter(enPlazo)
    : [];
  const lejanos = !modo.si ? leerLejanos() : [];
  const guardados = conocidos.concat(lejanos);
  const urlsConocidas = [...new Set(guardados.map(c => urlValida(c.url)).filter(Boolean))];
  console.log('MODO: ' + (modo.si ? 'BARRIDO COMPLETO' : 'INCREMENTAL') + ' (' + modo.motivo + ')' +
              (modo.si ? '' : ' · se conservan ' + conocidos.length + ' concursos en plazo y se le ocultan al modelo ' +
                               urlsConocidas.length + ' URLs' +
                               (lejanos.length ? ' (incluidos ' + lejanos.length + ' lejanos guardados)' : '')));

  let todos = [];
  /* Cuantos ha dado cada fuente. Es lo que permite distinguir "hoy hay menos
     concursos" de "una fuente se ha caido", que es la diferencia entre publicar y
     no publicar. */
  const porFuente = {};
  /* EL CHIVATO QUE HACE FALTA EN INCREMENTAL. En barrido completo, un raspado roto se
     ve solo: la fuente devuelve cero concursos y el guard de publicacion salta. En
     incremental NO, porque cero concursos nuevos es lo normal un martes cualquiera y el
     listado sigue lleno con los conservados: la web se quedaria congelada en silencio
     hasta el lunes. Los ENLACES VISIBLES no dependen del modelo —se cuentan sobre el
     texto ya limpio—, asi que sirven para distinguir 'hoy no hay nada nuevo' de 'esta
     fuente ha dejado de leerse'. */
  const enlacesPorFuente = {};
  /* LA BDNS VA PRIMERO (21/12/2026, ver scripts/lib/bdns.js). No usa el modelo, asi que
     no cuesta tokens, y va antes que las fuentes con IA para que un dia lento de estas no
     la deje sin tiempo bajo el tope global. Se queda con un minuto como mucho: lo que no
     quepa se pide al dia siguiente. Un fallo aqui no para nada: las otras fuentes siguen. */
  let deBdns = [];
  porFuente['bdns'] = 0;
  try {
    let vistos = {};
    try { vistos = JSON.parse(fs.readFileSync('bdns-vistos.json', 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') console.warn('No se ha podido leer bdns-vistos.json (' + e.message + '): se empieza de cero'); }
    deBdns = await buscarBDNS({ vistos, limiteMs: 60000 });
    fs.writeFileSync('bdns-vistos.json', JSON.stringify(podarVistos(vistos)), 'utf8');
    porFuente['bdns'] = deBdns.length;
  } catch (e) {
    console.error('Error con la BDNS: ' + e.message);
  }

  for (const f of fuentes) {
    porFuente[f.nombre] = 0;
    try {
      const html = fs.readFileSync(f.archivo, 'utf8');
      console.log('Leido ' + f.nombre + ': ' + html.length + ' bytes');
      const { respuesta, enlacesVisibles } = await llamarIA(html, f.nombre, f.base, false, urlsConocidas);
      enlacesPorFuente[f.nombre] = enlacesVisibles;
      let concursos = extraerJSON(respuesta, f.nombre);
      if (concursos === null) { console.warn('Sin JSON para ' + f.nombre); continue; }
      /* Se normaliza aqui, fuente a fuente, para poder decir en el log cuantos traen
         enlace. Es la cifra que hay que vigilar: si una fuente da 40 concursos y 0
         enlaces, algo se ha roto en esa fuente aunque el listado siga saliendo lleno. */
      concursos.forEach(c => { c.url = urlValida(c.url); });
      let conEnlace = concursos.filter(c => c.url).length;
      console.log('Encontrados en ' + f.nombre + ': ' + concursos.length +
                  ' (' + conEnlace + ' con enlace a las bases)');
      /* Un segundo intento, y solo uno (ver faltanEnlaces). Va en su propio try: si el
         reintento falla, se publica lo del primero en vez de perder la fuente entera.
         El tiempo cabe: escritores.org tarda ~90 s y el tope global es de 540. */
      if (faltanEnlaces(concursos.length, conEnlace, enlacesVisibles)) {
        console.warn('AVISO: ' + f.nombre + ' trae ' + enlacesVisibles + ' enlaces y el modelo ha usado ' +
                     conEnlace + ' en ' + concursos.length + ' concursos. Se repite la llamada una vez.');
        try {
          const otra = await llamarIA(html, f.nombre, f.base, true, urlsConocidas);
          const segunda = extraerJSON(otra.respuesta, f.nombre);
          if (segunda) {
            segunda.forEach(c => { c.url = urlValida(c.url); });
            const conEnlace2 = segunda.filter(c => c.url).length;
            console.log('Segundo intento en ' + f.nombre + ': ' + segunda.length +
                        ' (' + conEnlace2 + ' con enlace a las bases)');
            if (conEnlace2 > conEnlace) { concursos = segunda; conEnlace = conEnlace2; }
          }
        } catch (e) {
          console.error('El segundo intento con ' + f.nombre + ' ha fallado, se queda el primero: ' + e.message);
        }
      }
      porFuente[f.nombre] = concursos.length;
      todos = todos.concat(concursos);
    } catch(e) {
      console.error('Error con ' + f.nombre + ': ' + e.message);
    }
  }

  /* Los fijos van PRIMERO para que, si una convocatoria esta en los dos sitios, gane
     nuestra ficha revisada a mano y no la que saque la IA del listado ajeno. */
  /* Si una fuente ha dejado de leerse, en incremental hay que decirlo Y reprocesar todo:
     lo conservado seguiria publicandose y ocultaria el problema. Forzar el barrido
     completo cuesta una llamada cara ese dia y evita una web congelada varios. */
  /* Los de la BDNS que ya trae otra fuente se quitan aqui: el titulo es distinto y la
     fusion por titulo no los veria. Gana la otra fuente, que suele traer el premio
     concreto y no solo la dotacion total. */
  if (deBdns.length) {
    const otros = todos.concat(guardados.filter(g => g.origen !== 'bdns'));
    const propios = deBdns.filter(c => !yaEsta(c, otros));
    console.log('De la BDNS: ' + deBdns.length + ' en plazo, ' + (deBdns.length - propios.length) +
                ' ya los traia otra fuente, se añaden ' + propios.length);
    todos = todos.concat(propios);
  }

  const mudas = fuentesMudas(enlacesPorFuente);
  if (mudas.length) {
    console.warn('AVISO: estas fuentes traen menos de ' + MIN_ENLACES + ' enlaces visibles, ' +
                 'que es el sintoma de un raspado roto: ' + mudas.join(', ') +
                 '  (enlaces: ' + JSON.stringify(enlacesPorFuente) + ')');
    if (!modo.si) console.warn('Estando en modo incremental, eso dejaria la web congelada sin que se notase.');
  }

  const fijos = leerFijos();
  fijos.forEach(c => { c.url = urlValida(c.url); });
  /* Los conocidos van DESPUES de los fijos y ANTES de los nuevos: si una convocatoria
     esta en los tres sitios gana nuestra ficha revisada a mano, y entre la de ayer y la
     de hoy gana la de ayer, que es lo que mantiene el titulo estable. */
  const todosConFijos = fusionar(fijos, guardados, todos);
  console.log('Tras juntar fijos' + (conocidos.length ? ', conservados' : '') +
              ' y rastreados y quitar repetidos: ' + todosConFijos.length +
              ' (' + fijos.length + ' fijos + ' + conocidos.length + ' conservados + ' +
              (lejanos.length ? lejanos.length + ' lejanos guardados + ' : '') +
              todos.length + ' del rastreo de hoy)');
  if (!modo.si) {
    /* El dato que justifica todo esto, impreso cada dia para poder vigilarlo: cuantos de
       los que ha devuelto el modelo eran de verdad nuevos. Si esto sale alto y sostenido,
       es que el modelo esta ignorando la lista de URLs y conviene mirarlo. */
    const yaEstaban = new Set(guardados.map(c => claveURL(c.url)).filter(Boolean));
    const repetidos = todos.filter(c => { const k = claveURL(c.url); return k && yaEstaban.has(k); }).length;
    console.log('Del rastreo de hoy, ' + (todos.length - repetidos) + ' eran nuevos y ' +
                repetidos + ' ya los teniamos' +
                (repetidos > todos.length * 0.5 && todos.length >= 10
                  ? '  <-- AVISO: el modelo esta devolviendo lo que ya tenemos pese a la lista de URLs; el ahorro no se esta produciendo'
                  : ''));
  }

  /* Si el rastreo falla (la fuente cambia, la IA devuelve vacio), antes se salia sin
     escribir nada y la web se quedaba con lo del dia anterior. Ahora, si al menos hay
     fijos, se publica lo que haya: es preferible a no publicar. */
  if (!todosConFijos.length) { console.log('Sin concursos nuevos'); process.exit(0); }

  let filtrados = todosConFijos
    .filter(enPlazo)
    .sort((a,b) => diasHasta(a.fecha_limite) - diasHasta(b.fecha_limite));

  console.log('Validos en rango: ' + filtrados.length);
  const lejanosHoy = todosConFijos.filter(esLejano);
  const vencidos = todosConFijos.length - filtrados.length - lejanosHoy.length;
  console.log('Fuera de la web: ' + lejanosHoy.length + ' lejanos (plazo a mas de ' + VENTANA_DIAS +
              ' dias, guardados en ' + FICHERO_LEJANOS + ') y ' + vencidos + ' vencidos');
  try { fs.writeFileSync(FICHERO_LEJANOS, JSON.stringify(lejanosHoy), 'utf8'); }
  catch (e) { console.warn('No se ha podido guardar ' + FICHERO_LEJANOS + ': ' + e.message); }
  if (!filtrados.length) { console.log('Ninguno en rango'); process.exit(0); }

  /* EL GUARD QUE FALTABA. El de arriba solo salta si NO queda ninguno, y como los fijos
     nunca fallan, nunca saltaba: se publicaban 9 concursos con toda normalidad mientras
     la fuente grande llevaba dias cayendose. Entre el 25/08 y el 05/09 el listado salto
     entre 74 y 8 sin que nadie lo notara. Una caida asi casi siempre es un raspado roto,
     no que se hayan acabado los concursos de Espana, asi que se avisa. */
  /* EL GUARD, AHORA CON FRENO. Antes solo AVISABA en el log, y el log de una Action
     que nadie abre no lo lee nadie: entre el 24/08 y el 09/09, OCHO de veintiun dias
     la portada se publico con 8-10 concursos porque una fuente se habia caido. Google
     veia una portada que perdia el 90 % de su contenido un dia si y otro no.

     La regla: si una fuente se ha caido (cero concursos) Y ademas el listado cae por
     debajo del 60 % de lo que habia ayer, NO SE PUBLICA. Se deja lo del dia anterior,
     que son concursos que siguen abiertos, y se sale con codigo 0 para no llenar de
     rojo el historial por algo que se arregla solo mañana.

     Se exigen las DOS condiciones a proposito. Solo con la caida se bloquearia un dia
     en que de verdad venzan muchas convocatorias a la vez, y el bloqueo se quedaria
     puesto para siempre; atandolo a que una fuente haya fallado, en cuanto la fuente
     vuelve, se publica. */
  try {
    const anterior = JSON.parse(fs.readFileSync('concursos.json', 'utf8'));
    const veredicto = decidirPublicacion(anterior, filtrados.length, porFuente);
    if (veredicto.bloquear) {
      console.warn('==================================================================');
      console.warn('NO SE PUBLICA LO RASTREADO HOY: ' + veredicto.motivo + '.');
      console.warn('Recuento por fuente: ' + JSON.stringify(porFuente));
      /* PERO EL LISTADO DE AYER SE PODA. Conservarlo tal cual solo esta bien un dia:
         el 18/09 la clave de la API se quedo sin cuota hasta el 1 de octubre, o sea
         trece dias sin rastreo, y en trece dias vencen convocatorias. Sin esto, la web
         seguiria anunciando concursos con el plazo cerrado, que es peor que publicar de
         menos. Aqui NO se inventa nada ni se llama al modelo: se vuelve a publicar lo
         que ya habia quitando lo que ha caducado, con el mismo filtro de ventana. */
      const vigentes = anterior
        .filter(enPlazo)
        .sort((a,b) => diasHasta(a.fecha_limite) - diasHasta(b.fecha_limite));
      if (!vigentes.length) {
        console.warn('El listado de ayer se queda sin nada en plazo: no se toca la web.');
        console.log('Gasto de esta ejecucion: ' + gasto.entrada + ' tokens de entrada, ' +
                    gasto.salida + ' de salida, ' + dolares().toFixed(4) + ' $');
        process.exit(0);
      }
      if (vigentes.length === anterior.length) {
        console.warn('Ninguno del listado de ayer ha vencido: se deja la web como estaba.');
        console.log('Gasto de esta ejecucion: ' + gasto.entrada + ' tokens de entrada, ' +
                    gasto.salida + ' de salida, ' + dolares().toFixed(4) + ' $');
        process.exit(0);
      }
      console.warn('Se republica el listado de ayer sin los vencidos: ' + anterior.length +
                   ' pasan a ' + vigentes.length + '.');
      console.warn('==================================================================');
      filtrados = vigentes;
    } else
    if (veredicto.motivo !== 'sin desplome') console.warn('AVISO: ' + veredicto.motivo);
  } catch (e) {
    /* La primera vez no hay fichero previo y eso no es un fallo, pero callar CUALQUIER
       error aqui dentro si lo seria: desde el 18/09 este bloque tambien decide la poda
       de vencidos, y un fallo suyo dejaria la web publicando concursos cerrados sin que
       nadie lo supiera. */
    if (e.code !== 'ENOENT') console.error('Aviso al decidir la publicacion: ' + e.message);
  }

  let html_file = fs.readFileSync('index.html', 'utf8');
  const concursosJS = 'const CONCURSOS_BASE = ' + JSON.stringify(filtrados) + ';';
  const regex = /const CONCURSOS_BASE = \[[\s\S]*?\];/;
  if (!regex.test(html_file)) { console.error('No se encontro CONCURSOS_BASE'); process.exit(1); }

  const htmlConDatos = html_file.replace(regex, concursosJS);

  const staticRegex = /<!-- CONCURSOS-STATIC-START -->[\s\S]*?<!-- CONCURSOS-STATIC-END -->/;
  let htmlFinal = htmlConDatos;
  if (staticRegex.test(htmlConDatos)) {
    const staticHTML = '<!-- CONCURSOS-STATIC-START -->' + buildStaticCardsHTML(filtrados) + '<!-- CONCURSOS-STATIC-END -->';
    htmlFinal = htmlConDatos.replace(staticRegex, staticHTML);
  } else {
    console.warn('No se encontraron los marcadores CONCURSOS-STATIC-START/END; se omite la actualizacion del bloque estatico');
  }

  const publiRegex = /<!-- PUBLI-START -->[\s\S]*?<!-- PUBLI-END -->/;
  if (publiRegex.test(htmlFinal)) {
    const publi = leerPublicidad();
    htmlFinal = htmlFinal.replace(publiRegex, '<!-- PUBLI-START -->' + (publi ? buildPublicidadHTML(publi) : '') + '<!-- PUBLI-END -->');
  } else {
    console.warn('No se encontraron los marcadores PUBLI-START/END en index.html; se omite el bloque de publicidad');
  }

  htmlFinal = actualizarFuentes(htmlFinal, 'index.html');
  fs.writeFileSync('index.html', htmlFinal, 'utf8');

  /* LAS PAGINAS POR CATEGORIA. Servian su lista escrita a mano, y nadie la actualizaba:
     la de relato corto llego a mostrarle a Google TRES concursos ya vencidos, dos con fecha
     de julio, porque el JavaScript los sustituia solo para el visitante. Como el dato ya
     esta calculado para la portada, escribir estas paginas no cuesta ni un token mas.

     Anadir una categoria nueva es anadir una linea a esta tabla y poner los marcadores en
     el HTML. El filtro es por SUBCADENA a proposito: 'relato' recoge «Relato corto» y
     «Microrrelato», y 'poes' recoge «Poesia» con y sin tilde y las categorias compuestas
     del tipo «Relato corto|Poesia». */
  const PAGINAS_CATEGORIA = [
    { archivo: 'concursos-relato-corto.html', marca: 'RELATO', contador: 'num-relato', filtro: '', test: esRelatoOCuento },
    { archivo: 'concursos-poesia.html',       marca: 'POESIA', contador: 'num-poesia',  filtro: 'poes'   },
    { archivo: 'concursos-novela.html',       marca: 'NOVELA', contador: 'num-novela',  filtro: 'novela' },
    { archivo: 'concursos-ensayo.html',       marca: 'ENSAYO', contador: 'num-ensayo',  filtro: 'ensayo' },
    { archivo: 'concursos-teatro.html',       marca: 'TEATRO', contador: 'num-teatro',  filtro: 'teatr'  },
    { archivo: 'concursos-microrrelatos.html', marca: 'MICRO', contador: 'num-micro', filtro: 'microrr' },
    { archivo: 'premios-poesia-joven.html',   marca: 'POESIAJOVEN', contador: 'num-poesia-joven', filtro: 'poes', test: esPoesiaJoven },
    { archivo: 'concursos-literarios-jovenes.html', marca: 'JOVENES', contador: 'num-jovenes', filtro: '', test: esParaJovenes },
    { archivo: 'concursos-cuentos-infantiles.html', marca: 'INFANTIL', contador: 'num-infantil', filtro: 'infantil' },
  ];
  for (const pg of PAGINAS_CATEGORIA) {
    try {
      let hp = fs.readFileSync(pg.archivo, 'utf8');
      const rx = new RegExp('<!-- ' + pg.marca + '-STATIC-START -->[\\s\\S]*?<!-- ' + pg.marca + '-STATIC-END -->');
      if (!rx.test(hp)) {
        console.warn('Sin marcadores ' + pg.marca + '-STATIC en ' + pg.archivo + ': se omite');
        continue;
      }
      const sel = filtrados.filter(c => String(c.categoria || '').toLowerCase().includes(pg.filtro) && (!pg.test || pg.test(c)));
      hp = hp.replace(rx, '<!-- ' + pg.marca + '-STATIC-START -->' + buildRelatoHTML(sel) + '<!-- ' + pg.marca + '-STATIC-END -->');
      hp = hp.replace(new RegExp('<span id="' + pg.contador + '">[^<]*</span>'),
                      '<span id="' + pg.contador + '">' + sel.length + '</span>');
      hp = actualizarFuentes(hp, pg.archivo);
      fs.writeFileSync(pg.archivo, hp, 'utf8');
      console.log(pg.archivo + ': ' + sel.length + ' convocatorias escritas en el HTML');
    } catch (e) {
      console.warn('No se ha podido actualizar ' + pg.archivo + ': ' + e.message);
    }
  }
  fs.writeFileSync('concursos.json', JSON.stringify(filtrados.length ? filtrados : JSON.parse(html_file.match(/const CONCURSOS_BASE = (\[[\s\S]*?\]);/)[1])), 'utf8');
  const totalConEnlace = filtrados.filter(c => c.url).length;
  console.log('Actualizado con ' + filtrados.length + ' concursos, ' + totalConEnlace +
              ' con enlace a las bases (' + Math.round(totalConEnlace / filtrados.length * 100) + ' %):');
  console.log('---');
  console.log('GASTO DE ESTA EJECUCION: ' + gasto.llamadas + ' llamadas · ' +
              gasto.entrada + ' tokens de entrada · ' + gasto.salida + ' de salida · ' +
              dolares().toFixed(4) + ' $  (a ' + (dolares() * 30).toFixed(2) + ' $/mes a este ritmo)');
  console.log('Recuento por fuente: ' + JSON.stringify(porFuente));
  console.log('---');
  filtrados.forEach(c => console.log('  - ' + c.titulo + ' (' + c.fecha_limite + ')'));
}

/* RELATO CORTO: el modelo devuelve a veces la categoria «Cuento» (9 concursos el 22/10/2026)
   aunque el prompt no la ofrece, y el filtro por la subcadena 'relato' los dejaba fuera de la
   pagina de relato corto. Cuento y relato son lo mismo para quien busca, asi que van juntos. */
function esRelatoOCuento(c) {
  return /relato|cuento|microrr/i.test(String(c.categoria || ''));
}

/* Poesia JOVEN: el limite de edad solo viene en el titulo o en la descripcion, nunca en un
   campo propio. Se busca «joven» o un tope de edad por ARRIBA (menores de 30, de 18 a 35,
   nacidos a partir de...). «Mayores de 18» no cuenta: eso lo pide casi cualquier concurso.
   Y «de 18 a 25 años» tampoco: en el Michele Leoni era una CUOTA reducida, no un limite. */
function esPoesiaJoven(c) {
  const t = (String(c.titulo || '') + ' ' + String(c.descripcion || '')).toLowerCase();
  return /\bj[oó]ven(es)?\b/.test(t) ||
         /menores de (2\d|3\d|40) a[nñ]os/.test(t) ||
         /nacid[oa]s a partir/.test(t);
}

/* JOVENES, de cualquier genero: lo de poesia joven mas los rangos de edad con tope por
   arriba («de 14 a 39 años», el Premio Espasa de novela juvenil del 24/10/2026, que el
   filtro de poesia dejaba fuera) y los concursos para estudiantes. El rango no cuenta si
   va justo detras de un precio: en el Michele Leoni «10 € de 18 a 25 años» era una cuota. */
function esParaJovenes(c) {
  if (esPoesiaJoven(c)) return true;
  const t = (String(c.titulo || '') + ' ' + String(c.descripcion || '')).toLowerCase();
  const rx = /(?:de|entre|desde) (\d{1,2}) (?:a|y|hasta) (\d{1,2}) a[nñ]os/g;
  let m;
  while ((m = rx.exec(t))) {
    const antes = t.slice(Math.max(0, m.index - 12), m.index);
    if (+m[2] <= 40 && !/€|euros?|cuota/.test(antes)) return true;
  }
  return /estudiantes de (universidad|universidades|bachillerato|eso|secundaria|primaria|educaci[oó]n)/.test(t) ||
         /\balumn[oa]s\b/.test(t) || /\bescolar(es)?\b/.test(t) || /concurso juvenil/.test(t);
}

if (typeof module !== 'undefined') module.exports = { decidirPublicacion, buildRelatoHTML, escapeHtml, faltanEnlaces, urlValida,
                   esBarridoCompleto, claveURL, fusionar, fuentesMudas, MIN_ENLACES,
                   recortarConocidos, MIN_TEXTO_RECORTADO, esLejano, VENTANA_DIAS, esPoesiaJoven, esParaJovenes, esRelatoOCuento,
                   mismoConcurso };

/* Solo arranca si se ejecuta directamente, no si lo carga la prueba. */
if (require.main === module) {
  main().catch(e => { console.error('Error fatal: ' + e.message); process.exit(0); });
}
