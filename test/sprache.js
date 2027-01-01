// Sprache: gespeicherte Wahl, sonst die des Handys (sonst Englisch). Wer die App schon vorher hatte, bleibt bei Deutsch. Gibt es die gespeicherte Sprache nicht mehr, gilt die des Handys.
// Deutsch ist das Original, die Ordner der anderen Sprachen erzeugt tools/sprachen.js.
const LANGS = { de: 'Deutsch', en: 'English', fr: 'Français', it: 'Italiano', pl: 'Polski', cs: 'Čeština' };
const LANG = (() => {
  const A = window.Android, get = k => { let v = ''; try { v = A && A.kept ? A.kept(k) : ''; v = v || localStorage.getItem('test:' + k) || ''; } catch { } return v.replace(/^"|"$/g, ''); };
  const n = /^lang:(..)$/.exec(window.name); if (n) window.name = ''; // gerade umgeschaltet: localStorage kann nach dem Neuladen kurz veraltet sein
  let l = n ? n[1] : get('lang'); if (LANGS[l] && !n) return l;
  if (!LANGS[l]) l = !l && get('place') ? 'de' : (navigator.language || 'en').slice(0, 2).toLowerCase(); if (!LANGS[l]) l = 'en';
  try { localStorage.setItem('test:' + 'lang', JSON.stringify(l)); if (A && A.keep) A.keep('lang', JSON.stringify(l)); } catch { }
  return l;
})();
document.documentElement.lang = LANG;
for (const f of [...(LANG === 'de' ? [] : ['html']), ...document.currentScript.dataset.js.split(' ')]) document.write(`<script src="${LANG === 'de' ? '' : LANG + '/'}${f}.js"><\/script>`);
