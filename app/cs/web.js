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
        if (e.code === 1) $('#pm').textContent = "Aplikace nemá přístup k poloze. Na iPhonu ji povolíš v Nastavení, Soukromí a zabezpečení, Polohové služby, Weby v Safari. Můžeš také klepnout do mapy.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Neu laden holt immer die neueste Fassung (sw.js)
  $('#uv').hidden = false; $('#uv').textContent = `Verze ${VERSION}, znovu načíst`; $('#uv').onclick = () => location.reload();
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Podrž tam prst na daném místě a zkopíruj souřadnice. Potom je vlož sem nahoru do pole hledání.";
  INFO.home = () => ["Jako aplikace na iPhonu", `<p>Nejdřív přidej Flugwetter na plochu a místo zvol <b>až tam</b>. Safari a aplikace si místa pamatují odděleně.</p>${li(["<b>1.</b> V Safari klepni na <b>Sdílet</b> (čtverec se šipkou nahoru). Pokud ho nevidíš, klepni nejdřív na tři tečky.", "<b>2.</b> Zvol <b>Přidat na plochu</b>. Někdy je třeba posunout dolů nebo klepnout na „Více“.", "<b>3.</b> Klepni na <b>Přidat</b> a otevři Flugwetter novou ikonou."])}<p>Widget a oznámení jsou jen v aplikaci pro Android.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>Jako aplikace na iPhonu</b>Jak přidat Flugwetter na plochu</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
