const fs = require('fs');
const https = require('https');
const zlib = require('zlib');
const { isbnDesdePortada, fusionar, pintar } = require('./lib/libros-lista');
const HISTORICO = 'scripts/libros-historico.json';

const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;

// Guardian por si una peticion se queda colgada. Va con unref() a proposito: asi NO mantiene
// vivo el bucle de eventos cuando el trabajo ya esta hecho. Sin unref el proceso nunca
// terminaba solo y dependia de que este temporizador lo matara, que es lo que rompio el
// 21/08/2026 al subirlo de 180 s a 300 s sin tocar el timeout-minutes del workflow.
setTimeout(() => { console.log('Timeout global'); process.exit(0); }, 300000).unref();

function httpsPost(hostname, path, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname, port: 443, path, method: 'POST',
      headers: { ...headers, 'Content-Length': bodyBuf.length },
      timeout: 90000,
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

function limpiarHTML(texto) {
  return texto
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<img[^>]+src=["']([^"']+)["'][^>]*>/gi, ' [IMG:$1] ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#[0-9]+;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

async function llamarIA(texto) {
  const textoLimpio = limpiarHTML(texto).substring(0, 25000);
  console.log('Texto limpio: ' + textoLimpio.length + ' chars');

  if (textoLimpio.length < 100) {
    console.warn('Texto demasiado corto');
    return '[]';
  }

  const prompt = 'Analiza este texto de la lista de libros mas vendidos en librerias españolas. Extrae los 20 primeros libros de la lista, en su orden. Para cada libro busca la URL de imagen de portada que aparece como [IMG:url]. Devuelve SOLO array JSON sin texto adicional ni marcadores de codigo: [{"titulo":"titulo del libro","autor":"nombre autor","editorial":"nombre editorial","genero":"Narrativa|Poesia|Ensayo|Infantil|Teatro|Comic|Otro","portada":"url completa de la imagen o vacia"}] Si no encuentras ninguno devuelve solo: []\n\n' + textoLimpio;

  const body = Buffer.from(JSON.stringify({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 8000,
    messages: [{ role: 'user', content: prompt }]
  }), 'utf8');

  const result = await httpsPost('api.anthropic.com', '/v1/messages', {
    'Content-Type': 'application/json',
    'x-api-key': ANTHROPIC_KEY,
    'anthropic-version': '2023-06-01',
  }, body);

  if (result.error) throw new Error(JSON.stringify(result.error));

  /* LA SONDA DEL GASTO. Este bot llevaba desde que se escribio sin medir lo que cuesta:
     el de concursos si lo imprime y este no, asi que en cada repaso de cuentas habia que
     estimarlo, que es justo lo que la regla prohibe. Precios de Haiku 4.5 a 21/09/2026:
     1 $ por millon de tokens de entrada y 5 $ por millon de salida. Corre los dias 1, 11
     y 21, o sea 3 veces al mes. */
  const u = result.usage || {};
  const entrada = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  const salida = u.output_tokens || 0;
  const coste = entrada / 1e6 * 1 + salida / 1e6 * 5;
  console.log('GASTO DE ESTA EJECUCION: ' + entrada + ' tokens de entrada · ' + salida +
              ' de salida · ' + coste.toFixed(4) + ' $  (a ' + (coste * 3).toFixed(2) + ' $/mes a este ritmo)');
  if (salida >= 8000) console.log('AVISO: la respuesta ha llegado al tope de max_tokens; puede venir cortada');

  const respuesta = result.content[0].text;
  console.log('Respuesta IA: ' + respuesta.substring(0, 300));
  return respuesta;
}

// ─────────────────────────────────────────────────────────────────────────────
// ISBN → ficha de la librería
//
// El ISBN no viene en los datos de CEGAL, pero sí dentro de la URL de la portada:
// static.cegal.es/imagenes/marcadas/9788433/978843398083.gif → los 12 primeros
// dígitos del ISBN-13. El decimotercero es un dígito de control y se calcula.
//
// Y la ficha de la librería NO se puede construir solo con el ISBN: su URL lleva
// además un id interno (/libro-{slug}/{isbn}/{id}), y su buscador no resuelve por
// ISBN en /libros?q= (comprobado el 13/08: ignora el parámetro y devuelve la portada
// de la sección). La vía que sí funciona son sus sitemaps públicos de más vendidos,
// que traen la URL completa de cada ficha con el ISBN dentro. Son 39 ficheros .gz,
// unos 43 MB, y se leen en streaming quedándose solo con los ISBN que interesan.
// ─────────────────────────────────────────────────────────────────────────────

function httpsGet(url, comoTexto) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 60000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(httpsGet(res.headers.location, comoTexto));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const flujo = url.endsWith('.gz') ? res.pipe(zlib.createGunzip()) : res;
      const trozos = [];
      flujo.on('data', c => trozos.push(c));
      flujo.on('end', () => resolve(Buffer.concat(trozos).toString('utf8')));
      flujo.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

async function resolverFichas(isbnsBuscados) {
  const encontrados = new Map();
  if (!isbnsBuscados.size) return encontrados;
  const pendientes = new Set(isbnsBuscados);
  let indice;
  try {
    indice = await httpsGet('https://www.casadellibro.com/sitemap-cdl-libros-tematicas.xml');
  } catch (e) {
    console.log('No se pudo leer el indice de sitemaps (' + e.message + '); los botones se quedan como estaban');
    return encontrados;
  }
  const ficheros = [...indice.matchAll(/<loc>([^<]+\.xml\.gz)<\/loc>/g)].map(m => m[1]);
  console.log('Sitemaps de la libreria: ' + ficheros.length);

  for (const f of ficheros) {
    if (!pendientes.size) break;
    let xml;
    try { xml = await httpsGet(f); }
    catch (e) { console.log('  salto ' + f.split('/').pop() + ': ' + e.message); continue; }
    for (const m of xml.matchAll(/<loc>(https:\/\/www\.casadellibro\.com\/libro-[^<\/]+\/(\d{13})\/\d+)<\/loc>/g)) {
      if (pendientes.has(m[2]) && !encontrados.has(m[2])) {
        encontrados.set(m[2], m[1]);
        pendientes.delete(m[2]);
      }
    }
  }
  console.log('Fichas resueltas: ' + encontrados.size + ' de ' + isbnsBuscados.size);
  return encontrados;
}

async function main() {
  console.log('Iniciando busqueda de libros...');
  if (!ANTHROPIC_KEY) { console.error('ANTHROPIC_KEY no configurado'); process.exit(1); }

  let libros = [];
  try {
    const html = fs.readFileSync('/tmp/libros.html', 'utf8');
    console.log('Leido casadellibro: ' + html.length + ' bytes');
    const respuesta = await llamarIA(html);
    const inicio = respuesta.indexOf('[');
    const fin = respuesta.lastIndexOf(']');
    if (inicio === -1 || fin === -1) throw new Error('Sin JSON en respuesta');
    libros = JSON.parse(respuesta.substring(inicio, fin + 1));
    console.log('Encontrados: ' + libros.length + ' libros');
  } catch(e) {
    console.error('Error: ' + e.message);
    process.exit(0);
  }

  if (!libros.length) { console.log('Sin libros nuevos'); process.exit(0); }

  // Se añaden al histórico; nunca se borra ninguno.
  const historico = JSON.parse(fs.readFileSync(HISTORICO, 'utf8'));
  const { lista, nuevos } = fusionar(historico, libros, new Date().toISOString().slice(0, 10));
  if (lista.length < historico.length || !lista.some(l => l.puesto)) {
    console.error('La fusion no cuadra (' + historico.length + ' -> ' + lista.length + '): no se toca nada');
    process.exit(1);
  }
  await completarFichas(lista);
  await revisarPortadas(lista);

  const pagina = pintar(fs.readFileSync('libros.html', 'utf8'), lista);
  fs.writeFileSync(HISTORICO, JSON.stringify(lista, null, 1), 'utf8');
  fs.writeFileSync('libros.html', pagina, 'utf8');
  console.log('Libros en la pagina: ' + lista.length + ' (' + nuevos + ' nuevos)');
  process.exit(0);
}

// Busca la ficha en la librería solo de los que aún no la tienen. Si falla, el botón va a
// su buscador con el ISBN, que también es de afiliado.
async function completarFichas(lista) {
  const faltan = lista.filter(l => !l.ficha);
  try {
    const fichas = await resolverFichas(new Set(faltan.map(l => l.isbn)));
    faltan.forEach(l => { if (fichas.has(l.isbn)) l.ficha = fichas.get(l.isbn); });
  } catch (e) { console.log('Resolucion de fichas fallida: ' + e.message); }
}

// CEGAL sirve un dibujo genérico cuando aún no tiene la portada. En ese caso se enseña el
// título; `sinPortada` se vuelve a mirar en cada ejecución por si ya la han subido.
const PORTADA_GENERICA = '9d8c20e7b08c5f398d82cbd4f1a55d97';
async function revisarPortadas(lista) {
  const { createHash } = require('crypto');
  for (const l of lista.filter(l => l.portada && l.sinPortada !== false)) {
    try {
      const r = await fetch(l.portada, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      l.sinPortada = createHash('md5').update(Buffer.from(await r.arrayBuffer())).digest('hex') === PORTADA_GENERICA;
    } catch (e) { /* sin red: se queda como estaba y se repite la próxima vez */ }
  }
  console.log('Sin portada en CEGAL: ' + lista.filter(l => l.sinPortada).length);
}

// `node scripts/buscar-libros.js --pintar`: rehace la página desde el histórico, sin modelo ni gasto.
async function soloPintar() {
  const lista = JSON.parse(fs.readFileSync(HISTORICO, 'utf8'));
  await completarFichas(lista);
  await revisarPortadas(lista);
  fs.writeFileSync(HISTORICO, JSON.stringify(lista, null, 1), 'utf8');
  fs.writeFileSync('libros.html', pintar(fs.readFileSync('libros.html', 'utf8'), lista), 'utf8');
  console.log('Pintados ' + lista.length + ' libros, ' + lista.filter(l => l.ficha).length + ' con ficha');
  process.exit(0);
}

(process.argv.includes('--pintar') ? soloPintar() : main()).catch(e => { console.error('Error fatal: ' + e.message); process.exit(0); });
