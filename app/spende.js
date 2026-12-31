// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '3.1', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ['Kaffee ausgeben', `<p>Gefällt dir die App? Dann gib mir gern über PayPal einen Kaffee aus. Das ist freiwillig, die App bleibt kostenlos und kann mit oder ohne Kaffee dasselbe.</p><p>PayPal-Adresse:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Adresse kopieren</button></p>${li(['Adresse kopieren', `${ext('https://www.paypal.com/myaccount/transfer/homepage', 'PayPal öffnen')} und „Geld senden“ wählen`, 'Adresse einfügen und Betrag eingeben'])}<p>PayPal öffnet sich außerhalb der App. Eine Spendenquittung ist nicht möglich.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', 'Kaffee ausgeben');
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5"/></svg><span>Kaffee</span>'; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? 'Kopiert' : 'Bitte Adresse lange antippen'; }; }
INFO.mail = () => ['Feedback geben', `<p>Etwas stimmt nicht oder du hast eine Idee? Schreib mir. Bei Fehlern helfen mir <b>Ort, Uhrzeit</b> und am besten ein Bildschirmfoto.</p><p><button class="btn" id="tm">E-Mail schreiben</button></p><p>Oder von Hand an:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Adresse kopieren</button></p><p><b>So bekommst du die neue Version:</b> ${native ? 'Ist etwas behoben, zeigt die App beim Öffnen oben „Neue Version verfügbar“. Tippe dort auf „Herunterladen“. Selbst nachsehen kannst du unten in den Einstellungen.' : 'Ist etwas behoben, kommt die neue Version von selbst, sobald du die App mit Internet öffnest. Du musst nichts tun.'}</p><p>In die Mail trägt die App nur ihre Version und dein Handymodell ein. Beides kannst du vor dem Senden löschen.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
