// Freiwillige Unterstützung über PayPal und Feedback per Mail
const TIP = 'Rau_Mari@web.de'; // PayPal-Adresse, leer: kein Button
const VERSION = '2.3', MAIL = 'mariusxyz@googlemail.com'; // Feedback; VERSION wie in AndroidManifest.xml
function tip(to) {
  if (!to) return;
  INFO.tip = () => ["Offrir un café", `<p>L'app te plaît ? Alors offre-moi volontiers un café via PayPal. C'est facultatif, l'app reste gratuite et fait exactement la même chose avec ou sans café.</p><p>Adresse PayPal :<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(to)}</b></p><p><button class="btn" id="tc">Copier l'adresse</button></p>${li(["Copier l'adresse", `${ext('https://www.paypal.com/myaccount/transfer/homepage', "Ouvrir PayPal")} et choisis « Envoyer de l'argent »`, "Colle l'adresse et saisis le montant"])}<p>PayPal s'ouvre hors de l'app. Un reçu fiscal n'est pas possible.</p>`];
  const b = document.createElement('button'); b.id = 'tp'; b.className = 'ib'; b.setAttribute('aria-label', "Offrir un café");
  b.innerHTML = "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5\"/></svg><span>Café</span>"; $('.hb').prepend(b);
  document.body.classList.add('tip');
  tipOpen = () => { info('tip'); copyBtn(); };
}
let tipOpen;
function copyBtn() { $('#tc').onclick = () => { getSelection().selectAllChildren($('#ta')); $('#tc').textContent = document.execCommand('copy') ? "Copié" : "Appuie longuement sur l'adresse"; }; }
INFO.mail = () => ["Donner un avis", `<p>Quelque chose ne va pas ou tu as une idée ? Écris-moi en allemand ou en anglais. En cas d'erreur, <b>lieu, heure</b> et si possible une capture d'écran m'aident.</p><p><button class="btn" id="tm">Écrire un e-mail</button></p><p>Ou à la main à :<br><b id="ta" style="user-select:all;-webkit-user-select:all;overflow-wrap:anywhere">${esc(MAIL)}</b></p><p><button class="btn g" id="tc">Copier l'adresse</button></p><p><b>Pour obtenir la nouvelle version :</b> ${native ? "Dès qu'un problème est corrigé, l'app affiche en haut « Nouvelle version disponible » à l'ouverture. Touche alors « Télécharger ». Tu peux aussi vérifier toi-même tout en bas de l'app." : "Dès qu'un problème est corrigé, la nouvelle version arrive d'elle-même quand tu ouvres l'app avec Internet. Tu n'as rien à faire."}</p><p>Dans l'e-mail, l'app n'inscrit que sa version et le modèle de ton téléphone. Tu peux supprimer les deux avant l'envoi.</p>`];
function mailOpen() {
  info('mail'); copyBtn();
  const dev = (/\(([^)]*)\)/.exec(navigator.userAgent) || [])[1] || '', u = `mailto:${MAIL}?subject=${encodeURIComponent('Feedback Flugwetter ' + VERSION)}&body=${encodeURIComponent('Hallo,\r\n\r\n\r\n\r\n---\r\nFlugwetter ' + VERSION + '\r\n' + dev.replace(/; wv$/, ''))}`;
  $('#tm').onclick = () => { native ? native.open(u) : location.href = u; };
}
document.addEventListener('click', e => { const b = e.target.closest('#tp,[data-tip]'); if (b) b.dataset.tip === 'mail' ? mailOpen() : tipOpen && tipOpen(); });
tip(TIP);
