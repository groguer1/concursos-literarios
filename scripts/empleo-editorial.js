#!/usr/bin/env node
/**
 * Ofertas de empleo editorial de empleo-editorial.html. Se ejecuta a diario
 * (.github/workflows/empleo-editorial.yml). No usa ningún modelo: no cuesta nada.
 *
 * · Penguin Random House: se lee el buscador público de su portal, que robots.txt permite.
 * · Planeta: su lista solo responde a su propia web, así que las ofertas se apuntan a mano en
 *   scripts/empleo-planeta.json (al menos una vez por semana) y aquí solo se comprueba que cada
 *   una siga abierta. Su robots.txt pide 10 segundos entre peticiones y se respetan.
 * · LinkedIn e InfoJobs no se leen, y la lista de escritores.org no se copia.
 *
 * Si un portal falla por la red se conserva lo último leído, como mucho 7 días.
 */
const fs = require('fs');
const path = require('path');
const RAIZ = path.join(__dirname, '..');
const PAGINA = path.join(RAIZ, 'empleo-editorial.html');
const ESTADO = path.join(__dirname, 'empleo-estado.json');
const PLANETA = path.join(__dirname, 'empleo-planeta.json');
const PRH = 'https://jobsearch.createyourowncareer.com';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetrasEspanolas/1.0; +https://letrasespanolas.org/)' };
const HOY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
const DIAS_MAX = 7;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const dias = (f) => Math.round((Date.parse(HOY) - Date.parse(f)) / 864e5);

const des = (s) => s.replace(/&amp;/g, '&').replace(/&#0?39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const pedir = (url) => fetch(url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(30000) });

/** Una fila por oferta: título, lugar y enlace. */
function leerPenguin(html) {
  return html.split('class="data-row"').slice(1).map((f) => {
    const a = f.match(/<a href="([^"]+)" class="jobTitle-link">([\s\S]*?)<\/a>/);
    const l = f.match(/class="jobLocation">\s*([\s\S]*?)\s*<\/span>/);
    return a && l ? { url: PRH + des(a[1]), titulo: des(a[2]), lugar: des(l[1].replace(/<[^>]+>/g, ' ')) } : null;
  }).filter(Boolean);
}

