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
        if (e.code === 1) $('#pm').textContent = "The app may not see your location. On the iPhone, allow it under Settings, Privacy & Security, Location Services, Safari Websites. You can also tap the map.";
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    };
  }
  // Neu laden holt immer die neueste Fassung (sw.js)
  $('#uv').hidden = false; $('#uv').textContent = `Version ${VERSION}, reload`; $('#uv').onclick = () => location.reload();
  // Der Browser darf Kurzlinks von Google Maps nicht auflösen, Koordinaten gehen immer
  $('.gd p').textContent = "Long-press the spot there and copy the coordinates. Then paste them into the search box above.";
  INFO.home = () => ["As an app on your iPhone", `<p>First add Flugwetter to the Home Screen and choose your place <b>there afterwards</b>. Safari and the app remember places separately.</p>${li(["<b>1.</b> In Safari, tap <b>Share</b> (square with an arrow pointing up). If you don't see it, tap the three dots first.", "<b>2.</b> Choose <b>Add to Home Screen</b>. You may need to scroll down or tap “More”.", "<b>3.</b> Tap <b>Add</b> and open Flugwetter with the new icon."])}<p>Widget and notifications are only available in the Android app.</p>`];
  if (ios && !home) {
    const b = document.createElement('button'); b.id = 'hm'; b.innerHTML = "<span><b>As an app on your iPhone</b>How to add Flugwetter to your Home Screen</span>"; b.onclick = () => info('home'); $('#pb').before(b);
    if (fresh) info('home');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && window.onAppResume) onAppResume(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => { });
}
