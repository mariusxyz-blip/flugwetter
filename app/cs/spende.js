// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '2.4', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Koupit kávu", `<p>Líbí se ti aplikace? Pak mi můžeš přes PayPal koupit kávu. Je to dobrovolné, aplikace zůstává zdarma a s kávou i bez ní umí totéž.</p><p>Adresa PayPal:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Kopírovat adresu</button></p>${li(["Kopírovat adresu", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Otevřít PayPal")} a zvol „Poslat peníze“`, "Vlož adresu a zadej částku"])}<p>PayPal se otevře mimo aplikaci. Potvrzení o daru není možné.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Koupit kávu");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Káva</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Zkopírováno" : "Podrž prst na adrese"; }; }
INFO.mail = () => ["Poslat názor", `<p>Něco nefunguje nebo máš nápad? Napiš mi německy nebo anglicky. U chyb mi pomůže <b>místo, čas</b> a nejlépe snímek obrazovky.</p><p><button class="btn" id="tm">Napsat e-mail</button></p><p>Nebo ručně na:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Kopírovat adresu</button></p><p><b>Jak získat novou verzi:</b> ${native ? "Jakmile se něco opraví, aplikace při otevření nahoře ukáže „Je dostupná nová verze“. Klepni tam na „Stáhnout“. Sám se můžeš podívat úplně dole v aplikaci." : "Jakmile se něco opraví, nová verze přijde sama, když otevřeš aplikaci s internetem. Nemusíš nic dělat."}</p><p>Do e-mailu aplikace vyplní jen svou verzi a model telefonu. Obojí můžeš před odesláním smazat.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
