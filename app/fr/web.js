// Zusätze für die Fassung im Browser (iPhone, iPad). In der Android-App tut diese Datei nichts, dort fehlt sie.
if (!native) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const home = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // Standort über den Browser
  if (navigator.geolocation) {
    $('#lo').hidden = false;
    $('#lo').onclick = () => {
      seek = { draft }; seeking(true); $('#pm').textContent = '';
      navigator.geolocation.getCurrentPosition(p => onLocate(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy), ''), e => {
        onLocate(0, 0, 0, e.code === 1 ? 'nein' : 'nichts');
        if (e.code === 1) $('#pm').textContent = "L'app n'a pas accès à ta position. Sur iPhone, autorise-la dans Réglages, Confidentialité et sécurité, Service de localisation, Sites web Safari. Tu peux aussi toucher la carte.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Neu laden holt immer die neueste Fassung (sw.js)
  $('#uv').hidden = false; $('#uv').textContent = `Version ${VERSION}, recharger`; $('#uv').onclick = () => location.reload();
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Là-bas, appuie longuement sur l'endroit et copie les coordonnées. Colle-les ensuite ici en haut dans le champ de recherche.";
  INFO.home = () => ["Comme app sur iPhone", `<p>Ajoute d'abord Flugwetter à l'écran d'accueil et choisis ton lieu <b>ensuite là-bas</b>. Safari et l'app mémorisent les lieux séparément.</p>${li(["<b>1.</b> Dans Safari, touche <b>Partager</b> (carré avec une flèche vers le haut). Si tu ne le vois pas, touche d'abord les trois points.", "<b>2.</b> Choisis <b>Sur l'écran d'accueil</b>. Il faut parfois faire défiler vers le bas ou toucher « Plus ».", "<b>3.</b> Touche <b>Ajouter</b> et ouvre Flugwetter avec la nouvelle icône."])}<p>Le widget et les notifications n'existent que dans l'app Android.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>Comme app sur iPhone</b>Ajouter Flugwetter à l'écran d'accueil</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
