// Lista de libros de libros.html: qué entra, cómo se acumula y cómo se pinta.
// Desde el 29/12/2026 (David: «¿por qué los borramos?») los libros NO se borran: cada
// ejecución añade los nuevos a scripts/libros-historico.json y la página los enseña todos,
// primero los que están hoy en la lista de más vendidos de CEGAL y después los demás por meses.
const AWIN = 'https://www.awin1.com/cread.php?awinmid=21491&awinaffid=3033279&clickref=letras-libros&ued=';
const AMAZON_TAG = 'letrasespanol-21';
const MAX_ANTERIORES = 400; // tope de la página; el fichero los guarda todos
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

const sinAcentos = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// El ISBN sale del nombre de la portada de CEGAL (12 dígitos); el 13.º es de control.
function isbnDesdePortada(url) {
  const m = String(url || '').match(/(\d{12})\.(?:gif|jpg|jpeg|png)/i);
  if (!m) return null;
  let suma = 0;
  for (let i = 0; i < 12; i++) suma += (+m[1][i]) * (i % 2 ? 3 : 1);
  return m[1] + ((10 - (suma % 10)) % 10);
}

// Calendarios, evangelios del año, agendas y expositores no son libros de lectura.
const noEsLectura = l => /\b(evangelio|taco|calendario|agenda|surtido)\b/.test(sinAcentos(l.titulo));

function genero(g) {
  const s = sinAcentos(g);
  if (/comic|manga/.test(s)) return 'Cómic y manga';
  if (/ensayo|historia|biograf/.test(s)) return 'Ensayo';
  return { narrativa: 'Narrativa', poesia: 'Poesía', infantil: 'Infantil', teatro: 'Teatro' }[s] || 'Otros';
}

const claveTitulo = l => sinAcentos(l.titulo) + '|' + sinAcentos(l.autor).split(/\s*\/\s*/)[0].split(' ').pop();

// Añade la lista de hoy al histórico. Nunca borra. Un libro que ya estaba conserva su ficha
// (título, autor y género revisados a mano) y solo cambia la fecha y el puesto.
function fusionar(historico, deHoy, fecha) {
  const lista = historico.map(l => { const c = { ...l }; delete c.puesto; return c; });
  let puesto = 0, nuevos = 0;
  for (const l of deHoy) {
    const isbn = l.isbn || isbnDesdePortada(l.portada);
    if (!isbn || !l.titulo || noEsLectura(l)) continue;
    const ya = lista.find(x => x.isbn === isbn || claveTitulo(x) === claveTitulo(l));
    if (ya) { if (!ya.puesto) { ya.ultima = fecha; ya.puesto = ++puesto; } continue; }
    lista.push({ isbn, titulo: l.titulo, autor: String(l.autor || '').split(/\s*\/\s*/)[0], editorial: l.editorial || '',
      genero: genero(l.genero), portada: l.portada || '', primera: fecha, ultima: fecha, puesto: ++puesto });
    nuevos++;
  }
  return { lista, nuevos };
}

// Los dos botones son siempre de afiliado. Sin ficha resuelta, el de la librería va a su
// buscador con el ISBN, que devuelve el libro exacto (comprobado el 28/12/2026).
function tarjeta(l) {
  const destino = l.ficha || 'https://www.casadellibro.com/?query=' + l.isbn;
  const portada = l.sinPortada ? '' : l.portada;
  const busca = (l.titulo + ' ' + l.autor + ' ' + l.editorial).toLowerCase();
  return `<div class="book-card" data-genero="${esc(sinAcentos(l.genero))}" data-search="${esc(busca + ' ' + sinAcentos(busca))}">
${portada ? `<img class="book-cover" src="${esc(portada)}" alt="Portada de ${esc(l.titulo)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">` : ''}
<div class="book-cover-placeholder" style="${portada ? 'display:none' : ''}">${esc(l.titulo)}</div>
<div class="book-info">
<div class="book-title">${esc(l.titulo)}</div>
<div class="book-author">${esc(l.autor)}</div>
<div class="book-editorial">${esc(l.editorial)}</div>
<div class="book-genre">${esc(l.genero)}</div>
<a class="book-search-btn" href="${esc(AWIN + encodeURIComponent(destino))}" target="_blank" rel="sponsored nofollow noopener">📖 Comprar el libro</a>
<a class="book-search-btn book-amazon-btn" href="${esc('https://www.amazon.es/s?k=' + l.isbn + '&i=stripbooks&tag=' + AMAZON_TAG)}" target="_blank" rel="sponsored nofollow noopener">🛒 Ver en Amazon</a>
</div>
</div>`;
}

function bloque(lista) {
  const seccion = (titulo, libros) => `<section class="books-month">\n<h2 class="books-month-title">${titulo}</h2>\n<div class="books-grid">\n${libros.map(tarjeta).join('\n')}\n</div>\n</section>`;
  const hoy = lista.filter(l => l.puesto).sort((a, b) => a.puesto - b.puesto);
  const antes = lista.filter(l => !l.puesto)
    .sort((a, b) => b.ultima.localeCompare(a.ultima) || b.primera.localeCompare(a.primera)).slice(0, MAX_ANTERIORES);
  const partes = [seccion('Los más vendidos ahora', hoy)];
  for (const mes of [...new Set(antes.map(l => l.ultima.slice(0, 7)))]) {
    const [a, m] = mes.split('-');
    partes.push(seccion(`En la lista hasta ${MESES[m - 1]} de ${a}`, antes.filter(l => l.ultima.startsWith(mes))));
  }
  return partes.join('\n');
}

const INI = '<!-- LIBROS-INI -->', FIN = '<!-- LIBROS-FIN -->';
function pintar(html, lista) {
  const i = html.indexOf(INI), f = html.indexOf(FIN);
  if (i < 0 || f < i) throw new Error('libros.html no tiene las marcas LIBROS-INI / LIBROS-FIN');
  return html.slice(0, i + INI.length) + '\n' + bloque(lista) + '\n' + html.slice(f);
}

module.exports = { isbnDesdePortada, noEsLectura, genero, fusionar, bloque, pintar };
