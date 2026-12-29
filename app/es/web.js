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
        if (e.code === 1) $('#pm').textContent = "La app no puede ver la ubicación. En el iPhone la permites en Ajustes, Privacidad y seguridad, Localización, Sitios web de Safari. También puedes tocar el mapa.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Allí mantén pulsado el punto y copia las coordenadas. Luego pégalas arriba en el buscador.";
  INFO.home = () => ["Como app en el iPhone", `<p>Añade primero Flugwetter a la pantalla de inicio y elige tu lugar <b>después, allí</b>. Safari y la app guardan los lugares por separado.</p>${li(["<b>1.</b> En Safari, toca <b>Compartir</b> (cuadrado con flecha hacia arriba). Si no lo ves, toca antes los tres puntos.", "<b>2.</b> Elige <b>Añadir a pantalla de inicio</b>. Quizá tengas que bajar o tocar «Más».", "<b>3.</b> Toca <b>Añadir</b> y abre Flugwetter con el nuevo icono."])}<p>El widget y los avisos solo existen en la app de Android.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>Como app en el iPhone</b>Cómo añadir Flugwetter a la pantalla de inicio</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