/** España, y puestos del mundo del libro: fuera el almacén de Cerdanyola, la informática y la administración. */
function interesa(o) {
  if (!/,\s*Spain\s*$/.test(o.lugar)) return false;
  if (/Cerdanyola|Carrer de l'Or/i.test(o.lugar)) return false;
  return !/\bIT\b|\bdata\b|\bAI\b|engineer|ingenier|analyst|contable|administrativ|financ|n[óo]minas|almac[ée]n|log[íi]stic/i.test(o.titulo);
}

function grupo(t) {
  if (/pr[áa]cticas|becari/i.test(t)) return 'practicas';
  if (/market|comunicaci|brand|prensa|promoci|comercial|cuentas|redes|partnership/i.test(t)) return 'marketing';
  if (/dise[ñn]|producci|productor|audio|maquet|t[ée]cnica|gr[áa]fic/i.test(t)) return 'produccion';
  if (/editor|edici|editorial|correct|lector|traduc|redact/i.test(t)) return 'edicion';
  return 'otros';
}

const GRUPOS = [
  ['edicion', 'Edición y corrección'],
  ['practicas', 'Prácticas y becas'],
  ['produccion', 'Diseño, producción y audiolibros'],
  ['marketing', 'Marketing, comunicación y ventas'],
  ['otros', 'Otros puestos'],
];

function pintar(ofertas) {
  if (!ofertas.length) return '<p>Hoy no hay ofertas abiertas en los portales que revisamos. Vuelve en unos días.</p>';
  return GRUPOS.map(([k, nombre]) => {
    const os = ofertas.filter((o) => o.grupo === k);
    if (!os.length) return '';
    return `<h3>${nombre}</h3><ul class="ofertas">` + os.map((o) =>
      `<li><a href="${esc(o.url)}" target="_blank" rel="noopener nofollow">${esc(o.titulo)}</a>` +
      `<span class="of-datos">${esc(o.empresa)} · ${esc(o.ciudad)}${o.contrato ? ' · ' + esc(o.contrato) : ''}</span>` +
      (o.pide ? `<span class="of-pide">Pide: ${esc(o.pide)}.</span>` : '') + '</li>').join('') + '</ul>';
  }).join('');
}

function escribir(html, ofertas, hoy) {
  const cambia = (h, marca, texto) => {
    const re = new RegExp(`(<!-- ${marca}-START -->)[\\s\\S]*?(<!-- ${marca}-END -->)`);
    if (!re.test(h)) throw new Error(`Falta la marca ${marca} en la página`);
    return h.replace(re, (_, a, b) => a + texto + b);
  };
  let h = cambia(html, 'OFERTAS', pintar(ofertas));
  h = cambia(h, 'NUMERO', String(ofertas.length));
  return cambia(h, 'FECHA', hoy.split('-').reverse().join('/'));
}

async function main() {
  let estado = {};
  try { estado = JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch (e) { /* primera vez */ }

  // Penguin
  let prh = null;
  try {
    const todas = [];
    for (let i = 0; i < 6; i++) {
      const r = await pedir(`${PRH}/PRH_GRUPO/search/?q=&sortColumn=referencedate&sortDirection=desc&startrow=${i * 18}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const filas = leerPenguin(await r.text());
      todas.push(...filas);
      if (filas.length < 18) break;
      await espera(2000);
    }
    if (!todas.length) throw new Error('0 ofertas leídas: ha cambiado la web o el portal está vacío');
    const vistas = new Set();
    prh = todas.filter((o) => interesa(o) && !vistas.has(o.url) && vistas.add(o.url)).map((o) => ({
      titulo: o.titulo.replace(/^Prácticas\s*-\s*/i, 'Prácticas de ').replace(/^Temporal\s*-\s*/i, '').replace(/\s*-\s*Temporal$/i, ''),
      url: o.url, empresa: 'Penguin Random House', ciudad: o.lugar.split(',')[0],
      contrato: /temporal/i.test(o.titulo) ? 'Temporal' : '', grupo: grupo(o.titulo),
    }));
    estado.penguin = { fecha: HOY, ofertas: prh };
    console.log(`Penguin: ${todas.length} ofertas leídas, ${prh.length} de España y del sector`);
  } catch (e) {
    const g = estado.penguin;
    prh = g && dias(g.fecha) <= DIAS_MAX ? g.ofertas : [];
    console.log(`AVISO Penguin: ${e.message}. Se usan ${prh.length} de ${g ? g.fecha : 'nunca'}`);
  }

  // Planeta: solo se comprueba que las apuntadas a mano sigan abiertas
  const lista = JSON.parse(fs.readFileSync(PLANETA, 'utf8'));
  estado.planeta = estado.planeta || {};
  const planeta = [];
  for (const [i, o] of lista.ofertas.entries()) {
    if (i) await espera(10000);
    const url = `https://grupoplaneta.talentclue.com/es/node/${o.id}/4590`;
    let abierta = null;
    try {
      const r = await pedir(url);
      const t = await r.text();
      if (r.status === 403 || r.status === 404 || r.status === 410) abierta = false;
      else if (r.ok) abierta = /Inscr[íi]bete/.test(t) && r.url.includes(o.id);
    } catch (e) { /* fallo de red: no dice nada de la oferta */ }
    if (abierta) estado.planeta[o.id] = HOY;
    const ultima = estado.planeta[o.id] || lista.revisado;
    if (abierta === false) console.log(`Planeta: cerrada «${o.titulo}» (${o.id}), quitarla de empleo-planeta.json`);
    if (abierta || (abierta === null && dias(ultima) <= DIAS_MAX)) planeta.push({ ...o, url, empresa: 'Grupo Planeta' });
  }
  console.log(`Planeta: ${planeta.length} de ${lista.ofertas.length} siguen abiertas (lista revisada el ${lista.revisado})`);
  for (const id of Object.keys(estado.planeta)) if (!lista.ofertas.some((o) => o.id === id)) delete estado.planeta[id];

  fs.writeFileSync(PAGINA, escribir(fs.readFileSync(PAGINA, 'utf8'), [...planeta, ...prh], HOY));
  fs.writeFileSync(ESTADO, JSON.stringify(estado, null, 1) + '\n');
}

module.exports = { leerPenguin, interesa, grupo, pintar, escribir };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
