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
        if (e.code === 1) $('#pm').textContent = "L'app non può vedere la posizione. Su iPhone la consenti in Impostazioni, Privacy e sicurezza, Localizzazione, Siti web di Safari. Puoi anche toccare la mappa.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Neu laden holt immer die neueste Fassung (sw.js)
  $('#uv').hidden = false; $('#uv').textContent = `Versione ${VERSION}, ricarica`; $('#uv').onclick = () => location.reload();
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Lì tieni premuto sul punto e copia le coordinate. Poi incollale qui sopra nel campo di ricerca.";
  INFO.home = () => ["Come app sull'iPhone", `<p>Aggiungi prima Flugwetter alla schermata Home e scegli il luogo <b>dopo, da lì</b>. Safari e l'app ricordano i luoghi separatamente.</p>${li(["<b>1.</b> In Safari tocca <b>Condividi</b> (quadrato con freccia verso l'alto). Se non lo vedi, tocca prima i tre puntini.", "<b>2.</b> Scegli <b>Aggiungi alla schermata Home</b>. Forse devi scorrere in basso o toccare «Altro».", "<b>3.</b> Tocca <b>Aggiungi</b> e apri Flugwetter dalla nuova icona."])}<p>Widget e notifiche ci sono solo nell'app Android.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>Come app sull'iPhone</b>Come aggiungere Flugwetter alla schermata Home</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
