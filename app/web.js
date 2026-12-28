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
        if (e.code === 1) $('#pm').textContent = 'Die App darf den Standort nicht sehen. Auf dem iPhone erlaubst du ihn unter Einstellungen, Datenschutz & Sicherheit, Ortungsdienste, Safari-Websites. Du kannst auch auf die Karte tippen.';
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = 'Dort lange auf die Stelle tippen und die Koordinaten kopieren. Dann hier oben in das Suchfeld einfügen.';
  const ds = INFO.ds;
  INFO.ds = () => { const [t, b] = ds(); return [t, b.replace('Beim Deinstallieren werden sie gelöscht.', 'Löschst du die App vom Home-Bildschirm oder die Websitedaten in Safari, sind sie weg.').replace(' Mit Widget oder Meldungen passiert das auch im Hintergrund.', '').replace(' Teilst du einen Kurzlink aus Google Maps, ruft die App ihn bei Google ab.', '').replace(/<li><b>Neue Versionen:.*?<\/li>/, '').replace('Alle diese Dienste sehen', 'Alle diese Dienste und der Anbieter, bei dem diese Seite liegt, sehen')]; };
  INFO.home = () => ['Als App aufs iPhone', `<p>Lege Flugwetter zuerst auf den Home-Bildschirm und wähle deinen Ort <b>danach dort</b>. Safari und die App merken sich Orte getrennt.</p>${li(['<b>1.</b> Tippe in Safari auf <b>Teilen</b> (Quadrat mit Pfeil nach oben). Siehst du es nicht, tippe zuerst auf die drei Punkte.', '<b>2.</b> Wähle <b>Zum Home-Bildschirm</b>. Eventuell musst du nach unten wischen oder auf „Mehr“ tippen.', '<b>3.</b> Tippe auf <b>Hinzufügen</b> und öffne Flugwetter über das neue Symbol.'])}<p>Widget und Meldungen gibt es nur in der Android-App.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = '<span><b>Als App aufs iPhone</b>So legst du Flugwetter auf den Home-Bildschirm</span>'; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
