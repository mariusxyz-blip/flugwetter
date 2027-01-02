// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '3.2', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Offri un caffè", `<p>Ti piace l'app? Se vuoi, offrimi un caffè con PayPal. È facoltativo, l'app resta gratuita e fa le stesse cose con o senza caffè.</p><p>Indirizzo PayPal:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Copia indirizzo</button></p>${li(["Copia indirizzo", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Apri PayPal")} e scegli «Invia denaro»`, "Incolla l'indirizzo e inserisci l'importo"])}<p>PayPal si apre fuori dall'app. Non è possibile una ricevuta di donazione.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Offri un caffè");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Caffè</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Copiato" : "Tieni premuto sull'indirizzo"; }; }
INFO.mail = () => ["Dai un feedback", `<p>Qualcosa non va o hai un'idea? Scrivimi, se possibile in tedesco o inglese. Per gli errori mi aiutano <b>luogo, ora</b> e meglio ancora uno screenshot.</p><p><button class="btn" id="tm">Scrivi una mail</button></p><p>Oppure a mano a:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Copia indirizzo</button></p><p><b>Come ricevere la nuova versione:</b> ${native ? "Quando qualcosa è corretto, all'apertura l'app mostra in alto «Nuova versione disponibile». Tocca «Scarica». Puoi anche controllare tu in fondo alle impostazioni." : "Quando qualcosa è corretto, la nuova versione arriva da sola appena apri l'app con Internet. Non devi fare nulla."}</p><p>Nella mail l'app inserisce solo la sua versione e il modello del telefono. Puoi cancellarli prima di inviare.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
