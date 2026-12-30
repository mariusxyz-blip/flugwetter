// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '3.0', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Buy a coffee", `<p>Do you like the app? Feel free to buy me a coffee via PayPal. It is voluntary, the app stays free and does exactly the same with or without coffee.</p><p>PayPal address:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Copy address</button></p>${li(["Copy address", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Open PayPal")} and choose “Send money”`, "Paste the address and enter an amount"])}<p>PayPal opens outside the app. A donation receipt is not possible.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Buy a coffee");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Coffee</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Copied" : "Please long-press the address"; }; }
INFO.mail = () => ["Give feedback", `<p>Something wrong or got an idea? Write to me in German or English. For errors, <b>place, time</b> and ideally a screenshot help me.</p><p><button class="btn" id="tm">Write an email</button></p><p>Or by hand to:<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Copy address</button></p><p><b>How to get the new version:</b> ${native ? "Once something is fixed, the app shows “New version available” at the top when opened. Tap “Download” there. You can also check yourself at the bottom of the settings." : "Once something is fixed, the new version arrives by itself as soon as you open the app with internet. You don't have to do anything."}</p><p>The app only adds its version and your phone model to the email. You can delete both before sending.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
