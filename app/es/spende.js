// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '2.1', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Invitar a un café", `<p>¿Te gusta la app? Si quieres, invítame a un café por PayPal. Es voluntario, la app sigue siendo gratis y hace lo mismo con o sin café.</p><p>Dirección de PayPal:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Copiar dirección</button></p>${li(["Copiar dirección", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Abre PayPal")} y elige «Enviar dinero»`, "Pega la dirección e introduce el importe"])}<p>PayPal se abre fuera de la app. No es posible un recibo de donación.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Invitar a un café");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Café</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Copiado" : "Mantén pulsada la dirección"; }; }
INFO.mail = () => ["Enviar comentarios", `<p>¿Algo falla o tienes una idea? Escríbeme, si puedes en alemán o inglés. Para los errores me ayudan <b>lugar, hora</b> y mejor aún una captura de pantalla.</p><p><button class="btn" id="tm">Escribir un correo</button></p><p>O a mano a:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Copiar dirección</button></p><p><b>Cómo recibir la nueva versión:</b> ${native ? "Cuando se corrige algo, la app muestra arriba «Nueva versión disponible» al abrirse. Toca «Descargar». También puedes comprobarlo tú al final de la app." : "Cuando se corrige algo, la nueva versión llega sola al abrir la app con Internet. No tienes que hacer nada."}</p><p>En el correo la app solo añade su versión y el modelo de tu móvil. Puedes borrar ambos antes de enviar.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
