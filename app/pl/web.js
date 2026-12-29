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
        if (e.code === 1) $('#pm').textContent = "Aplikacja nie ma dostępu do lokalizacji. Na iPhonie zezwól w Ustawienia, Prywatność i ochrona, Usługi lokalizacji, Witryny Safari. Możesz też dotknąć mapy.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Neu laden holt immer die neueste Fassung (sw.js)
  $('#uv').hidden = false; $('#uv').textContent = `Wersja ${VERSION}, odśwież`; $('#uv').onclick = () => location.reload();
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Przytrzymaj tam wybrany punkt i skopiuj współrzędne. Potem wklej je tu u góry w pole wyszukiwania.";
  INFO.home = () => ["Jako aplikacja na iPhonie", `<p>Najpierw dodaj Flugwetter do ekranu początkowego, a miejsce wybierz <b>dopiero tam</b>. Safari i aplikacja zapamiętują miejsca osobno.</p>${li(["<b>1.</b> W Safari dotknij <b>Udostępnij</b> (kwadrat ze strzałką w górę). Jeśli go nie widzisz, najpierw dotknij trzech kropek.", "<b>2.</b> Wybierz <b>Do ekranu początkowego</b>. Czasem trzeba przewinąć w dół lub dotknąć „Więcej”.", "<b>3.</b> Dotknij <b>Dodaj</b> i otwórz Flugwetter nową ikoną."])}<p>Widżet i powiadomienia są tylko w aplikacji na Androida.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>Jako aplikacja na iPhonie</b>Jak dodać Flugwetter do ekranu początkowego</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
