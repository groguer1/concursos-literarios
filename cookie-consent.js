/* Aviso de cookies de letrasespanolas.org [25/12/2026]
 *
 * Google Tag Manager (y con él Google Analytics) SOLO se carga desde aquí y solo si el
 * visitante pulsa «Aceptar». El <head> de cada página declara antes Consent Mode con todo
 * denegado, para que el código de AdSense tampoco use cookies de publicidad sin permiso.
 * No volver a pegar el fragmento de GTM en las páginas: cargaría Analytics sin preguntar.
 *
 * Para mostrar anuncios en Europa, Google exige además su propio aviso certificado, que se
 * activa en la consola de AdSense («Privacidad y mensajes»). Esto no lo sustituye.
 */
(function () {
  'use strict';
  var CLAVE = 'le_cookies_v1', DIAS = 180, GTM = 'GTM-NCS6BXJS', cargado = false;

  function leer() {
    try {
      var b = JSON.parse(localStorage.getItem(CLAVE));
      return b && b.ts && Date.now() - b.ts < DIAS * 864e5 ? b : null;
    } catch (e) { return null; }
  }
  function guardar(si) {
    try { localStorage.setItem(CLAVE, JSON.stringify({ acepta: si, ts: Date.now() })); } catch (e) {}
  }
  function permiso(si) {
    var v = si ? 'granted' : 'denied';
    window.dataLayer = window.dataLayer || [];
    (function () { window.dataLayer.push(arguments); })('consent', 'update',
      { ad_storage: v, analytics_storage: v, ad_user_data: v, ad_personalization: v });
  }
  function cargarAnalytics() {
    if (cargado) return;
    cargado = true;
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtm.js?id=' + GTM;
    document.head.appendChild(s);
  }
  function borrarAnalytics() {
    document.cookie.split(';').forEach(function (c) {
      var n = c.split('=')[0].trim();
      if (n.indexOf('_ga') !== 0) return;
      ['', ';domain=' + location.hostname, ';domain=.' + location.hostname].forEach(function (d) {
        document.cookie = n + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/' + d;
      });
    });
  }

  function css() {
    var s = document.createElement('style');
    s.textContent =
      '#le-ck{position:fixed;left:0;right:0;bottom:0;z-index:9990;background:#f5f2eb;color:#1a1a18;border-top:3px solid #c8392b;box-shadow:0 -6px 24px rgba(0,0,0,.16);padding:.95rem 1.25rem;font-family:"IBM Plex Sans",sans-serif;font-size:.9rem;line-height:1.55}' +
      '#le-ck .le-ck-in{max-width:1000px;margin:0 auto;display:flex;gap:1.25rem;align-items:center;flex-wrap:wrap}' +
      '#le-ck p{margin:0;flex:1 1 340px;color:#1a1a18}' +
      '#le-ck a{color:#c8392b;text-decoration:underline}' +
      '#le-ck .le-ck-bt{display:flex;gap:.6rem}' +
      '#le-ck button{flex:1;min-width:120px;min-height:44px;padding:.6rem 1.2rem;background:#1a1a18;color:#f5f2eb;border:1px solid #1a1a18;border-radius:0;font-family:inherit;font-size:.88rem;font-weight:500;cursor:pointer}' +
      '#le-ck button:hover{background:#3d3b37}' +
      '#le-ck button:focus-visible{outline:3px solid #c8392b;outline-offset:2px}' +
      '.le-ck-abrir{background:none;border:0;padding:0;font:inherit;color:inherit;text-decoration:underline;cursor:pointer}' +
      '@media(max-width:640px){#le-ck{padding:.8rem 1rem;font-size:.84rem}#le-ck .le-ck-in{flex-direction:column;align-items:stretch;gap:.7rem}#le-ck p{flex:0 1 auto}}';
    document.head.appendChild(s);
  }

  function aviso() {
    if (document.getElementById('le-ck')) return;
    var d = document.createElement('div');
    d.id = 'le-ck';
    d.setAttribute('role', 'region');
    d.setAttribute('aria-label', 'Aviso de cookies');
    d.innerHTML = '<div class="le-ck-in"><p>Usamos cookies de Google para contar las visitas y, si hay anuncios, ' +
      'para mostrarlos. Si las rechazas, la web funciona igual. <a href="/cookies.html">Más información</a></p>' +
      '<div class="le-ck-bt"><button type="button" data-ck="no">Rechazar</button>' +
      '<button type="button" data-ck="si">Aceptar</button></div></div>';
    document.body.appendChild(d);
    // El popup de la newsletter espera mientras exista esta marca.
    document.documentElement.setAttribute('data-cookies-abierto', '1');
    d.addEventListener('click', function (e) {
      var q = e.target.getAttribute('data-ck');
      if (!q) return;
      var si = q === 'si', recargar = !si && cargado;
      guardar(si);
      permiso(si);
      d.remove();
      document.documentElement.removeAttribute('data-cookies-abierto');
      if (si) cargarAnalytics();
      else { borrarAnalytics(); if (recargar) location.reload(); }
    });
  }

  // Enlace para cambiar de idea: junto a «Cookies» en el pie y en la página de cookies.
  function enlaces() {
    var pie = document.querySelector('footer a[href$="cookies.html"]');
    if (pie) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'le-ck-abrir'; b.textContent = 'Cambiar cookies';
      pie.insertAdjacentElement('afterend', b);
      pie.insertAdjacentText('afterend', ' · ');
    }
    document.querySelectorAll('.le-ck-abrir').forEach(function (x) { x.addEventListener('click', aviso); });
  }

  var previo = leer();
  if (previo) {
    permiso(previo.acepta);
    if (previo.acepta) cargarAnalytics(); else borrarAnalytics();
  } else borrarAnalytics();

  css();
  enlaces();
  if (!previo) aviso();
})();
