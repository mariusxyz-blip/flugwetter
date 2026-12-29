// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '2.2', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Postaw kawę", `<p>Podoba ci się aplikacja? Możesz postawić mi kawę przez PayPal. To dobrowolne, aplikacja pozostaje darmowa i z kawą czy bez potrafi to samo.</p><p>Adres PayPal:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Kopiuj adres</button></p>${li(["Kopiuj adres", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Otwórz PayPal")} i wybierz „Wyślij pieniądze”`, "Wklej adres i wpisz kwotę"])}<p>PayPal otwiera się poza aplikacją. Potwierdzenie darowizny nie jest możliwe.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Postaw kawę");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Kawa</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Skopiowano" : "Przytrzymaj adres palcem"; }; }
INFO.mail = () => ["Wyślij opinię", `<p>Coś nie działa albo masz pomysł? Napisz do mnie po niemiecku lub angielsku. Przy błędach pomogą mi <b>miejsce, godzina</b> i najlepiej zrzut ekranu.</p><p><button class="btn" id="tm">Napisz e-mail</button></p><p>Albo ręcznie na:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Kopiuj adres</button></p><p><b>Jak pobrać nową wersję:</b> ${native ? "Gdy coś zostanie naprawione, aplikacja po otwarciu pokaże u góry „Dostępna nowa wersja”. Dotknij tam „Pobierz”. Samodzielnie możesz sprawdzić na samym dole aplikacji." : "Gdy coś zostanie naprawione, nowa wersja przyjdzie sama, gdy otworzysz aplikację z internetem. Nie musisz nic robić."}</p><p>Do e-maila aplikacja wpisuje tylko swoją wersję i model telefonu. Oba możesz usunąć przed wysłaniem.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
