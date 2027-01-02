const $ = s => document.querySelector(s), native = window.Android;
let raw = null, sel = null, hour = null, view = null, // view: angezeigter Tag
  busy = false, LIM = DEFAULT_LIM, VA = 38, VS = 48; // Eigengeschwindigkeit km/h, Trimmer zu und offen (Schätzwerte, einstellbar); VS 0: nur ein Tempo
const vsOf = v => v ?? Math.min(VA + 10, 90);
// Der Browser schreibt localStorage erst nach einigen Sekunden auf die Platte. Einstellungen sichert deshalb Android sofort; raw (Wetterdaten) ist ersetzbar.
const safe = k => k !== 'raw' && native && native.keep;
const store = {
  get(k) { try { const n = safe(k) ? native.kept(k) : ''; return JSON.parse(n || localStorage.getItem('test:' + k)); } catch { return null; } },
  set(k, v) { const j = JSON.stringify(v); if (safe(k)) native.keep(k, j); try { localStorage.setItem('test:' + k, j); } catch { } }
};
for (const k of ['place', 'places', 'lim', 'va', 'vs', 'ref', 'use', 'open', 'ok', 'note', 'sent', 'lang', 'unit', 'wname', 'wings', 'wing', 'motor', 'motors', 'mot', 'trim', 'hilfe']) try { const j = localStorage.getItem('test:' + k); if (j && safe(k) && !native.kept(k)) native.keep(k, j); } catch { }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const nowL = () => toLocal(window.__now || Date.now());
const r0 = v => v == null ? '–' : Math.round(v), DC = LANG === 'en' ? '.' : ',', de = (v, n = 1) => v.toFixed(n).replace('.', DC);
const arrow = d => d == null ? '' : `<svg class="ar" viewBox="0 0 16 16" role="img" aria-label="aus ${dirN(d)}" style="transform:rotate(${Math.round(d + 180)}deg)"><path d="M8 1l4 6H9.2v8H6.8V7H4z" fill="currentColor"/></svg>`;
const wrange = a => a ? (wv(a[0]) === wv(a[1]) ? wv(a[1]) : `${wv(a[0])}–${wv(a[1])}`) : '–';
const range = a => a ? (r0(a[0]) === r0(a[1]) ? r0(a[1]) : `${r0(a[0])}–${r0(a[1])}`) : '–';

// ---- Netz: läuft über Android; im Browser per fetch
let seq = 0; const pend = {};
window.onNet = (id, ok, body) => { const p = pend[id]; delete pend[id]; if (p) ok ? p[0](body) : p[1](Error(body)); };
function net(url) {
  if (native) return new Promise((a, b) => { const id = ++seq; pend[id] = [a, b]; native.get(id, url); });
  return fetch(url).then(r => r.ok ? r.text() : Promise.reject(Error('HTTP ' + r.status)));
}
// Kurze Aussetzer überbrücken: mehrere Versuche mit Pause, außer bei klaren Absagen
async function pull(url) {
  const t = Date.now(), W = window.__retry || [3e3, 8e3];
  for (let n = 0; ; n++) try { return await net(url); } catch (e) {
    if (n >= W.length || /HTTP 4|keine Internet/.test(e.message) || Date.now() - t > 35e3) throw e;
    await new Promise(r => setTimeout(r, W[n]));
  }
}
let again = 0, timer = 0; // selbst neu versuchen, solange die App offen ist
function trouble(m) {
  const off = /keine Internet/.test(m) || navigator.onLine === false, lim = /429/.test(m);
  clearTimeout(timer); if (!lim && again < 5) { again++; timer = setTimeout(() => { if (!document.hidden) load(); }, 60e3); }
  return `<b>Neue Daten konnten nicht geladen werden.</b> ${off ? 'Du hast gerade keine Internetverbindung.' : lim ? 'Der Wetterdienst Open-Meteo nimmt von deinem Internetanschluss heute keine Abfragen mehr an, das Tageslimit ist erreicht. Wechsle zwischen WLAN und mobilen Daten oder versuche es morgen wieder.' : 'Der Wetterdienst Open-Meteo ist gerade nicht erreichbar. Mit deinem Ort hat das nichts zu tun. Die App versucht es von selbst weiter. Klappt es länger nicht, wechsle zwischen WLAN und mobilen Daten und schalte VPN oder Werbeblocker kurz aus.'}<button class="btn" data-r>Erneut versuchen</button><small>Technik: ${esc(String(m).slice(0, 120))}</small>`;
}
// Schirme: Nr. 0 liegt wie früher in lim/va/vs, weitere in wings. wing: Nr. des Schirms, mit dem gerade geflogen wird; er gilt an allen Plätzen
const wingsAll = () => { const va = store.get('va') || 38; return [{ id: 0, name: store.get('wname') || 'Mein Schirm', lim: store.get('lim') || DEFAULT_LIM, va, vs: store.get('vs') ?? Math.min(va + 10, 90) }, ...(store.get('wings') || [])]; };
const wingNow = () => { const W = wingsAll(); return W.find(w => w.id === (store.get('wing') || 0)) || W[0]; };
function saveWing(w) {
  if (w.id) { store.set('wings', (store.get('wings') || []).filter(x => x.id !== w.id).concat(w).sort((a, b) => a.id - b.id)); return; }
  store.set('wname', w.name); store.set('lim', w.lim); store.set('va', w.va); store.set('vs', w.vs);
}
function setWing() { const w = wingNow(); LIM = w.lim; VA = w.va; VS = w.vs; }
let place = HOME, gen = 0, fresh = false, lost = false; // fresh: noch kein Ort gewählt; lost: der Browser speichert nichts
const samePlace = (a, b) => Math.abs(a.lat - b.lat) < 5e-4 && Math.abs(a.lon - b.lon) < 5e-4;
// MOSMIX der nächsten Station; null: keine in der Nähe
async function mosGet(elev, t, get) {
  try { const j = JSON.parse(await get(mosSources())), s = mosPick(j.sources, (await elev()) ?? 140, t); return s && { ...s, list: JSON.parse(await get(mosUrl(s.src, t))).weather }; }
  catch (e) { if (/404/.test(e.message)) return null; throw e; }
}
const mosFit = m => m && { id: m.id, name: m.name, km: m.km, rows: mosRows(m.list, m.src) };
let mosT = 0;
const mosLater = n => { clearTimeout(mosT); mosT = setTimeout(() => mosMore(n), window.__retry ? window.__retry[0] : [15e3, 60e3, 180e3][n]); };
async function mosMore(n) { // nur MOSMIX nachholen, ohne die übrigen Modelle neu zu laden
  clearTimeout(mosT); const r = raw; if (!r || !r.mosErr || busy) return;
  try { const m = mosFit(await mosGet(() => r.models.icon_seamless.elevation, window.__now || Date.now(), pull)); if (raw !== r) return; r.mos = m; r.mosErr = false; store.set('raw', r); render(''); }
  catch { if (raw !== r) return; if (n < 2) mosLater(n + 1); const b = $('[data-mr]'); if (b) { b.disabled = false; b.textContent = 'Erneut versuchen'; } }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-mr]'); if (!b) return; b.disabled = true; b.textContent = 'Wird geladen …'; mosMore(0); });
async function load() {
  if (fresh) { if (native && native.done) native.done(false); else if (!$('#pick').open) openPick(); return; }
  if (busy) return; busy = true; $('#rl').classList.add('busy');
  const t0 = window.__now || Date.now(), g = ++gen, loc = place, ids = Object.keys(MODELS), models = {}, failed = []; let tz = null;
  let mos = null, mosErr = false;
  const jobs = ids.map(async m => {
    try { const j = JSON.parse(await pull(modelUrl(m))); if (!j.hourly || !j.hourly.time) throw Error(j.reason || 'keine Daten'); models[m] = { elevation: j.elevation, hourly: j.hourly }; tz = tz || j.timezone; }
    catch (e) { failed.push([m, e.message]); }
  });
  const point = (async () => { // MOSMIX ist Zugabe: höchstens 20 s darauf warten
    mos = await mosGet(async () => { await jobs[ids.indexOf('icon_seamless')]; return models.icon_seamless && models.icon_seamless.elevation; }, t0, pull);
  })().catch(() => { mosErr = true; });
  // Messung und Warnungen nur bei offener App; undefined: nicht abgefragt
  let cur, curErr = false, warn, warnErr = false; const wait = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(Error('zu langsam')), ms))]), none = e => /404/.test(e.message);
  const extra = native && native.done ? [] : [
    wait(net(curUrl()), 12e3).then(async t => { await jobs[ids.indexOf('icon_seamless')]; if (models.icon_seamless) cur = nowPick(JSON.parse(t), models.icon_seamless.elevation ?? 140); }).catch(e => { if (none(e)) cur = null; else curErr = true; }),
    wait(net(alertUrl()), 12e3).then(t => { warn = alertPick(JSON.parse(t)); }).catch(e => { if (none(e)) warn = null; else warnErr = true; })];
  await Promise.all([...jobs, ...extra, Promise.race([point, new Promise(r => setTimeout(() => { if (!mos) mosErr = true; r(); }, 20e3))])]);
  if (g !== gen) return; // inzwischen wurde ein anderer Ort gewählt
  busy = false; $('#rl').classList.remove('busy');
  if (models.icon_seamless) {
    again = 0; clearTimeout(timer);
    setPlace(loc.lat, loc.lon, tz);
    if (mos) try { mos = mosFit(mos); } catch { mos = null; mosErr = true; }
    raw = { at: window.__now || Date.now(), mos, mosErr: mosErr && !mos, cur, curErr, warn, warnErr, loc, tz, models, failed: failed.map(f => f[0]) }; store.set('raw', raw); render('');
    if (native && native.done) native.done(report()); else if (raw.mosErr) mosLater(0);
  } else if (native && native.done) native.done(false); else render(trouble((failed.find(f => f[0] === 'icon_seamless') || [])[1] || 'Fehler'));
}

const NAMES = { alt: 'Höhenwind', gust: 'Böen', spread: 'Böigkeit (Böen minus Wind)', ground: 'Bodenwind', rain: 'Regen', storm: 'Gewitter/starke Thermik', therm: 'Starke Thermik', vis: 'Nebel/schlechte Sicht', cloud: 'Wolken evtl. sehr tief', norain: 'Regen unbekannt, Daten fehlen', nostorm: 'Gewitter unbekannt, Daten fehlen', gdis: 'Modelle bei Böen uneinig' };
function reasons(d) {
  const out = [];
  for (const k in NAMES) {
    const hit = d.rows.filter(r => r.probs[k]); if (!hit.length) continue;
    const L = Math.max(...hit.map(r => r.probs[k][0])), vs = hit.map(r => r.probs[k][1]).filter(v => v != null), mx = Math.max(...vs), mn = Math.min(...vs);
    const val = /^(storm|norain|nostorm)$/.test(k) ? '' : k === 'gdis' ? `, andere bis ${wv(mx)} km/h` : k === 'therm' ? ` bis ${de(mx)} m/s` : k === 'rain' ? ` bis ${r0(mx)} %` : k === 'vis' ? (vs.length ? ` ab ${de(mn / 1000)} km` : '') : k === 'cloud' ? ` (Untergrenze grob ${hgt(Math.round(mn / 50) * 50)})` : ` bis ${wv(mx)} km/h${k === 'alt' && WU === 'kmh' ? ` (${Math.round(mx / 1.852)}&nbsp;kn)` : ''}`;
    out.push({ L, k, t: NAMES[k] + val, h: spans(hit.map(r => r.T)) });
  }
  return out.sort((a, b) => b.L - a.L);
}
const when = d => d.wins.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(' und ') + ' Uhr';
const dname = d => d.k === 0 ? 'heute' : d.k === 1 ? 'morgen' : 'am ' + WDL[new Date(d.day).getUTCDay()];
const dark = d => d.sset - d.rise < 5.2 * H; // hoher Norden im Winter
const VT = { JA: 'Ja', VIELLEICHT: 'Vielleicht', NEIN: 'Nein', VORBEI: 'Vorbei', '?': 'Keine Daten' };

const LAND = '<svg class="land" viewBox="0 0 400 78" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C60 14 110 20 170 38S300 52 400 16V78H0z" fill="var(--l1)"/><path d="M0 62C80 40 150 46 220 60S340 70 400 50V78H0z" fill="var(--l2)"/></svg>';
const WING = '<svg class="wing" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 34M27 21l24 42M77 21L53 63M98 29L54 63" stroke-width="1.3"/><circle cx="52" cy="61" r="4" fill="currentColor" stroke="none"/><path d="M52 65v8l7 6" stroke-width="4" stroke-linecap="round"/><circle cx="43" cy="69" r="8" stroke-width="2"/></svg>';
function timeline(d) {
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? 'Verbleibende Stunden' : 'Tagesverlauf'}${d.rows.length > 4 ? ' (Ortszeit)' : ''}</span>${ib('tl', 'Tagesverlauf')}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.show}" role="img" aria-label="${TL[r.show]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} Uhr`}</div>`).join('')}</div>` : '';
}
document.addEventListener('change', e => { // Modelle wählen
  const m = e.target.dataset.u; if (!m) return;
  const n = e.target.checked ? [...USE, m] : USE.filter(x => x !== m);
  if (!n.some(x => MODELS[x])) { e.target.checked = true; $('#um').textContent = 'Mindestens ein Wettermodell muss eingeschaltet bleiben.'; return; }
  setUse(n); store.set('use', USE); const y = scrollY; render(''); scrollTo(0, y); const b = $(`[data-u="${m}"]`); if (b) b.focus({ preventScroll: true });
});
const refT = () => hgt(REF === REF0 ? 470 : REF);
const feet = m => (Math.round(m * 3.28084 / 50) * 50).toLocaleString(LANG);
function heights() { // Platz und Flughöhe über dem Meer (MSL) und über Grund (AGL)
  const e = raw && raw.models.icon_seamless ? raw.models.icon_seamless.elevation : null; if (e == null) return '';
  const up = REF === REF0 ? 470 : REF, top = Math.round(e) + up, c = (n, v, u) => `<div><span>${n}</span><b>${hgt(v)}</b><small>${u}</small><small>${HU === 'm' ? feet(v) + ' ft' : v + ' m'}</small></div>`;
  return `<div class="hh">${c('Dein Platz', r0(e), 'MSL, über NN')}${c('Flughöhe', up, 'AGL, über Grund')}${c('Flughöhe', top, 'MSL, über NN')}</div><div class="hi"><span>Höhen am gewählten Ort</span>${ib('hoehe', 'MSL, NN und AGL')}</div>`;
}
const refSel = () => `<div class="fhc"><label class="fh"><span><b>Meine Flughöhe</b><small>Höhenwind zählt bis hier, über Grund</small></span><select id="fh">${REFS.map(v => `<option value="${v}"${v === REF ? ' selected' : ''}>${hgt(v === REF0 ? 470 : v)}</option>`).join('')}</select></label>${heights()}</div>`;
document.addEventListener('change', e => { if (e.target.id !== 'fh') return; setRef(+e.target.value); store.set('ref', REF); render(''); $('#fh').focus({ preventScroll: true }); });
const shown = d => d.wins.length ? inWin(d) : d.rows;
const worst = J => J.slice().sort((a, b) => (b.sh.v - b.gi) - (a.sh.v - a.gi))[0];
function danger(W) { // Scherwind und CAPE immer zeigen, auch wenn nichts anliegt
  const J = W.filter(r => r.sh), C = W.map(r => r.cap).filter(v => v != null), c = C.length ? Math.max(...C) : null, l = c == null ? 'n' : c > 500 ? 2 : c > 200 ? 1 : 0;
  return `<div class="kx"><div><span>Scherwind</span><b>${J.length ? spans(J.map(r => r.T)) : 'Keiner'}</b>${J.length ? `<small>${shearT(worst(J).sh)}</small>` : ''}<em class="t${J.length ? 1 : 0}">${J.length ? 'Vorsicht' : 'Gut'}</em></div><div><span>CAPE</span><b>${c == null ? '–' : r0(c)}</b><em class="t${l}">${c == null ? 'keine Daten' : ['Ruhig', 'Vorsicht', 'Zu viel'][l]}</em></div></div><p class="s kn"><span>Turbulenz bis ${hgt(300)} und Gewitterenergie</span>${ib('scher', 'Scherwind und CAPE')}</p>`;
}
function kpis(d) { // Höchstwerte im Flugfenster, sonst der angezeigten Stunden
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, W = shown(d);
  return `<div class="kpi">${[['g', 'Boden', 'ground'], ['gu', 'Böen', 'gust'], ['alt', 'Höhenwind', 'alt']].map(([f, n, k]) => { const v = Math.max(...W.map(r => r[f])), l = lv(v, k); return `<div><span>${n}</span><b>${wv(v)}</b><em class="t${l}">${['Gut', 'Grenze', 'Zu viel'][l]}</em></div>`; }).join('')}</div><p class="s">Höchstwerte in km/h ${d.wins.length ? 'im Flugfenster' : 'in den angezeigten Stunden'}${ib('kpi', 'Boden, Böen, Höhenwind')}</p>${danger(W)}`;
}
const votes = d => { const a = d.models.filter(m => m.v !== '?' && USE.includes(m.m)); return ['JA', 'VIELLEICHT', 'NEIN'].map(v => [a.filter(m => m.v === v).length, VT[v]]).filter(x => x[0]).map(x => `${x[0]}× ${x[1]}`).join(', '); };
function hero(d, days, old) {
  const best = d.rows.filter(r => r.tier === 'best'), re = reasons(d); let w = '', p = [];
  if (d.wins.length) {
    w = when(d);
    p.push(best.length ? `<b>Am besten ${spans(best.map(r => r.T))}</b>` : 'Nur grenzwertige Stunden dabei');
    const b = best[0] || d.rows.find(r => r.tier === 'mid' || r.tier === 'marg');
    if (b && b.dir != null) p.push(b.g < 4 ? `Startrichtung: fast windstill (${wv(b.g)} km/h aus ${dirN(b.dir)})` : `Start gegen ${dirN(b.dir)} (${r0(b.dir)}°), Boden ${wv(b.g)} km/h`);
    const x = misfit(d, place.dirs); if (x) p.push(`<b>Achtung: Wind aus ${x.from} passt nicht zu deinem Platz${x.when && `, ${x.when}`}</b>`);
    if (calm(d)) p.push(calm(d));
    const M = d.rows.filter(r => r.mos && ['best', 'mid', 'marg'].includes(r.tier)), mx = k => Math.max(...M.map(r => r.mos[k] ?? 0));
    if (!USE.includes('mos') && M.length && (mx('g') > LIM.ground[1] || mx('gu') > LIM.gust[1])) p.push(`<b>Achtung: MOSMIX erwartet mehr Wind, Boden bis ${wv(mx('g'))}${mx('gu') ? `, Böen bis ${wv(mx('gu'))}` : ''} km/h</b>`);
    const J = inWin(d).filter(r => r.sh), top = J.length && worst(J); if (top) p.push(`<b>Achtung Scherwind ${spans(J.map(r => r.T))}: am Boden ${wv(top.gi)} km/h, ${shearT(top.sh)}</b>`);
    const F = inWin(d), miss = [['norain', 'Regen'], ['nostorm', 'Gewitter']].filter(([k]) => F.some(r => r.probs[k])).map(x => x[1]); if (F.length && F.some(r => r.vis == null && !r.probs.vis)) miss.push('Sicht');
    if (miss.length) p.push(`<b>Daten fehlen: ${miss.join(', ')}. Bitte selbst prüfen</b>`);
    if (F.some(r => r.probs.gdis)) p.push(`<b>Achtung: Andere Modelle melden Böen bis ${wv(Math.max(...F.map(r => (r.probs.gdis || [0, 0])[1])))} km/h</b>`);
    if (d.unsure) p.push('Modelle beim Höhenwind uneinig, kurz vorher neu prüfen');
  } else if (d.v === 'NEIN') w = re.length && re[0].L === 2 ? re[0].t : 'Kein ruhiges Fenster ab 2 Stunden';
  else if (d.v === 'VORBEI') w = 'Für heute ist es zu spät';
  else if (d.v === '?' && dark(d)) w = 'Zu wenig Tageslicht für ein Flugfenster';
  else if (d.v === '?') w = 'Der Wetterdienst liefert zu wenig Werte für diesen Tag';
  const core = d.models.filter(m => m.v !== '?' && USE.includes(m.m)), yes = core.filter(m => m.v === 'JA').length, no = core.filter(m => m.v === 'NEIN').length;
  if (d.v === 'JA' && no >= core.length / 2) p.push(`<b>Achtung: ${no} von ${core.length} Modellen sagen beim Wind Nein</b>`);
  else if (d.v !== 'VORBEI' && core.length) { p.push('Windmodelle: ' + votes(d)); };
  if (d.sure) p.push(`Noch ${d.k} Tage hin, nur ${d.sure}`);
  const nx = days.find(x => x.k > d.k && x.v === 'JA') || days.find(x => x.k > d.k && x.v === 'VIELLEICHT');
  if (!d.wins.length) p.push(nx ? `Nächstes Fenster: <b>${dname(nx)}, ${when(nx)}</b>${nx.v === 'VIELLEICHT' ? ' (vielleicht)' : ''}` : 'Danach in der Vorschau kein Fenster in Sicht');
  return `<div id="hero" class="${old || d.v === '?' ? 'x' : d.v}">${LAND}${WING}<div class="q">Fliegbar ${dname(d)}, ${new Date(d.day).getUTCDate()}.${new Date(d.day).getUTCMonth() + 1}.?</div><div class="v${VT[d.v].length > 6 ? ' l' : ''}">${VT[d.v]}</div><div class="w">${w}</div>${p.map(x => `<p>${x}</p>`).join('')}${timeline(d)}</div>`;
}
const dt = ms => { const t = toLocal(ms), k = Math.round((dayStart(t) - dayStart(nowL())) / 864e5); return `${k === 0 ? 'heute' : k === 1 ? 'morgen' : k === -1 ? 'gestern' : WD[new Date(t).getUTCDay()]} ${hm(t)}`; };
const amt = s => esc(s).replace(/km\/h/g, 'km&#47;h'); // amtlicher Text: Einheit nicht umrechnen
const cap = s => s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function alerts() { // Amtliche Warnungen, abgelaufene fallen weg
  const n = window.__now || Date.now(), W = (raw.warn || []).filter(a => !a.b || a.b > n);
  if (raw.warnErr) return `<div class="warn">Amtliche Warnungen konnten nicht geprüft werden. Schau vor dem Start auf ${ext('https://www.dwd.de/warnungen', 'dwd.de/warnungen')} nach.</div>`;
  if (!W.length) return '';
  return `<section class="dw s${W[0].s}"><div class="dh">${ico('note')}<b>${W.length > 1 ? 'Amtliche Warnungen' : 'Amtliche Warnung'} (DWD)</b>${ib('dwd', 'Amtliche Warnungen')}</div>${W.slice(0, 5).map(a => `<div><b>${amt(cap(a.e))}</b><span>${a.a > n ? 'ab ' + dt(a.a) : 'gilt jetzt'}${a.b ? `, bis ${dt(a.b)} Uhr` : a.a > n ? ' Uhr' : ''}</span><p>${amt(a.t)}</p></div>`).join('')}${W.length > 5 ? `<p>und ${W.length - 5} weitere</p>` : ''}</section>`;
}
// Link zu einer eigenen Wetterstation, je Platz gespeichert. '': keiner, null: unbrauchbar
function webLink(t) {
  t = String(t || '').trim(); if (!t) return ''; const m = /https?:\/\/\S+/i.exec(t); if (m) t = m[0]; else if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return null; else t = 'https://' + t;
  try { const u = new URL(t); return !/\s/.test(t) && /^https?:$/.test(u.protocol) && !u.username && /^([^.]+\.)+[^.]{2,}$|^\d+(\.\d+){3}$/.test(u.hostname) && u.href.length <= 600 ? u.href : null; } catch { return null; }
}
const siteOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
document.addEventListener('click', e => {
  if (e.target.closest('[data-ow]')) { const u = webLink(place.web); if (u) native ? native.open(u) : window.open(u, '_blank', 'noopener'); }
  else if (e.target.closest('[data-aw]')) { openPick(); $('#wu').scrollIntoView({ block: 'center' }); $('#wu').focus({ preventScroll: true }); }
});
function measured(d) { // Gemessener Wind, nur beim heutigen Tag
  if (d.k !== 0) return '';
  const n = window.__now || Date.now(), m = raw.cur, box = (t, x = '') => `<section class="ms">${head('gauge', 'Gerade gemessen', t, 'jetzt')}${x}${place.web ? `<button class="btn g mb" data-ow><span>Meine Wetterstation</span><small>${esc(siteOf(place.web))}</small></button>` : '<button class="lk" data-aw>+ Meine Wetterstation</button>'}</section>`;
  if (raw.curErr) return box('Messwerte konnten nicht geladen werden');
  if (m === undefined) return '';
  if (!m) return box('Keine passende Messstation mit Wind im Umkreis von 30 km');
  if (n - m.at > 75 * MIN) return box('Kein aktueller Messwert, bitte neu laden');
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, c = nowCheck(m, raw, n), far = Math.abs(m.dz) > 150;
  const txt = far ? `Die Station liegt ${hgt(Math.abs(m.dz))} ${m.dz > 0 ? 'höher' : 'tiefer'} als dein Platz, der Wind kann dort ganz anders sein.` : !c ? '' : `${c.c > 0 ? '<b class="t2">Weht stärker als vorhergesagt</b>' : c.c < 0 ? 'Weht schwächer als vorhergesagt' : 'Passt zur Vorhersage'} (${wv(c.g)}, Böen ${wv(c.gu)} km/h)`;
  return box(`${esc(m.name)}, ${r0(m.km)} km entfernt, ${hm(toLocal(m.at))} Uhr`, `<div class="mw"><div><span>Wind</span><b>${wv(m.g)}</b><em class="t${far ? 'n' : lv(m.g, 'ground')}">km/h</em></div><div><span>Böen</span><b>${wv(m.gu)}</b>${m.gu == null ? '<em class="tn">fehlt</em>' : `<em class="t${far ? 'n' : lv(m.gu, 'gust')}">km/h</em>`}</div><div><span>Richtung</span><b>${dirN(m.d) || '–'}</b>${arrow(m.d)}</div></div>${txt ? `<p class="s">${txt}</p>` : ''}`);
}
const shearT = s => s.from != null ? `der Wind dreht bis ${hgt(s.z)} Höhe von ${dirN(s.from)} auf ${dirN(s.to)}` : `auf ${hgt(s.z)} schon ${wv(s.v)} km/h`;
const TL = { best: 'Am besten', mid: 'Gut', marg: 'Grenzwertig', no: 'Nicht fliegbar', short: 'Fenster zu kurz' };
function hours(d) {
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2', R = d.rows;
  const line = (n, f) => `<tr><th scope="row">${n}</th>${R.map(f).join('')}</tr>`;
  return `<section>${head('gauge', 'Stunde für Stunde', 'km/h. Höhenwind: stärkster Wind bis ' + refT() + ' über Grund. Uhrzeiten in Ortszeit', 'hours')}<div class="sc"><table class="m">
<tr><th>Zeit</th>${R.map(r => `<td class="${r.show}" title="${TL[r.show]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line('Richtung', r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line('Boden', r => `<td class="${lv(r.g, 'ground')}">${wv(r.g)}</td>`)}${line('Böen', r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${wv(r.gu)}</td>`)}
${line('Höhenwind', r => `<td class="${lv(r.alt, 'alt')}">${wv(r.alt)}</td>`)}${line('Regen %', r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line('Sicht km', r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line('Temp °C', r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.show === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  uhr: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.5V12l3 2',
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6', range: 'M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Erklärung: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = (store.get('open') || []).filter(x => x !== 'weit'); // aufgeklappte Karten, bleibt gespeichert
let WO = store.get('weit') === true; // Reichweite auf der Seite Flug, unabhängig von „Alle Karten“
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${(f === 'weit' ? WO : OPEN.includes(f)) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (f === 'weit') { if (WO !== e.target.open) { WO = e.target.open; store.set('weit', WO); } reachMap(true); return; } if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); if (f === 'orte' && e.target.open) { overview(); ovDraw(); } }, true);
const FOLDS = ['orte', 'mos', 'therm', 'wolken', 'air', 'tprof', 'tempo', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? 'Alle Karten zuklappen' : 'Alle Karten aufklappen';
document.addEventListener('click', e => { // alle Karten auf oder zu
  if (!e.target.closest('#al')) return; OPEN = OPEN.length ? [] : [...FOLDS]; store.set('open', OPEN);
  document.querySelectorAll('#pw [data-f]').forEach(x => { x.open = OPEN.includes(x.dataset.f); }); allBtn();
});
function allBtn() { const b = $('#al'); if (b) { b.setAttribute('aria-expanded', !!OPEN.length); $('#al span').textContent = allT(); } }
const head = (k, t, sub, info) => `<div class="hd">${ico(k)}<div><h2>${t}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${info ? ib(info, t) : ''}</div>`;
const li = a => `<ul>${a.map(x => `<li>${x}</li>`).join('')}</ul>`, col = (c, t) => `<i class="${c}"></i><b>${t}</b>`;
const BY = 'https://creativecommons.org/licenses/by/4.0/';
const web = u => { native ? native.open(u) : window.open(u, '_blank', 'noopener'); };
document.addEventListener('click', e => { if (e.target.closest('[data-r]')) { again = 0; load(); } });
document.addEventListener('click', e => { const a = e.target.closest('a[data-u8]'); if (a) { e.preventDefault(); web(a.href); } });
$('#lg').textContent = LANG.toUpperCase(); $('#lg').onclick = () => info('lang');
document.addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (!b) return; closeInfo(); if (b.dataset.lang !== LANG) { store.set('lang', b.dataset.lang); window.name = 'lang:' + b.dataset.lang; location.reload(); } });
const NEU = '3.2'; // gehört zum Text INFO.neu: bei jeder neuen Version beides anpassen, der Test prüft es
$('#vn').textContent = `Version ${NEU}: Was ist neu?`; $('#vn').onclick = () => info('neu'); $('#si').onclick = () => info('si'); $('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  si: () => ['Ist die App sicher?', li(['<b>Wer steckt dahinter?</b> Ein Motorschirmflieger. Die App ist ein Hobbyprojekt, programmiert mit Hilfe einer KI (Claude). Sie ist kostenlos und ohne Werbung.',
    '<b>Welche Daten?</b> Kein Konto, kein Tracking, kein eigener Server. Orte und Einstellungen bleiben auf dem Handy. Nur Koordinaten und Suchbegriffe gehen an die Wetter- und Kartendienste. Mehr steht unter „Datenschutz“.',
    native ? '<b>Welche Rechte?</b> Internet, Meldungen und Standort. Den Standort nur, wenn du auf „Aktuellen Standort verwenden“ tippst. Kein Zugriff auf Kontakte, Fotos, Nachrichten oder Mikrofon.' : '<b>Welche Rechte?</b> Nur der Standort, und auch der nur, wenn du auf „Aktuellen Standort verwenden“ tippst und es erlaubst. Es wird nichts installiert, die App läuft im Browser.',
    '<b>Wo liegt sie?</b> Auf GitHub. Jeder kann sie dort herunterladen, ändern kann sie nur der Entwickler.',
    ...(native ? ['<b>Warum warnt Android beim Installieren?</b> Weil die App nicht aus dem Play Store kommt. Das ist bei jeder solchen App so. Lade sie nur von der offiziellen Seite. Updates nimmt Android nur an, wenn sie mit demselben Schlüssel unterschrieben sind.', '<b>Selbst prüfen:</b> Du kannst die Installationsdatei auf virustotal.com von vielen Virenscannern prüfen lassen. Oder du nutzt die Fassung im Browser, dann wird nichts installiert.'] : [])])],
  ds: () => ['Datenschutz', `<p>Die App hat kein Konto, keine Werbung und keine Auswertung deines Verhaltens. Der Entwickler bekommt keine Daten von dir, außer du schreibst ihm selbst eine Feedback-Mail.</p>${li(['<b>Auf dem Handy</b> bleiben deine Orte, Routen, Einstellungen und die letzten Wetterdaten.' + (native ? ' Beim Deinstallieren werden sie gelöscht.' : ' Löschst du die App vom Home-Bildschirm oder die Websitedaten in Safari, sind sie weg.'), '<b>Standort:</b> nur wenn du auf „Aktuellen Standort verwenden“ tippst, nie im Hintergrund. Du kannst den Ort auch von Hand wählen.', '<b>Koordinaten</b> deiner gespeicherten Orte und Ziele gehen verschlüsselt an Open-Meteo und Bright Sky, damit sie das Wetter liefern.' + (native ? ' Mit Widget oder Meldungen passiert das auch im Hintergrund.' : ''), '<b>Karten und Ortsnamen</b> kommen von OpenStreetMap, auch die Karte zur Reichweite. Die Ortssuche kommt von Open-Meteo und OpenStreetMap.', '<b>Tasten zu anderen Seiten</b> (Windy, mosmix.de, Google Maps, deine Wetterstation) öffnen sich außerhalb der App.' + (native ? ' Teilst du einen Kurzlink aus Google Maps, ruft die App ihn bei Google ab.' : ''), ...(native ? ['<b>Neue Versionen:</b> Beim Öffnen fragt die App bei GitHub nach, ob es ein Update gibt. Dabei werden keine Orte übertragen.'] : []), native ? 'Alle diese Dienste sehen dabei technisch bedingt deine <b>IP-Adresse</b>.' : 'Alle diese Dienste und der Anbieter, bei dem diese Seite liegt, sehen dabei technisch bedingt deine <b>IP-Adresse</b>.'])}<!--ANBIETER-->`],
  lz: () => ['Quellen und Lizenzen', `${li([`<b>Wetter:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, mit Daten von DWD, ECMWF, Météo-France, NOAA und UK Met Office`, `<b>MOSMIX, Messwerte und amtliche Warnungen:</b> ${ext('https://www.dwd.de/', 'Deutscher Wetterdienst')}, ${ext(BY, 'CC BY 4.0')}, über ${ext('https://brightsky.dev/', 'Bright Sky')}. Die Werte sind für die App umgerechnet und gerundet.`, `<b>Karte und Ortsnamen:</b> ${ext('https://www.openstreetmap.org/copyright', '© OpenStreetMap-Mitwirkende')}, ODbL`, `<b>Kartenanzeige:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, BSD-2-Lizenz, © Volodymyr Agafonkin, CloudMade`])}<p>Die Bewertung (Ja, Vielleicht, Nein) berechnet die App selbst. Sie stammt nicht von den Wetterdiensten.</p>`],
  lang: () => ['Sprache', `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  orte: () => ['Meine Plätze', `<p>Alle gespeicherten Plätze mit heute und morgen untereinander. So siehst du auf einen Blick, wo du fliegen kannst.</p><p>Darunter steht das Flugfenster. Antippen wechselt zum Platz. Neue Plätze legst du über <b>Ort ändern</b> an, höchstens 6.</p><p>Bewertet wird nur das Wetter an den Plätzen selbst, nicht auf der Strecke dazwischen.</p>`],
  hoehe: () => ['MSL, NN und AGL', `${li(['<b>MSL:</b> Höhe über dem Meeresspiegel. Das ist praktisch dasselbe wie „über Normalnull“ (NN). So stehen Höhen auf Luftfahrtkarten.', '<b>AGL:</b> Höhe über Grund, hier immer ab deinem Platz. Der Platz selbst liegt also auf 0 m AGL.'])}<p>Gerechnet wird: Höhe deines Platzes plus Flughöhe über Grund ergibt die Flughöhe über dem Meer.</p><p>Die Platzhöhe kommt aus einem Geländemodell mit etwa 90 m Raster. In steilem Gelände kann sie deutlich abweichen. Fliegst du über tieferes oder höheres Gelände, ändert sich dein Abstand zum Boden.</p><p>Die Werte sind gerundet und nicht für Luftraumgrenzen gedacht. Dafür zählen Höhenmesser und aktuelle Karte.</p>`],
  app: () => ['So liest du die App', `<p><b>Für Motorschirmflieger</b> in ganz Europa, am genauesten in Deutschland und den Nachbarländern.</p><p><b>Ein persönlicher Wettercheck ist immer nötig.</b> Die App ist nur eine Hilfe, alle Angaben sind ohne Gewähr.</p><p>Oben steht, ob du am gewählten Tag fliegen kannst:</p>${li(['<b>Ja:</b> mindestens 2 Stunden am Stück ist alles im grünen Bereich (am Tagesende reicht 1 Stunde).', '<b>Vielleicht:</b> es gibt ein Fenster, aber einzelne Werte sind grenzwertig.', '<b>Nein:</b> kein ausreichendes Fenster.', '<b>Vorbei:</b> für heute ist es zu spät.'])}<p>Die Karten weiter unten zeigen das Wichtigste in einer Zeile. Antippen klappt sie auf, und das bleibt so, bis du sie wieder schließt.</p><p>Unter <b>Ort ändern</b> siehst du alle deine Plätze mit heute und morgen. Antippen wechselt den Platz, mit <b>Orte löschen</b> räumst du auf. Dort gibst du auch an, bei welchen <b>Windrichtungen</b> du starten kannst. Passt der Wind nicht, warnt die App. Ja, Vielleicht oder Nein ändert das nicht.</p><p>Oben wählst du den Tag. Ab 3 Tagen im Voraus ist es nur eine Tendenz.</p><p><b>Windmodelle</b> zählt, wie viele Wettermodelle für sich allein Ja, Vielleicht oder Nein sagen. Je einiger, desto verlässlicher.</p><p><b>Start gegen SW</b> heißt: Der Wind kommt aus Südwest, du startest in diese Richtung.</p><p>Alle <b>Uhrzeiten</b> sind Ortszeit am gewählten Ort, nicht UTC. In NOTAM und amtlichem Flugwetter steht dagegen UTC: in Deutschland im Winter 1 Stunde dazurechnen, im Sommer 2.</p><p>Den <b>Ort</b> änderst du mit der Taste direkt unter dem Titel.</p><p>Mit dem Pfeil oben rechts lädst du neue Daten. „Stand“ zeigt, von wann sie sind.</p>`],
  jetzt: () => ['Gerade gemessen', `<p>Echte Messung der nächsten Station des Deutschen Wetterdienstes, die Wind misst. Keine Vorhersage.</p>${li(['<b>Wind:</b> Mittel der letzten 10 Minuten in 10 m Höhe.', '<b>Böen:</b> stärkste Böe der letzten Stunde.', '<b>Vergleich:</b> In Klammern steht, was ICON für jetzt vorhersagt. Weicht die Messung deutlich ab, stimmt die Vorhersage gerade nicht.'])}<p>Die Station steht nicht an deinem Platz. Je weiter weg und je hügeliger, desto weniger gilt der Wert. Schau vor Ort immer selbst auf den Windsack.</p><p>Stationen gibt es fast nur in Deutschland und nahe der Grenze. Die Werte sind oft 15 bis 45 Minuten alt.</p><p><b>Meine Wetterstation:</b> Tippe auf „+ Meine Wetterstation“ und füge den Link einer Station ein. Der Knopf öffnet sie im Browser. Ihre Werte zählen nicht für Ja oder Nein.</p>`],
  dwd: () => ['Amtliche Warnungen', `<p>Diese Warnungen gibt der Deutsche Wetterdienst für deine Gemeinde heraus, die App zeigt den Text unverändert.</p>${li([col('f1', 'Gelb:') + ' Wetterwarnung', col('fo2', 'Orange:') + ' markantes Wetter', col('f2', 'Rot:') + ' Unwetter'])}<p>Sie ändern Ja oder Nein nicht, denn sie gelten oft nur für Teile der Gemeinde oder größere Höhen. Lies deshalb den Text. Warnungen gibt es nur für Deutschland. Im Widget und in den Meldungen erscheinen sie nicht.</p>`],
  tl: () => ['Tagesverlauf', `<p>Jedes Feld ist eine Stunde. Die Zahl ist die Uhrzeit, zu der sie beginnt: <b>15</b> bedeutet 15 bis 16 Uhr.</p>${li([col('best', 'Am besten:') + ' die ruhigsten Stunden', col('mid', 'Gut:') + ' alles grün, aber näher an deinen Grenzen', col('marg', 'Grenzwertig:') + ' mindestens ein Wert ist gelb', col('no', 'Nicht fliegbar:') + ' mindestens ein Wert ist rot', col('short', 'Fenster zu kurz:') + ' die Stunde passt, aber zu wenige am Stück'])}<p>Heute siehst du nur die Stunden, die noch übrig sind. Gezeigt wird die Zeit von etwa 30 Minuten vor Sonnenaufgang bis 30 Minuten nach Sonnenuntergang.</p>`],
  kpi: () => ['Boden, Böen, Höhenwind', `<p>Die höchsten Werte im Flugfenster. Gibt es keins, gelten alle angezeigten Stunden.</p>${li([`<b>Boden:</b> mittlerer Wind in 10 m Höhe. Gut bis ${wl(LIM.ground[0])}, Grenze bis ${wl(LIM.ground[1])} km/h.`, `<b>Böen:</b> kurze Windspitzen am Boden. Gut bis ${wl(LIM.gust[0])}, Grenze bis ${wl(LIM.gust[1])} km/h.`, `<b>Höhenwind:</b> stärkster Wind bis zu deiner Flughöhe, gerade ${refT()} über Grund. Gut bis ${wl(LIM.alt[0])}, Grenze bis ${wl(LIM.alt[1])} km/h.`])}<p>Die <b>Flughöhe</b> stellst du in den Einstellungen ein. Sie zählt über Grund, also ab deinem Startplatz. Nimm die größte Höhe, auf die du steigen willst: Weiter oben weht es meist stärker, das Ergebnis wird dann strenger. Sie gilt auch für Widget und Meldungen.</p><p>Die Grenzen kannst du in den Einstellungen ändern.</p>`],
  neu: () => [`Neu in Version ${NEU}`, li(['<b>Neuer Reiter Flug (Beta):</b> Wähle ein Ziel und sieh, ob du hin und wieder zurück kommst, mit Wetter an beiden Orten, bester Höhe und bester Startzeit.', '<b>Einfach oder Erweitert:</b> Unter „Erweitert“ planst du bis zu 5 Zwischenziele mit Landung, Pause und Tanken.', '<b>Flug teilen:</b> Schicke deinen Ablauf mit Uhrzeiten an Mitflieger oder Familie.', '<b>Meine Routen:</b> Speichere bis zu 10 Routen und tausche sie als Datei mit anderen, auch mit anderen Apps (GPX, CUP, KMZ).', '<b>Reichweite:</b> Die Karte mit deiner Reichweite findest du jetzt im Reiter Flug unter „Erweitert“.', '<b>Wischen:</b> Zwischen Wetter, Flug und Einstellungen kannst du auch seitlich wischen.', '<b>Temperatur nach Höhe:</b> Neue Karte auf der Seite Wetter, mit Hinweis auf eine Inversion.', '<b>Seit Version 3.1:</b> Fehlen Werte zu Regen oder Gewitter, sagt die App höchstens Vielleicht.'])],
  scher: () => ['Scherwind und CAPE', `<p><b>Scherwind:</b> Nimmt der Wind bis ${hgt(150)} um mindestens ${wl(15)} km/h zu, bis ${hgt(300)} um ${wl(20)} km/h, oder dreht er stark, warnt die App. Dazwischen kann es turbulent sein, und oben kommst du gegen den Wind schlechter voran. Typisch ist das morgens und abends. Auf Ja oder Nein hat der Hinweis selbst keinen Einfluss.</p><p><b>CAPE:</b> Energie für Gewitter und starke Thermik. Unter 200 ruhig, ab 200 Vorsicht, über 500 nicht fliegbar.</p><p>Gezeigt wird der höchste Wert im Flugfenster. Gibt es keins, gelten alle angezeigten Stunden. Scherwind kommt aus dem Modell ICON, örtliche Effekte an Hügeln oder Waldkanten kennt es nicht.</p>`],
  hours: () => ['Stunde für Stunde', `<p>Jede Spalte ist eine Stunde. Nach links wischen zeigt weitere Stunden.</p>${li(['<b>Richtung:</b> Die Buchstaben sagen, woher der Wind kommt. Der Pfeil zeigt, wohin er weht. Rot heißt: passt nicht zu den Richtungen, die du für den Platz angegeben hast.', `<b>Böen:</b> Die Farbe zählt auch die Böigkeit, also Böen minus Wind. Gut bis ${wl(LIM.spread[0])}, Grenze bis ${wl(LIM.spread[1])} km/h.`, '<b>Höhenwind:</b> mittlerer Wert deiner gewählten Modelle in deiner Flughöhe. Ist es darunter stärker, zählt der stärkere Wert.', '<b>Regen:</b> Wahrscheinlichkeit. Ab 30 % gelb, ab 60 % oder bei vorhergesagtem Regen rot.', '<b>Sicht:</b> unter 3 km gelb, unter 1,5 km oder bei Nebel rot. Ein Strich heißt: keine Daten.'])}`],
  why: () => ['Warum?', `<p>Hier steht, welche Werte den Tag schwierig machen und zu welchen Uhrzeiten.</p>${li([col('f2', 'Zu viel:') + ' in diesen Stunden nicht fliegbar', col('f1', 'Grenze:') + ' möglich, aber mit Vorsicht'])}<p><b>Böigkeit</b> ist der Unterschied zwischen Böen und mittlerem Wind. Ein großer Unterschied bedeutet unruhige Luft.</p>`],
  air: () => ['Höhenwinde', `<p>Tippe oben eine Uhrzeit an. Jeder Balken zeigt den Wind in dieser Höhe über dem Boden, je länger, desto stärker.</p>${li([`Die gestrichelten Linien sind deine Grenzen: ${wl(LIM.alt[0])} und ${wl(LIM.alt[1])} km/h.`, `In ${hgt(10)} Höhe gelten deine Grenzen für Bodenwind: ${wl(LIM.ground[0])} und ${wl(LIM.ground[1])} km/h.`, 'Der Pfeil zeigt, wohin der Wind weht. Die Buchstaben sagen, woher er kommt.'])}<p><b>Scherwind:</b> Nimmt der Wind bis ${hgt(150)} um mindestens ${wl(15)} km/h zu, bis ${hgt(300)} um ${wl(20)} km/h, oder dreht er stark, warnt die App. Dazwischen kann es turbulent sein, und oben kommst du gegen den Wind schlechter voran. Typisch ist das morgens und abends. Auf Ja oder Nein hat der Hinweis selbst keinen Einfluss.</p><p>Für Ja oder Nein zählt der Wind bis zu deiner Flughöhe, gerade ${refT()} über Grund. Die Höhen darüber sind nur zur Info.</p>`],
  tempo: () => ['Dein Tempo', `<p>So schnell bist du über dem Boden, wenn du genau gegen oder genau mit dem Wind fliegst. Die Uhrzeit wählst du bei den Höhenwinden.</p>${li([col('f0', `ab ${wl(20)} km/h:`) + ' du kommst gut zurück', col('f1', `${wl(10)} bis ${wl(20)} km/h:`) + ' der Rückweg dauert lange, Sprit einplanen', col('f2', `unter ${wl(10)} km/h:`) + ' du kommst kaum oder gar nicht voran'])}<p>Bei einer Minuszahl würdest du rückwärts getragen.</p><p>${VS ? `<b>Trimmer zu</b> ist dein langsames Tempo (${wv(VA)} km/h), <b>offen</b> das schnelle mit offenem Trimmer oder beschleunigt (${wv(VS)} km/h).` : `Gerechnet wird mit ${wv(VA)} km/h Eigengeschwindigkeit.`} ${VA === 38 || VS === vsOf(null) ? 'Startwerte sind nur geschätzt, jeder Schirm ist anders.' : ''} Miss je Trimmerstellung per GPS einmal gegen und einmal mit dem Wind: Der Mittelwert ist dein Wert. Eintragen kannst du ihn in den Einstellungen.</p><p>Plane den Rückweg lieber mit dem langsamen Tempo, dann hast du mit offenem Trimmer noch Reserve. Wie du bei Turbulenz trimmst und beschleunigst, steht im Handbuch deines Schirms.</p>`],
  cmp: () => ['Modellvergleich', `<p>Jedes Wettermodell rechnet anders. Liegen die Balken nah beieinander, ist die Vorhersage sicherer.</p>${li(['<b>ICON (D2/EU):</b> Deutscher Wetterdienst, für die ersten 2 Tage sehr fein aufgelöst', '<b>AROME/ARPEGE:</b> Frankreich, in Frankreich und Umgebung ebenfalls fein', '<b>ECMWF:</b> europäisches Modell, gut für mehrere Tage', '<b>GFS:</b> USA, eher grob', '<b>UKMO:</b> Großbritannien, anfangs ausgeschaltet', '<b>MOSMIX:</b> Punktprognose des DWD für die nächste Station, anfangs ausgeschaltet'])}<p>Mit den <b>Schaltern</b> bestimmst du, welche Modelle für Ja, Vielleicht oder Nein zählen:</p>${li(['Für den Höhenwind gilt der mittlere Wert aller eingeschalteten Modelle. Mit mehreren bist du sicherer, weil ein Ausreißer weniger ausmacht.', 'Bodenwind und Böen kommen von ICON. Schaltest du ICON aus, gilt der mittlere Wert der übrigen.', 'MOSMIX zählt nur für Boden und Böen, und nur wenn es dort mehr Wind erwartet. Es ist oft strenger.', 'Regen, Wolken und Temperatur kommen immer von ICON, Thermik von GFS.'])}<p>Der Balken reicht vom schwächsten bis zum stärksten Höhenwind des Tages. Ja, Vielleicht und Nein bewerten hier nur den Wind, nicht Regen oder Nebel.</p>`],
  sun: () => ['Sonne', li(['<b>Aufgang und Untergang</b> für deinen Ort. Der orange Punkt zeigt, wo die Sonne gerade steht.', '<b>+30 min:</b> 30 Minuten nach Sonnenuntergang. Länger gehen die Flugfenster in der App nicht.', '<b>Dämmerung:</b> Ende der bürgerlichen Dämmerung, danach wird es richtig dunkel.'])],
  tprof: () => ['Temperatur nach Höhe', `<p>Die Linie zeigt, wie warm es in welcher Höhe über dem Boden ist. Tippe oben eine Uhrzeit an.</p>${li(['<b>Normal</b> wird es nach oben kälter, etwa 0,6 bis 1 Grad je 100 m. So siehst du, wie warm du dich anziehen musst. Der Fahrtwind kommt noch dazu.', '<b>Inversion:</b> Hier wird es nach oben wärmer statt kälter. Darunter ist die Luft meist ruhig, aber oft dunstig. An der Grenze kann sich der Wind plötzlich ändern.', '<b>Blaue Punkte:</b> Dort ist es unter 0 Grad. In Wolken und Regen kann sich dann Eis bilden.'])}<p>Die Werte kommen aus dem Modell ICON. Dünne Kaltluftschichten in Tälern erkennt es oft nicht. Auf Ja oder Nein hat diese Karte keinen Einfluss.</p>`],
  wolken: () => ['Bewölkung', `<p>Die Karte zeigt den Himmel wie im Querschnitt: oben hohe, unten tiefe Wolken. Die Zahl sagt, wie viel Prozent des Himmels bedeckt sind.</p>${li(['<b>Tiefe Wolken</b> sind für dich am wichtigsten. Sie begrenzen, wie hoch du fliegen kannst.', '<b>Mittlere und hohe Wolken</b> stören kaum, dämpfen aber die Thermik.', '<b>Gesamt</b> ist nicht die Summe, weil sich die Schichten überdecken.', '<b>Untergrenze:</b> grobe Schätzung über dem Boden aus Temperatur und Taupunkt. Sie erscheint ab 20 % tiefer Bewölkung und ist bei Hochnebel oft falsch. Gelb heißt: evtl. sehr tief.'])}<p>Schau vor dem Start immer selbst nach oben.</p>`],
  mos: () => ['MOSMIX vor Ort', `<p>MOSMIX ist die Punktprognose des Deutschen Wetterdienstes. Sie nimmt die Modelle ICON und ECMWF und korrigiert sie mit den Erfahrungen aus echten Messungen, passend zu einer Station in deiner Nähe.</p>${li(['Die farbige Zeile ist MOSMIX, darunter steht zum Vergleich ICON in Grau.', 'Sagen beide dasselbe, kannst du der Vorhersage eher trauen.', 'Erwartet MOSMIX im Flugfenster mehr Wind, als deine Grenzwerte erlauben, steht oben eine Warnung.', 'Die Station kann freier oder geschützter liegen als dein Startplatz.'])}<p>Auf Ja, Vielleicht oder Nein hat MOSMIX nur Einfluss, wenn du es im Modellvergleich einschaltest. Höhenwind liefert es nicht. Die App sucht zu jedem Ort selbst die nächste Station bis 30 km. Gibt es keine, fehlt diese Karte.</p>`],
  therm: () => ['Thermik', `<p>Die Sonne heizt den Boden auf, warme Luft steigt in Blasen auf. Unter dem Motorschirm spürst du das als Ruckeln, Steigen und Sinken.</p>${li([`${col('h0', 'Ruhig:')} kaum etwas zu spüren, angenehm zum Motorfliegen.`, `${col('h1', 'Leicht:')} ab ${de(TH[0])} m/s, es schaukelt etwas.`, `${col('h2', 'Mäßig:')} ab ${de(TH[1])} m/s, deutlich unruhig, macht weniger Spaß.`, `${col('h3', 'Stark:')} ab ${de(TH[2])} m/s, kräftige Turbulenz möglich, besser auf ruhigere Stunden warten.`])}<p>Die Zahl ist ein Mittelwert. Einzelne Aufwinde können etwa doppelt so stark sein. Berechnet aus der Erwärmung am Boden und der Höhe der durchmischten Luft im Modell GFS, die Stufen sind mein Richtwert.</p><p>Starke Thermik gilt als grenzwertig, dann steht dort höchstens „Vielleicht“. „Am besten“ bevorzugt immer ruhige Stunden. Ruhig ist es meist früh am Morgen und am Abend.</p><p>Auch Wind über Bäumen und Hügeln macht die Luft unruhig. Das steht bei „Böen“, nicht hier.</p>`],
  luft: () => ['Luft und Wolken', li([`<b>Gefühlt im Flug:</b> kälteste Stunde mit Fahrtwind, erscheint bis 10 °C.`, '<b>Taupunktabstand:</b> Temperatur minus Taupunkt. Je kleiner, desto feuchter die Luft. Unter 2 °C kann Nebel entstehen.', '<b>Wolkenuntergrenze:</b> grob aus dem Taupunktabstand berechnet. Bei Hochnebel oft falsch, also nach oben schauen.', '<b>QNH:</b> Luftdruck auf Meereshöhe zum Einstellen des Höhenmessers.', '<b>Nullgradgrenze:</b> Höhe, ab der es friert.', '<b>CAPE:</b> Energie für Gewitter und starke Thermik. Unter 200 ruhig, ab 200 Vorsicht, über 500 nicht fliegbar.'])],
  ziel: () => ['Dein Flug', `<p>Die App rechnet einen Flug geradeaus von Ort zu Ort und auf Wunsch wieder zurück, mit dem Wetter an jedem Ort zur passenden Uhrzeit.</p>${li(['<b>Start:</b> Jede Route hat ihren eigenen Startplatz, unabhängig vom Ort auf der Seite Wetter. Beim Importieren ist es der erste Punkt der Datei. Ändern kannst du ihn oben auf der Seite Flug.', '<b>Beste Höhe:</b> Weiter oben weht meist mehr Wind. Gegen den Wind ist deshalb oft tief besser, mit dem Wind hoch. Gerechnet wird mit ICON.', '<b>Steigen:</b> Eingerechnet sind 1,5 m pro Sekunde.', '<b>Zuschlag:</b> Zeit und Sprit enthalten 10 % für Kurven und Umwege.', '<b>Pause am Ziel:</b> Ohne Pause drehst du am Ziel um. Mit Pause steigst du danach neu auf.', '<b>Zwischenziele:</b> Bis zu 5 Orte, die du überfliegst oder an denen du landest. Mit den Pfeilen änderst du die Reihenfolge.', '<b>Tanken:</b> Du gibst an, wie viele Liter du an einem Stopp dazutankst, also zusätzlich zum Rest im Tank. Unter „Sprit beim Start“ stellst du ein, wie viel beim Start im Tank ist. Deine Reserve bleibt immer übrig. Ob es am Stopp Sprit gibt, weiß die App nicht.', '<b>Farbe der Linie:</b> Grün heißt, der Flug passt. Orange ist grenzwertig, Rot geht nicht. Bei Grau fehlen Wetterdaten. Die Farbe gilt für den ganzen Flug.', '<b>Pfeil ↩ auf der Karte:</b> Das ist dein spätester Umkehrpunkt. Bis dort kannst du abbrechen und auf gerader Linie zum Startplatz zurück, mit Reserve und bei Tageslicht. Danach reicht es nicht mehr. Ohne Pfeil kannst du entweder immer umkehren oder gar nicht, das steht dann unter dem Ablauf. Bei „Nur hin“ gibt es keinen Umkehrpunkt.', '<b>Unterwegs gelandet:</b> Tippe auf „Gelandet“ und trage ein, was im Tank ist. Danach kannst du den Rest des Flugs ändern oder direkt nach Hause planen.', '<b>Meine Routen:</b> Bis zu 10 Routen, jede mit Startplatz, Zwischenzielen und Tanken. Dateien aus anderen Apps kannst du importieren (GPX, CUP, KMZ, KML). Lange Strecken kürzt die App auf die wichtigsten Punkte. Enthält die Datei nur Orte, zum Beispiel Burgen, tippst du sie in deiner Reihenfolge an.', '<b>Ja oder Nein:</b> Wind, Böen, Regen und Sicht müssen auf jedem Abschnitt an beiden Enden passen, mit deinen Grenzwerten.'])}<p><b>Mindesthöhe in Deutschland:</b> über Städten und anderen dicht besiedelten Gebieten 300 m über dem höchsten Hindernis im Umkreis von 600 m, sonst 150 m über Grund oder Hindernis. Ein Kirchturm oder Windrad zählt also mit. In anderen Ländern und Schutzgebieten können andere Regeln gelten.</p><p>Die App kennt keine Lufträume, keine Hindernisse und keine Landeerlaubnis. Das Wetter zwischen den Orten kann anders sein.</p>`],
  hilfe: () => ['So funktioniert „Flug“', `<p>Hier siehst du, ob ein Flug zu deinem Ziel passt: Strecke, Flugzeit, Sprit und das Wetter an jedem Ort.</p>${li(['<b>1. Start und Ziel:</b> Wähle deinen Startplatz und dein Ziel. Dann tippst du an, wann du losfliegen willst. Grün passt, Orange ist grenzwertig, Rot geht nicht.', '<b>2. Einfach oder Erweitert:</b> „Einfach“ rechnet nur von Start zu Ziel. Unter „Erweitert“ kommen Zwischenziele, Tanken, Höhen, Reichweite und Routen aus anderen Apps dazu.', '<b>3. Schirm und Motor:</b> Tempo, Tank und Verbrauch trägst du einmal in den Einstellungen ein.', '<b>4. Karte:</b> Tippe darauf, dann wird sie groß.'])}<p><b>Beta</b> heißt: Der Teil ist neu und noch wenig erprobt. Alle Angaben sind ohne Gewähr. Luftraum und Wetter prüfst du bitte selbst.</p><p>Diese Erklärung findest du immer über das i neben „Flug“.</p>`],
  weit: () => ['Reichweite', `<p>So weit kommst du bei diesem Wind <b>hin und wieder zurück</b>, mit Sprit für den Rückweg und deiner Reserve.</p>${li(['<b>Zuerst gegen den Wind</b> ist sicherer: Der Heimweg geht schneller als der Hinweg.', '<b>Zuerst mit dem Wind</b> bist du schnell weit weg. Der Heimweg dauert dann viel länger, deshalb musst du früh umkehren.', '<b>Wind:</b> der stärkste Höhenwind während des Flugs, bis zu deiner Flughöhe. Nur für die Umkehrzeit gegen den Wind zählt der schwächste. Lässt der Wind nach, fehlt dir sonst der Rückenwind auf dem Heimweg.', '<b>Trimmer:</b> Offen bist du schneller, brauchst aber mehr Sprit. Bei wenig Wind kommst du mit geschlossenem Trimmer meist weiter, bei viel Gegenwind kann offen besser sein.', '<b>Form:</b> Bei wenig Wind ist die Fläche fast rund. Je stärker der Wind, desto schmaler wird sie in Windrichtung.', '<b>Flugzeit:</b> endet mit dem Sprit oder mit dem Flugfenster, je nachdem, was früher kommt.'])}<p>Gerechnet wird geradeaus und auf gleicher Höhe. Steigen, Kurven, Umwege und Landeanflug kosten zusätzlich Sprit, dafür ist die Reserve da. Die Karte prüft weder Luftraum noch Gelände oder Landeplätze.</p><p><b>Verlass dich in der Luft auf Tankanzeige, Uhr und GPS, nicht auf diese Karte.</b></p>`],
  mot: () => ['Meine Motoren', `${li(['<b>Tankinhalt:</b> wie viel Sprit du für den Flug einfüllst, nicht wie viel hineinpasst.', '<b>Verbrauch:</b> Liter pro Stunde im Geradeausflug. So misst du ihn: volltanken, eine Stunde normal fliegen, nachtanken. Was hineinpasst, ist dein Verbrauch.', '<b>Trimmer offen:</b> Schneller fliegen kostet mehr Sprit. Kennst du den Wert nicht, lass das Feld leer. Dann schätzt die App ihn vorsichtig aus deinen beiden Geschwindigkeiten.', '<b>Reserve:</b> bleibt im Tank und wird für die Reichweite nicht verplant.'])}<p>Der Verbrauch hängt auch von Gewicht, Schirm und Trimmer ab. Miss lieber mehrmals und nimm den höheren Wert.</p><p><b>Mehrere Motoren:</b> Lege mit „Weiteren Motor anlegen“ einen zweiten an. Dann tippst du den Motor an, mit dem du fliegst.</p><p>Alle Angaben zu Sprit, Flugzeit und Reichweite sind ohne Gewähr.</p>`],
  links: () => ['Vor dem Start prüfen', `<p>Beide Tasten öffnen Windy für deinen Ort.</p>${li(['<b>Windkarte:</b> Wind in der ganzen Region', '<b>Regenradar:</b> wo es gerade regnet'])}<p>Die App prüft weder Luftraum noch NOTAM. Das musst du vor jedem Flug selbst tun.</p>`],
  set: () => ['Grenzwerte und Schirm', `<p>Hier legst du fest, ab wann ein Wert gelb oder rot wird. Danach richten sich alle Farben und das Ja oder Nein.</p>${li(['<b>grün bis:</b> bis hier ist alles gut', '<b>gelb bis:</b> bis hier grenzwertig, darüber rot', '<b>Böigkeit:</b> Böen minus mittlerer Wind', '<b>Eigengeschwindigkeit:</b> dein Tempo bei Windstille, einmal mit geschlossenem und einmal mit offenem Trimmer. Nur für „Dein Tempo“ und die gefühlte Temperatur, nicht für Ja oder Nein'])}<p><b>Mehrere Schirme:</b> Jeder Schirm hat eigene Grenzwerte und Tempi. Lege mit „Weiteren Schirm anlegen“ einen zweiten an. Dann tippst du den Schirm an, mit dem du gerade fliegst. Er gilt an allen Plätzen.</p><p>„Standard“ stellt alles auf die Anfangswerte zurück.</p>`] };
let iq0 = '', hilfZu = false; // zuletzt geöffnete Erklärung; Hilfe in dieser Sitzung schon gezeigt
function hilfe() { if (page !== 'f' || hilfZu || store.get('hilfe') || document.querySelector('dialog[open]')) return; hilfZu = true; info('hilfe'); } // beim ersten Besuch, bis „Verstanden“ getippt ist
function info(k) { const [t, b] = INFO[k](); iq0 = k; $('#ih').textContent = t; $('#ib').innerHTML = ul(b); $('#ix').textContent = k === 'routen' || k === 'oliste' ? 'Fertig' : 'Verstanden'; $('#info').showModal(); $('#ib').scrollTop = 0; }
// ---- Drei Seiten: w = Wetter, f = Flug, e = Einstellungen
let page = 'w'; const pageY = { w: 0, f: 0, e: 0 };
function go(p) {
  if (p === page) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
  pageY[page] = scrollY; page = p; $('#pw').hidden = p !== 'w'; $('#pf').hidden = p !== 'f'; $('#pe').hidden = p !== 'e'; document.body.classList.toggle('pe', p === 'e');
  document.querySelectorAll('[data-pg]').forEach(b => b.dataset.pg === p ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); if (p === 'f') { flugDraw(); setTimeout(hilfe); } scrollTo(0, pageY[p]);
}
$('#pf').addEventListener('click', e => { const b = e.target.closest('[data-xp]'); if (!b) return; setXP(b.dataset.xp === '1'); if (b.className) scrollTo(0, 0); });
$('#nav').onclick = e => { const b = e.target.closest('[data-pg]'); if (b) go(b.dataset.pg); };
window.closeInfo = () => { for (const k of ['#info', '#pick', '#big']) if ($(k).open) { $(k).close(); return true; } if (page !== 'w') { go('w'); return true; } return false; }; // für die Zurück-Taste
const RI = { therm: 'therm', alt: 'wind', gust: 'gust', spread: 'gust', ground: 'flag', rain: 'rain', storm: 'storm', vis: 'eye', cloud: 'cloud', norain: 'rain', nostorm: 'storm', gdis: 'gust' };
function why(d) {
  const re = reasons(d);
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? 'Worauf achten?' : 'Warum?', '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? 'Zu viel' : /^(norain|nostorm|gdis)$/.test(x.k) ? 'Vorsicht' : 'Grenze'}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? 'Wind und Regen im grünen Bereich (Sicht: keine Daten)' : 'Wind, Regen und Sicht im grünen Bereich'}</div><em class="t0">Gut</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const hrs = (n, label, body) => `<div class="hrs" style="--c:${Math.ceil(n / (n <= 7 ? 1 : n <= 14 ? 2 : 3))}" role="group" aria-label="${label}">${body}</div>`; // alle Stunden auf einen Blick, in höchstens drei Reihen
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
const TLV = [1500, 1000, 750, 500, 300, 150, 0], gr = t => `${r0(t)}`.replace('-', '−') + '°';
function tempProf(d, T, k, chips) { // Temperatur vom Boden bis 1500 m für dieselbe Stunde wie die Höhenwinde
  const h = raw.models.icon_seamless.hourly, tab = TLV.map(z => [z, d.rows.map(r => tempAt(h, r.i, d.elev, z))]).filter(x => x[1].some(t => t != null)); if (tab.length < 3) return '';
  const all = tab.flatMap(x => x[1]).filter(t => t != null), lo = Math.min(...all) - 1, hi = Math.max(...all) + 1, pc = t => ((t - lo) / (hi - lo) * 100).toFixed(1), n = tab.length, P = tab.map(([z, c], i) => [c[k], i]).filter(p => p[0] != null);
  const inv = inversion(tab.slice().reverse().map(([z, c]) => [z, c[k]])), name = z => z ? hgt(z) : 'Boden', now = tab.at(-1)[1][k], up = tempAt(h, d.rows[k].i, d.elev, REF);
  return fold('tprof', 'temp', 'Temperatur nach Höhe', now == null || up == null ? 'Vom Boden bis in die Höhe' : `Am Boden ${gr(now)}, in ${refT()} ${gr(up)}`, 'tprof', `<p class="s ld">ICON in °C, Höhe über Grund</p>${chips}<div class="tpf"><div class="tpl"><svg viewBox="0 0 100 ${n}" preserveAspectRatio="none" aria-hidden="true">${lo < 0 && hi > 0 ? `<path class="n" d="M${pc(0)} 0V${n}"/>` : ''}<path d="M${P.map(([t, i]) => `${pc(t)} ${i + .5}`).join('L')}"/></svg>${lo < 0 && hi > 0 ? `<s style="left:${pc(0)}%">0°</s>` : ''}</div>${tab.map(([z, c]) => `<div class="tpr"><span>${name(z)}</span><div>${c[k] == null ? '' : `<i${c[k] < 0 ? ' class="f"' : ''} style="left:${pc(c[k])}%"></i>`}</div><b>${c[k] == null ? '–' : gr(c[k])}</b></div>`).join('')}</div>
${inv ? `<p class="sj"><b>Inversion um ${hr(T)} Uhr:</b> ${inv.from ? `Von ${hgt(inv.from)} bis ${hgt(inv.to)}` : `Vom Boden bis ${hgt(inv.to)}`} wird es wärmer statt kälter.</p>` : ''}<details class="tab"><summary>Alle Stunden als Tabelle</summary><div class="sc"><table class="m"><tr><th>Zeit</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${name(z)}</th>${c.map(t => `<td class="tn">${t == null ? '–' : gr(t)}</td>`).join('')}</tr>`).join('')}</table></div></details>`);
}
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = hrs(d.rows.length, 'Uhrzeit wählen', d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.show}"></i>${hr(r.T)}</button>`).join(''));
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${hgt(z)}</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? wv(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${wl(v)}</s></u>`).join('');
  const full = `<details class="tab"><summary>Alle Stunden als Tabelle</summary><div class="sc"><table class="m"><tr><th>Zeit</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${hgt(z)}</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${wv(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [['Trimmer zu', VA], ['offen', VS]] : [['Tempo', VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => wv(v).replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${hgt(z)}</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${wv(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? 'Gegen den Wind kommst du nicht voran' : !VS ? `Gegen den Wind mindestens ${wv(slow[0])} km/h` : slow[0] <= 0 ? 'Gegen den Wind nur mit offenem Trimmer' : `Gegen den Wind ${wv(slow[0])} bis ${wv(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', 'Höhenwinde', `Höchstens ${wv(Math.max(...shown(d).map(r => r.alt)))} km/h bis ${refT()} Höhe`, 'air', `<p class="s ld">ICON in km/h, Höhe über Grund</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>bis ${wl(LIM.alt[0])}</span><span><i class="f1"></i>bis ${wl(LIM.alt[1])}</span><span><i class="f2"></i>über ${wl(LIM.alt[1])}</span><span>Für ${hgt(10)} gelten deine Bodenwind-Grenzen (${LIM.ground.map(wl).join(' und ')}).</span><span>Der Pfeil zeigt, wohin der Wind weht.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Scherwind um ${hr(T)} Uhr:</b> am Boden ${wv(d.rows[k].gi)} km/h, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}${tempProf(d, T, k, chips)}
${sp ? fold('tempo', 'speed', `Dein Tempo um ${hr(T)} Uhr`, slowT, 'tempo', `<p class="s ld">km/h über Grund, bei ${wv(VA)}${VS ? ' (Trimmer zu) und ' + wv(VS) + ' (offen)' : ''} km/h Eigengeschwindigkeit</p><div class="sp spk"><div><span></span><span></span><b>gegen</b><em>mit</em></div></div>${sp}<p class="s">Gegen den Wind: grün ab ${wl(20)}, gelb ab ${wl(10)}, rot darunter. Bei 0 oder weniger kommst du nicht mehr voran.</p>`) : ''}</div>`;
}
// ---- Reichweite hin und zurück
const dur = h => { const m = Math.floor(h * 12 + 1e-6) * 5; return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`; };
const far = km => WU === 'kn' ? Math.floor(km / 1.852) + ' NM' : Math.floor(km) + ' km';
const motorsAll = () => { // frühere Testfassung: ein einzelner Motor in motor
  const L = store.get('motors'), o = store.get('motor'), A = Array.isArray(L) ? L : o ? [{ ...o, id: 1 }] : [];
  return A.filter(m => m && m.id > 0 && m.tank > 0 && m.use > 0 && m.res >= 0 && m.res < 100).map((m, i) => ({ ...m, name: String(m.name || (i ? `Motor ${m.id}` : 'Mein Motor')) }));
};
const motor = () => { const A = motorsAll(), n = store.get('mot'); return A.find(m => m.id === n) || A[0] || null; }, fuelH = (m, use = m.use) => m.tank * (1 - m.res / 100) / use;
// Trimmer offen: schneller, aber mehr Verbrauch. Fehlt der Wert, vorsichtig geschätzt: Leistung wächst stärker als das Tempo
const trimO = () => !!VS && !!store.get('trim'), useO = m => m.useO || Math.ceil(m.use * (VS / VA) ** 1.5 * 10 - 1e-6) / 10;
let area = null, rmap = null; // area: Werte für die Karte
function plan(d, T) { // Flug ab der gewählten Stunde; Zeit begrenzen Sprit und Flugfenster
  const m = motor(), w = d.wins.find(([a, b]) => T + H > a && T < b); if (!m || !w) return null;
  const o = trimO(), V = o ? VS : VA, use = o ? useO(m) : m.use, start = Math.max(T, w[0], d.k === 0 ? nowL() : 0), left = (w[1] - start) / H, fuel = fuelH(m, use), t = Math.min(left, fuel);
  const R = d.rows.filter(r => r.T + H > start && r.T < start + t * H), r = R.slice().sort((a, b) => b.alt - a.alt)[0]; if (!r || t < .5) return { m, short: true };
  const p = profile(raw.models.icon_seamless.hourly, r.i, d.elev, REF), dir = p && p.d != null ? p.d : r.dir;
  return { m, t, start, end: w[1], byWin: left < fuel, W: r.alt, dir, V, use, est: o && !m.useO, back: V - r.alt, x: reach(V, r.alt, t, Math.min(...R.map(q => Math.min(q.lo, q.g, q.gi)))) };
}
function range2(d, T, zeit = '') { // zeit: ohne Ziel wählt man die Stunde hier
  area = null; const m = motor(), box = (sub, body) => fold('weit', 'range', `Reichweite ab ${hr(T)} Uhr`, sub, 'weit', (m ? zeit : '') + body);
  if (!m) return box('Wie weit komme ich und komme ich zurück?', '<p class="s ld">Dafür braucht die App deinen Tankinhalt und deinen Verbrauch.</p><button class="btn" data-mot>Motor eintragen</button>');
  if (!d.wins.length) return box('Kein Flugfenster an diesem Tag', '<p class="s ld">Eine Reichweite gibt es nur für Stunden, in denen du fliegen kannst.</p>');
  const p = plan(d, T); if (!p) return box('Diese Stunde ist nicht fliegbar', '<p class="s ld">Eine Reichweite gibt es nur für Stunden, in denen du fliegen kannst.</p>');
  if (p.short) return box('Zu wenig Zeit oder Sprit für einen Streckenflug', '');
  if (p.back < 10) return box('Zu viel Wind für einen Streckenflug', `<p class="s ld"><b class="t2">Gegen den Wind bleiben dir nur ${wv(Math.max(0, p.back))} km/h.</b> Bleib am Platz, der Heimweg ist nicht sicher.</p>`);
  const note = [...(motorsAll().length > 1 ? [esc(p.m.name)] : []), ...(p.est ? ['geschätzt'] : [])];
  area = p; const c = (n, v, e, l) => `<div><span>${n}</span><small>Umkehren nach</small><b>${v}</b><em class="t${l}">${e}</em></div>`;
  return box(`Hin und zurück bis ${far(p.x.r(0))} entfernt`, `<div class="kx kr">${c('Zuerst gegen den Wind', dur(p.x.head), 'Besser', 0)}${c('Zuerst mit dem Wind', dur(p.x.tail), p.back < 20 ? 'Langer Rückweg' : 'Früh umkehren', 1)}</div><p class="s">Kehre um, sobald die Zeit abgelaufen <b>oder</b> die Entfernung erreicht ist, je nachdem, was zuerst kommt.</p>
<div id="rk"><div id="rm" role="img" aria-label="Karte mit der Reichweite"></div>${GK('r')}${p.W >= 1 && p.dir != null ? `<div class="rw">${arrow(p.dir)}<span>${dirN(p.dir)} ${wv(p.W)} km/h</span></div>` : ''}</div>
<div class="kv"><div><span>Flugzeit höchstens</span><b>${dur(p.t)}</b></div><div><span>Spätestens landen</span><b>${hm(p.start + Math.floor(p.t * 12 + 1e-6) * 5 * MIN)} Uhr</b></div><div><span>In Windrichtung</span><b>${far(p.x.r(0))}</b></div><div><span>Quer zum Wind</span><b>${far(p.x.r(Math.PI / 2))}</b></div></div>
<p class="s">${p.byWin ? `Begrenzt durch das Flugfenster bis ${hm(p.end)} Uhr, der Sprit würde länger reichen.` : `Begrenzt durch den Sprit, ${p.m.res} % Reserve bleiben im Tank.`} Gerechnet mit ${wv(p.V)} km/h Eigengeschwindigkeit (${esc(wingNow().name)}) und ${lit(p.use)} Litern pro Stunde${note.length ? ` (${note.join(', ')})` : ''}.</p>${p.est ? '<p class="s">Miss deinen Verbrauch mit offenem Trimmer und trage ihn in den Einstellungen ein, dann stimmt die Reichweite besser.</p>' : ''}<p class="s"><b>Sprit und Reichweite ohne Gewähr.</b> In der Luft zählen Tankanzeige, Uhr und GPS. Luftraum, Gelände und Landeplätze prüfst du selbst.</p>`);
}
// ---- Seite Flug: Startzeit, Ziel, Reichweite
// Der Startplatz gehört zur Route und ist unabhängig vom Ort auf der Seite Wetter. start: {lat, lon, name, e: selbst gewählt}, null: noch keine Route, dann wird der Wetterort vorgeschlagen
let start = null, own = false, W0 = null, dayC = {}; // own: gerade gilt ein Startplatz mit eigenem Wetter, W0: Werte der Seite Wetter in dieser Zeit
function sSet(p, e) { const s = p && zp0(p); if (!(s && start && samePlace(s, start))) { zab = null; store.set('zab', null); } start = s ? { ...s, e } : null; store.set('zstart', start); }
function sDays(g) { // Tage am Startplatz, kurz gemerkt
  const k = JSON.stringify([start.lat, start.lon, g.at, Math.floor(clock() / MIN), LIM, USE, REF]); if (dayC.k !== k || dayC.g !== g) { let d = null; try { d = evaluate(g, nowL(), LIM); } catch { } dayC = { k, g, d }; } return dayC.d;
}
function imFlug(fn) { // fn mit Ort, Wetter und Tagen des Startplatzes ausführen. Nur für Code ohne await
  const v = [place, raw, view, last, fresh, own, W0, LAT, LON, TZ], w = W0 || { place, raw, view, last, fresh, g: [LAT, LON, TZ] }; W0 = w;
  if (start && (w.fresh || !samePlace(start, w.place))) {
    const g = ZW[pk(start)]; own = true; fresh = false; place = (store.get('places') || []).find(p => samePlace(p, start)) || start; place = { ...place, name: start.name };
    raw = g && !g.err ? g : null; setPlace(start.lat, start.lon, raw && raw.tz); last = raw && sDays(raw); view = last && (last[sel ?? 0] || last[0]) || null;
  } else { own = false; ({ place, raw, view, last, fresh } = w); setPlace(...w.g); }
  try { return fn(); } finally { [place, raw, view, last, fresh, own, W0] = v; setPlace(v[7], v[8], v[9]); }
}
let ziel = null, stops = [], ZW = {}, zjob = null, zmap = null, zline = null; // stops: Zwischenziele {lat, lon, name, k: 0 überfliegen, 1 landen, 2 tanken, p: Pause, l: Liter}, ZW: Wetter je Ort
const volle = t => Math.round(t / 6e4) * 6e4; // auf die volle Minute
const okZ = z => z && isFinite(z.lat) && isFinite(z.lon) && z.name ? z : null, ZLO = [150, 200, 300, 400, 500], ZHI = [500, 600, 800, 1000, 1500], ZST = [0, .25, .5, 1, 2, 3];
const pickN = (k, A, d) => A.includes(store.get(k)) ? store.get(k) : d, zLo = () => pickN('zlo', ZLO, 300), zHi = () => pickN('zhi', ZHI, 1000), zSt = () => pickN('zst', ZST, 0), ZLI = [...Array(20).keys()].map(i => i + 1), VOLL = 99, zTk = () => pickN('ztk', [0, ...ZLI, VOLL], 0), zT0 = () => pickN('zt0', [...ZLI, VOLL], VOLL), zRw = () => { const v = pickN('zrw', [0, 1, 2], 0); return v === 1 && !stops.length ? 0 : v; }; // Rückweg: 0 direkt, 1 über die Zwischenziele, 2 nur hin
const ZMAX = 5; // so viele Zwischenziele
const okS = A => (Array.isArray(A) ? A : []).filter(okZ).slice(0, ZMAX).map(s => ({ lat: +s.lat, lon: +s.lon, name: String(s.name), k: [0, 1, 2].includes(s.k) ? s.k : 1, p: ZST.slice(1).includes(s.p) ? s.p : .5, l: ZLI.includes(s.l) || s.l === VOLL ? s.l : 5 })); // l: Liter tanken, VOLL: voll
const zPts = () => [...stops, ziel], zFull = () => { const n = stops.length, a = Array.from({ length: n + 2 }, (_, i) => i), v = zRw(); return v === 2 ? a : v ? [...a, ...a.slice(1, -1).reverse(), 0] : [...a, 0]; }; // 0: Startplatz
// Unterwegs gelandet: zab {n: Stelle in der Route, day, p: Startplatz, r: Rest im Tank, l: getankt, h: direkt nach Hause}. Gilt nur heute
let zab = null; const zN = () => zab && ziel && view && view.k === 0 && zab.day === view.day && zab.p === pk(place) && zab.n > 0 && zab.n < zFull().length - 1 ? zab.n : 0, zZ = () => stops.length + 1, zHeim = () => !!(zN() && zab.h);
const zSeq = () => { const q = zFull(), n = zN(); return zHeim() ? [q[n], 0] : q.slice(n); };
const zP = i => i ? zPts()[i - 1] : place, zKm = () => { const q = zSeq(); return q.slice(1).map((b, i) => distKm(zP(q[i]), zP(b))); };
const mins = h => { const m = Math.max(1, Math.round(h * 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? m % 60 + ' min' : ''}`.trim(); }, kmT = km => WU === 'kn' ? de(km / 1.852) + ' NM' : (km < 10 ? de(km) : r0(km)) + ' km';
const up1 = v => de(Math.ceil(v * 10 - 1e-6) / 10); // Bedarf immer aufrunden
const zGet = p => { const g = ZW[pk(p)]; return g && clock() - (g.try || g.at) < H ? g : null; }, zReady = () => zPts().every(p => { const g = zGet(p); return g && !g.err; }), zErr = () => zPts().find(p => (zGet(p) || {}).err);
const zFar = () => zPts().some(p => distKm(place, p) > 200), zNear = () => zKm().some(k => k < 1);
async function zfetch(p) { // Wetter für einen Ort der Route
  const got = { at: clock(), models: {}, mos: null, mosErr: false, tz: null, failed: [] };
  try {
    await Promise.all([...new Set(['icon_seamless', 'gfs_seamless', ...USE])].filter(m => MODELS[m]).map(async m => {
      try { const j = JSON.parse(await net(withPlace(p, null, () => modelUrl(m)))); if (!j.hourly || !j.hourly.time) throw Error('keine Daten'); got.models[m] = { elevation: j.elevation, hourly: j.hourly }; got.tz = got.tz || j.timezone; } catch { got.failed.push(m); }
    }));
    const ic = got.models.icon_seamless; if (!ic) got.err = true;
    else if (USE.includes('mos')) try { // die Adressen brauchen den Ort sofort, nicht erst nach dem Warten
      const s = mosPick(JSON.parse(await net(withPlace(p, null, mosSources))).sources, ic.elevation ?? 140, got.at); if (s) { const w = JSON.parse(await net(mosUrl(s.src, got.at))).weather; got.mos = withPlace(p, got.tz, () => ({ id: s.id, km: s.km, rows: mosRows(w, s.src) })); }
    } catch (e) { got.mosErr = !/404/.test(e.message); }
  } catch { got.err = true; }
  const alt = ZW[pk(p)]; if (got.err && alt && !alt.err && clock() - alt.at < 6 * H) alt.try = clock(); else ZW[pk(p)] = got; // kein Empfang am Landeplatz: vorhandene Daten weiter nutzen
}
function zload(force) { // nur, wenn die Seite Flug offen ist
  if (page !== 'f' || zjob || !(raw || own)) return;
  const need = [...(own ? [start] : []), ...(ziel && !zFar() && !zNear() ? zPts() : [])].filter((p, i, A) => A.findIndex(q => pk(q) === pk(p)) === i && (!zGet(p) || (force && zGet(p).err))); if (!need.length) return;
  zjob = Promise.all(need.map(zfetch)).then(() => { zjob = null; flugDraw(); });
}
const BAD = { gust: 'zu böig', spread: 'zu böig', ground: 'zu viel Bodenwind', alt: 'zu viel Höhenwind', storm: 'Gewittergefahr', rain: 'Regen', vis: 'Nebel oder schlechte Sicht' };
let zEv = new Map(); // ausgewertetes Wetter je Ort, gilt nur für ein Zeichnen
function trips(d) { // alle Startzeiten eines Tages durchrechnen
  const o = trimO(), V = o ? VS : VA, m = motor(), use = m && (o ? useO(m) : m.use), hrT = t => Math.floor(t / H) * H, mem = new Map(), P = [place, ...zPts()], last1 = P.length - 1, seq = zSeq(), from = zN(), ret = !seq[seq.length - 1], simple = !stops.length && !from;
  const D = P.map((p, i) => { // je Ort: Wind, Stundenwerte und Zeitverschiebung
    const g = i ? zGet(p) : raw, [E, n] = i ? zEv.get(g) || withPlace(p, g.tz, () => [evaluate(g, nowL(), LIM), nowL()]) : [null, nowL()], A = g.models.icon_seamless; if (i) zEv.set(g, [E, n]);
    return { g, A, day: i ? E.find(x => x.day === d.day) : d, sh: Math.round((n - nowL()) / (15 * MIN)) * 15 * MIN, ix: new Map(A.hourly.time.map((t, k) => [parseT(t), k])), wo: i ? i === last1 ? 'Am Ziel' : esc(p.name) : 'Am Start', name: esc(p.name),
      k: i ? i === last1 ? zSt() ? zTk() ? 2 : 1 : 0 : p.k : 0, l: i ? i === last1 ? zTk() : p.l : 0, p: i ? i === last1 ? zSt() : p.k ? p.p : 0 : 0 };
  });
  const prof = (s, t, z) => { const T = hrT(t + D[s].sh), q = Math.round(z / 25) * 25 || 10, k = `${s}|${T}|${q}`; if (!mem.has(k)) { const i = D[s].ix.get(T); mem.set(k, i == null ? null : profile(D[s].A.hourly, i, D[s].A.elevation ?? 140, q)); } return mem.get(k); };
  const row = (s, t) => D[s].day && D[s].day.rows.find(r => r.T === hrT(t + D[s].sh)), G = seq.slice(1).map((b, i) => ({ a: seq[i], b, km: distKm(P[seq[i]], P[b]), crs: course(P[seq[i]], P[b]), end: i === seq.length - 2 }));
  const bad = (r, wo) => { const k = r && Object.keys(BAD).find(k => r.probs[k] && r.probs[k][0] === 2); return k && `${wo}: ${BAD[k]}`; }, part = D.some(({ g }, i) => (i || own) && (g.mosErr || g.failed.some(k => USE.includes(k))));
  return d.rows.map(r0w => {
    const start = Math.max(r0w.T, d.k === 0 ? nowL() : 0), at = h => start + h * H;
    const O = { V, lo: zLo(), hi: Math.max(zHi(), zLo()), lim: LIM.alt, legs: G.map(g => ({ km: g.km, crs: g.crs, land: !g.end && D[g.b].k > 0, stop: D[g.b].p, wind: (f, h, z) => mixW(prof(g.a, at(h), z), prof(g.b, at(h), z), f) })) }, x = route(O);
    const R = { T: r0w.T, start, x, V, use, m, simple, ret, from, G, D, fill: [], lvl: [] }, say = (l, t, s = '') => Object.assign(R, { l, t, s }); if (!x) return say(3, 'Keine Daten für diese Zeit');
    R.arr = x.legs.map((l, i) => l.best && { t: at(l.t1), row: row(G[i].b, at(l.t1)) });
    if (m) { // Tankinhalt von Abschnitt zu Abschnitt, die Reserve bleibt immer drin
      const res = m.tank * m.res / 100, add = (v, l) => l === VOLL ? m.tank - v : Math.min(l, m.tank - v); let v = from ? Math.min(m.tank, +zab.r || 0) : Math.min(m.tank, zT0()); if (from) v += add(v, zab.l);
      for (const [i, l] of x.legs.entries()) {
        if (!l.best) break; const b = D[G[i].b], v0 = v; v -= l.best.t * use; R.lvl.push({ v0, v1: v }); if (v < res) { R.short = `Bis ${b.name} fehlen etwa ${up1(res - v)} Liter. Deine Reserve ist schon abgezogen.`; break; }
        if (b.k === 2 && !G[i].end) { const l = add(v, b.l); v += l; R.fill.push({ i, l, v, cap: b.l !== VOLL && l < b.l }); }
      }
      if (x.bad == null) { if (!R.short) R.rest = v;
        R.turn = () => { const P2 = (i, f) => { const a = P[G[i].a], b = P[G[i].b]; return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }; }, u = turnBack({ ...O, x, use, res, fuel: G.map((_, i) => (R.lvl[i] || { v0: 0 }).v0), end: (d.end - start) / H, hw: (h, z) => prof(0, at(h), z), pos: (i, f) => { const p = P2(i, f); return { km: distKm(p, place), crs: course(p, place) }; } }); return u && (u.t == null ? u : { ...u, ...P2(u.i, u.f), T: at(u.t) }); };
      }
    }
    if (x.bad == null) { R.home = at(x.all); R.fuel = m ? x.air * use : null; } // auch für rote Flüge, die Übersicht zeigt beides
    if (!from && r0w.L === 2) return say(2, bad(r0w, 'Am Start') || 'Zum Start nicht fliegbar');
    if (x.bad != null) return say(2, 'Zu viel Wind für diese Strecke', !simple ? `Bis ${D[G[x.bad].b].name} geht es in keiner erlaubten Höhe.` : x.bad ? 'Der Rückweg geht in keiner erlaubten Höhe.' : 'Der Hinweg geht in keiner erlaubten Höhe.');
    const E = D[G[G.length - 1].b]; if (!E.day) return say(3, `${E.wo}: Wetterdaten fehlen`, 'Ohne diese Werte gibt es kein Ja.');
    const end = E.day.end - E.sh; if (!(R.home <= end)) return ret ? say(2, 'Zu spät zurück', `Rückkehr erst um ${hm(volle(R.home))} Uhr, es ist nur bis ${hm(end)} Uhr hell genug.`) : say(2, 'Zu spät am Ziel', `Ankunft erst um ${hm(volle(R.home))} Uhr, es ist nur bis ${hm(end)} Uhr hell genug.`);
    let lv = 0; const hint = new Set();
    for (const [i, l] of x.legs.entries()) for (let t = hrT(at(l.t0)); t < at(l.off); t += H) for (const s of t < at(l.t1) ? [G[i].b, G[i].a] : [G[i].b]) { // beide Orte während des Flugs, bei einer Pause nur dieser Ort
      const r = row(s, t), wo = D[s].wo; if (!r) return say(3, `${wo}: Wetterdaten fehlen`, 'Ohne diese Werte gibt es kein Ja.');
      if (r.L === 2) return say(2, bad(r, wo) || 'Unterwegs nicht fliegbar', `Um ${hr(t)} Uhr, während du unterwegs bist.`); lv = Math.max(lv, r.L);
    }
    if (R.short) return say(2, 'Der Sprit reicht nicht', R.short);
    if (lv) hint.add('Grenzwertige Werte dabei.'); if (Math.max(...x.legs.map(l => l.best.mx)) > LIM.alt[0]) { lv = 1; hint.add('Höhenwind an deiner Grenze.'); }
    if (!from && wrongDir(r0w, place.dirs)) { lv = 1; hint.add('Der Wind passt nicht zu deinem Startplatz.'); } if (part) { lv = 1; hint.add('Unterwegs fehlt ein Teil der Wettermodelle.'); }
    return say(lv, lv ? 'Vielleicht' : !m ? 'Wetter und Wind passen' : ret && !from ? 'Hin und zurück passt' : 'Der Flug passt', [ret ? `Start ${hm(volle(start))}, zurück um ${hm(volle(R.home))} Uhr.` : `Start ${hm(volle(start))}, Ankunft um ${hm(volle(R.home))} Uhr.`, ...hint].join(' '));
  });
}
const dn1 = v => de(Math.floor(v * 10 + 1e-6) / 10), litN = v => v === VOLL ? 'voll' : `${v} Liter`, litD = v => v === VOLL ? 'voll tanken' : `${v} Liter dazu`; // Rest immer abrunden
const zBest = X => X && X.filter(y => y.l < 2).sort((a, b) => a.l - b.l || a.x.all - b.x.all)[0], durN = v => v ? v < 1 ? `${v * 60} min` : `${v} h` : 'keine';
const ZC = ['best', 'marg', 'no', 'short'];
const UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>', XX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const XP = () => store.get('xp') === 1, RX = () => XP() ? RT() : ''; // Erweitert: Zwischenziele, Routen, Höhen, Reichweite. Einfach: nur Start und Ziel
// Bei Einfach liegen Zwischenziele und „Gelandet“ beiseite (zpark). Sie gehören zu ihrem Ziel: mit einem anderen Ziel kommen sie nicht zurück
const zHat = () => { const k = store.get('zpark'); return k && k.z && ziel && samePlace(k.z, ziel) ? k : null; };
function zSetz(A, a) { stops = A; store.set('zstops', A); zab = a; store.set('zab', a); }
function zPark() { if (!XP() && ziel && (stops.length || zab)) { store.set('zpark', { z: ziel, a: start, s: stops, n: zab }); zSetz([], null); } }
function setXP(v) {
  if (XP() === v) return; store.set('xp', v ? 1 : 0); hour = null;
  if (v) { const k = zHat(); if (k) zSetz(okS(k.s), k.n && k.a && start && samePlace(k.a, start) ? k.n : null); } store.set('zpark', null); zPark(); flugDraw();
}
function zielCard(d, X, T, SR) {
  zline = null; const box = (sub, b) => `<section id="zi">${head('flag', ziel ? 'Dein Flug' : 'Start und Ziel', sub, 'ziel')}${b}</section>`, near = (store.get('places') || []).map((p, i) => [p, i]).filter(([p]) => !samePlace(p, place) && !(ziel && samePlace(p, ziel)));
  const pickB = `<div class="zg">${near.slice(0, 4).map(([p, i]) => `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('')}</div>`;
  if (!ziel) return box('Komme ich dort hin und wieder zurück?', `${zalt ? '<div class="nrb" role="status"><span>Die alte Route ist weg.</span><button data-zy>Rückgängig</button></div>' : ''}${SR}<button class="btn mb" data-zw>Ziel wählen</button>${near.length ? pickB : ''}${RX()}`);
  const opt = (id, A, v, f, l) => `<select id="${id}"${l ? ` aria-label="${l}"` : ''}>${A.map(a => `<option value="${a}"${a === v ? ' selected' : ''}>${f(a)}</option>`).join('')}</select>`, tab = (k, t, c = '') => `<details class="tab${c}" data-zd="${k}"${zopen[k] || (k === 'p' && (zFar() || zNear())) ? ' open' : ''}><summary>${t}</summary>`;
  const sel = (id, t, s, A, v, f) => `<label class="sw"><span><b>${t}</b><small>${s}</small></span>${opt(id, A, v, f)}</label>`, n = zN(), Zp = zZ(), M = motor(), heim = zHeim();
  const ort = n ? `<div class="zj"><b>Du bist bei ${esc(zP(zFull()[n]).name)}</b><p class="s">Der Plan gilt jetzt ab hier.</p>${M ? sel('zr', 'Rest im Tank', 'bei der Landung abgelesen', [...new Set([...Array(Math.floor(M.tank * 2) + 1).keys()].map(i => i / 2).concat(zab.r))].sort((a, b) => a - b), zab.r, v => `${lit(v)} Liter`) + sel('zg', 'Getankt', 'so viel hast du nachgefüllt', [0, ...ZLI, VOLL], zab.l, v => v ? litD(v) : 'nichts') : ''}<div class="zg">${zFull().length - n > 2 || zFull()[zFull().length - 1] ? `<button class="btn g" data-zh>${heim ? 'Doch weiter zum Ziel' : 'Direkt nach Hause'}</button>` : ''}<button class="btn g" data-zj>Von vorne planen</button></div></div>` : '';
  const add = n < Zp && !heim && stops.length < ZMAX ? '<button class="btn g" data-za>Zwischenziel hinzufügen</button>' : '';
  const rows = !stops.length || heim ? '' : `${stops.map((p, i) => i < n ? `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b><small>erledigt</small></div>` : `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b>${i > n ? `<button class="ib" data-zu="${i}" aria-label="Früher anfliegen">${UP}</button>` : ''}<button class="ib" data-zn="${i}" aria-label="Zwischenziel entfernen">${XX}</button><div>${opt('zk' + i, [0, 1, 2], p.k, k => ['nur überfliegen', 'landen', 'landen und tanken'][k], 'Was machst du dort?')}${p.k === 2 ? opt('zl' + i, [...ZLI, VOLL], p.l, litD, 'Wie viel tanken?') : ''}${p.k ? opt('zq' + i, ZST.slice(1), p.p, v => `${durN(v)} Pause`, 'Pause') : ''}</div></div>`).join('')}<p class="s">Ob du dort landen darfst und Sprit bekommst, prüfst du selbst.</p>`, way = rows && `${tab('p', 'Zwischenziele')}${rows}</details>`;
  const km = distKm(place, ziel), sub = stops.length || n ? `${esc(ziel.name)}, insgesamt ${kmT(zKm().reduce((a, b) => a + b, 0))}` : `${esc(ziel.name)}, ${kmT(km)} ${dirN(course(place, ziel))}`, btns = ort + (XP() ? way : '') + (XP() && km >= 1 && km <= 200 ? add : '') + RX();
  if (km < 1) return box(sub, `<p class="s ld">Das Ziel liegt direkt an deinem Startplatz. Wähle ein anderes.</p>${btns}`); if (km > 200) return box(sub, `<p class="s ld">Das Ziel ist zu weit weg. Wähle eins im Umkreis von 200 km.</p>${btns}`);
  if (zFar()) return box(sub, `<p class="s ld">Ein Zwischenziel ist zu weit weg. Wähle eins im Umkreis von 200 km.</p>${btns}`); if (zNear()) return box(sub, `<p class="s ld">Zwei Punkte hintereinander liegen fast am selben Ort. Ändere die Reihenfolge oder entferne ein Zwischenziel.</p>${btns}`);
  if (zErr() && !zjob) return box(sub, `<p class="s ld">Das Wetter für ${esc(zErr().name)} konnte nicht geladen werden.</p><button class="btn" data-zr>Erneut versuchen</button>${btns}`);
  if (!X) return box(sub, `<p class="s ld">Das Wetter unterwegs wird geladen …</p>${btns}`);
  const r = X.find(x => x.T === T) || X[0], x = r.x, m = r.m; zline = r;
  const kv = (n, z, v) => `<div><span><b>${n}</b> ${z}</span><b>${v}</b></div>`, lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2;
  const nm = i => r.simple ? i ? 'Zurück' : 'Hin' : `bis ${r.D[r.G[i].b].name}`, done = x && x.bad == null, seen = new Set(), wind = x ? x.legs.map((l, i) => { const b = r.G[i].b, a = r.arr && r.arr[i]; if (!b || seen.has(b) || !a || !a.row) return ''; seen.add(b); const q = a.row;
    return `<div class="zk">${b === zPts().length ? `Am Ziel um ${hm(volle(a.t))} Uhr` : `${b + 1}. ${r.D[b].name}, ${hm(volle(a.t))} Uhr`}</div><div class="kpi">${[['g', 'Boden', 'ground'], ['gu', 'Böen', 'gust'], ['alt', 'Höhenwind', 'alt']].map(([f, n, k]) => `<div><span>${n}</span><b>${wv(q[f])}</b><em class="t${lv(q[f], k)}">${['Gut', 'Grenze', 'Zu viel'][lv(q[f], k)]}</em></div>`).join('')}</div>`; }).join('') : '';
  const kp = wind ? `<h3>${r.simple ? 'Wind am Ziel' : 'Wind an den Orten'}</h3><p class="s ld">In km/h. Höhenwind ist hier der stärkste Wind vom Boden bis ${refT()} Höhe, nicht der in deiner besten Flughöhe. Den siehst du unter „Beste Höhe“.</p>${wind}` : '';
  const zeile = (t, i, n, ...a) => `<div><b>${t}</b><span data-n="${i + 1}"><b>${n}</b>${a.filter(Boolean).map(b => `<small>${b}</small>`).join('')}</span></div>`; // Ablauf mit Zwischenzielen: Uhrzeit, Ort, was dort passiert
  const fz = i => { const f = r.fill.find(f => f.i === i); return f ? `${de(Math.floor(f.l * 10 + 1e-6) / 10)} Liter tanken, danach ${dn1(f.v)} im Tank${f.cap ? '. Mehr passt nicht hinein' : ''}` : ''; };
  const an = i => i < 0 ? volle(r.start) : volle(r.arr[i].t), pz = i => i < 0 || r.G[i].end || !r.D[r.G[i].b].k ? 0 : r.D[r.G[i].b].p * H; // angezeigte Minuten, damit jede Zeile aufgeht
  const plan = done && !r.simple ? `<div class="zr">${zeile(hm(an(-1)), r.G[0].a, r.D[r.G[0].a].name, 'Start')}${x.legs.map((l, i) => { const D = r.D[r.G[i].b], p = !r.G[i].end && D.k ? durN(D.p) : ''; return zeile(hm(an(i)), r.G[i].b, D.name, r.G[i].b === Zp && 'Ziel', `${kmT(r.G[i].km)} auf ${hgt(l.best.z)}, Flugzeit ${mins((an(i) - an(i - 1) - pz(i - 1)) / H)}`, p && `${p} Pause`, fz(i) || (D.k === 2 && !r.G[i].end && !m ? 'Tanken' : '')); }).join('')}</div>` : '';
  const u = XP() && done && r.turn && (zRw() !== 2 || zHeim()) ? r.turn() : null, /* nur hin: kein Umkehrpunkt */ um = !u ? '' : u.all ? kv('Umkehren', 'mit deiner Reserve', 'immer möglich') : u.t > 0 ? kv('Umkehrpunkt', `spätestens ${hm(volle(u.T))}`, `nach ${kmT(u.km)}`) : kv('Umkehren', u.why === 'dark' ? 'vor der Dunkelheit' : u.why === 'wind' ? 'bei diesem Wind' : 'mit deiner Reserve', 'nicht möglich'); r.u = u;
  const nx = XP() && d.k === 0 ? r.G.findIndex(g => !g.end && r.D[g.b].k > 0) : -1, nb = nx >= 0 && r.D[r.G[nx].b], land = nb ? `<button class="btn g mb" data-ga="${n + nx + 1}" data-gr="${m && r.lvl[nx] ? Math.max(0, Math.floor(r.lvl[nx].v1 * 2) / 2) : 0}" data-gl="${nb.k === 2 ? nb.l : 0}">Gelandet: ${nb.name}</button>` : '';
  const legs = done ? `${plan}<div class="kv">${r.simple ? x.legs.map((l, i) => kv(nm(i), `auf ${hgt(l.best.z)}`, mins(l.best.t))).join('') : ''}${m && XP() ? kv('Sprit', `bei ${lit(r.use)} Liter pro Stunde`, `${up1(r.fuel)} Liter`) : ''}${r.simple && fz(0) ? `<div><span><b>Am Ziel</b> ${fz(0)}</span></div>` : ''}${m && r.rest != null ? kv('Rest im Tank', 'nach der Landung', `${dn1(r.rest)} Liter`) : ''}${um}</div>${m ? '' : '<p class="s">Für den Sprit braucht die App deinen Motor.</p><button class="btn g mb" data-mot>Motor eintragen</button>'}` : '';
  const anders = XP() ? [] : [zLo() !== 300 && `Nicht tiefer als ${hgt(zLo())}`, zHi() !== 1000 && `Nicht höher als ${hgt(zHi())}`, r.simple && r.ret && zSt() && `${durN(zSt())} Pause am Ziel`].filter(Boolean); // unter Erweitert verstellt, gilt auch bei Einfach
  const t0 = m && !n ? sel('zt0', 'Sprit beim Start', 'so viel ist im Tank', [...ZLI.filter(v => v < m.tank), VOLL], zT0() < m.tank ? zT0() : VOLL, litN) : '';
  const hoch = (n, w) => { const mx = Math.max(...w.list.map(l => l.t || 0)); return `<div class="zt"><b>${n}</b><span>${w.best ? `am besten ${hgt(w.best.z)}` : 'nicht möglich'}</span></div>${w.list.slice().reverse().map(l => `<div class="zh${l === w.best ? ' on' : ''}"><span>${hgt(l.z)}</span><div class="tk"><i style="width:${l.t ? Math.max(4, l.t / mx * 100).toFixed(0) : 0}%"></i><em>bis ${wv(l.mx)} km/h</em></div><span>${l.t ? mins(l.t) : 'zu viel'}</span></div>`).join('')}`; };
  const H2 = x ? `<h3>Beste Höhe</h3>${x.save != null && x.save * 60 >= 2 ? `<p class="s ld">${mins(x.save)} schneller als alles auf ${hgt(zLo())}.</p>` : ''}${x.legs.map((l, i) => hoch(nm(i), l)).join('')}<p class="s">Kurzer Balken heißt schnell. Im Balken steht der stärkste Wind auf dem Weg, samt Steigen.</p>` : '';
  const g = zBest(X), bar = (n, f) => `<div class="zk">${n}</div><div class="tl">${d.rows.map((w, i) => `<div><i class="${f(w, i)}"></i>${hr(w.T)}</div>`).join('')}</div>`;
  const Z = `<h3>Beste Startzeit</h3><p class="s ld">${g ? `Am besten Start um ${hr(g.T)} Uhr, unterwegs ${mins(g.x.all)}.` : 'An diesem Tag passt es zu keiner Startzeit.'}</p>${bar(r.simple && r.ret ? 'Hin und zurück' : 'Dein Flug', (w, i) => ZC[X[i].l])}${bar('Nur dein Platz', w => w.show)}<p class="s">Grün passt, Orange ist grenzwertig, Rot geht nicht. Bei Grau ist das Flugfenster zu kurz oder es fehlen Daten.</p>`;
  const ges = done ? x.legs.reduce((a, l, i) => a + (r.simple ? Math.round(l.best.t * 60) / 60 : (an(i) - an(i - 1) - pz(i - 1)) / H), 0) : 0; // Summe der gezeigten Zeiten
  const kurz = done ? `<div class="zu4">${[[kmT(zKm().reduce((a, b) => a + b, 0)), 'Strecke'], [mins(ges), 'Flugzeit'], m && [`${up1(r.fuel)} Liter`, 'Sprit'], [hm(volle(r.home)), r.ret ? 'Zurück' : 'Ankunft']].filter(Boolean).map(([v, t]) => `<div><b>${v}</b><small>${t}</small></div>`).join('')}</div>` : '';
  return box(done && !r.simple ? esc(ziel.name) : sub, `${ort}<div class="zv t${r.l === 3 ? 1 : r.l}"><b>${r.t}</b>${r.s}${d.sure ? ` Noch ${d.k} Tage hin, nur ${d.sure}.` : ''}</div>${g && r.l === 2 && g !== r ? `<button class="btn mb" data-rh="${g.T}">Besser: Start um ${hr(g.T)} Uhr</button>` : ''}${kurz}<div class="gw"><div id="zm" role="img" aria-label="Karte mit Start und Ziel"></div>${GK('z')}</div>${u && u.t > 0 ? `<p class="s zl"><b>↩</b> <span>Spätestens hier abbrechen und direkt nach Hause fliegen.</span> <span>${u.why === 'dark' ? 'Danach wird es zu dunkel.' : u.why === 'wind' ? 'Danach ist der Wind zu stark.' : 'Danach reicht der Sprit nicht.'}</span></p>` : ''}${legs}${land}${t0}${!XP() && zHat() && (zHat().s || []).length ? '<p class="s"><b>Ohne deine Zwischenziele gerechnet.</b> Unter „Erweitert“ sind sie noch da.</p>' : ''}${anders.length ? `<p class="s"><b>Von dir eingestellt:</b> ${anders.join(', ')}</p>` : ''}${XP() ? `${add}${way}${tab('k', 'Wind und Höhe', ' zs')}${Z}${kp}${H2}</details>${tab('s', 'Flug anpassen')}${sel('zlo', 'Nicht tiefer als', 'über Grund, gilt für den ganzen Flug', ZLO, zLo(), hgt)}${sel('zhi', 'Nicht höher als', 'Luftraum bitte selbst prüfen', ZHI, zHi(), hgt)}${n > Zp || heim || !stops.length || zRw() === 2 ? '' : sel('zrw', 'Rückweg', 'vom Ziel zu deinem Startplatz', [0, 1], zRw(), v => ['direkt zurück', 'über Zwischenziele'][v])}${r.ret && n < Zp ? sel('zst', 'Pause am Ziel', 'mit Landung und neuem Start', ZST, zSt(), durN) + (zSt() ? sel('ztk', 'Tanken am Ziel', 'so viel füllst du dort nach', [0, ...ZLI, VOLL], zTk(), v => v ? litD(v) : 'nicht') : '') : ''}</details>` : ''}
<p class="s"><b>Beta, Berechnung ohne Gewähr.</b> Der Reiter Flug ist neu und noch wenig erprobt. Wind, Flugzeit und Verbrauch können anders sein als berechnet. In der Luft zählen Tankanzeige, Uhr und GPS.</p><p class="s"><b>Über Orten mindestens 300 m über dem höchsten Hindernis.</b> Luftraum, Hindernisse und Landeerlaubnis kennt die App nicht.</p>${(b => XP() ? RT(b) : b)(`<button class="btn g" id="zf"${r.l < 2 ? '' : ' disabled'}>Flug teilen</button>`)}`);
}
const zopen = { p: false, k: false, s: false }; document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.zd; if (k) zopen[k] = e.target.open; }, true);
function flugDraw() {
  document.querySelectorAll('[data-xp]').forEach(b => b.setAttribute('aria-pressed', XP() === (b.dataset.xp === '1')));
  const el = $('#fl'), d = view; if (ziel) zalt = null; area = null; zline = null; if (own) zload();
  const SR = `<button class="stb" data-zs><small>Start</small><b>${esc(place.name)}</b><em>Ändern</em></button>`, msg = (t, s = SR) => `<section class="ld1"><p class="s ld">${t}</p>${s}</section>`;
  if (own && (!raw || !d)) { el.innerHTML = ul(zjob ? msg(`Das Wetter für ${esc(place.name)} wird geladen …`) : msg(`Das Wetter für ${esc(place.name)} konnte nicht geladen werden.`, `<button class="btn mb" data-zr>Erneut versuchen</button>${SR}${RX()}`)); reachMap(); return; }
  if (fresh || !raw || !d) { el.innerHTML = fresh ? msg(XP() ? 'Wähle zuerst deinen Startplatz oder lade eine Route.' : 'Wähle zuerst deinen Startplatz.', `<button class="btn" data-zs>Startplatz wählen</button>${RX()}`) : msg('Sobald aktuelle Wetterdaten da sind, kannst du hier deinen Flug planen.', SR + RX()); reachMap(); return; }
  const old = (clock() - raw.at) / H > 6, weg = page === 'f' && ziel && !zNear() && !zFar(), ok = weg && zReady(), dv = new Map(); let X = null; zEv = new Map();
  if (weg && !old) for (const x of last) { // Urteil je Tag für die ganze Route
    if (!x.rows.length || x.v === 'VORBEI') { dv.set(x, x.v); continue; }
    let Y = null; if (ok) try { view = x; Y = trips(x); } catch (e) { zGet(ziel).err = true; } finally { view = d; } if (x === d) X = Y;
    dv.set(x, !Y ? zErr() ? '?' : '…' : Y.some(y => !y.l) ? 'JA' : Y.some(y => y.l === 1) ? 'VIELLEICHT' : Y.every(y => y.l === 3) ? '?' : 'NEIN');
  }
  const V = x => dv.has(x) ? dv.get(x) : x.v, days = `<div class="days">${last.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : 'Heute'}<b>${new Date(x.day).getUTCDate()}.</b><span class="${/[?…]/.test(V(x)) ? 'x' : V(x)}">${{ JA: 'Ja', VIELLEICHT: 'Vllt.', NEIN: 'Nein', VORBEI: 'Vorbei', '?': '?', '…': '…' }[V(x)]}</span></button>`).join('')}</div><p class="s dz">${weg ? 'Ja oder Nein gilt hier für deine ganze Route.' : 'Ja oder Nein gilt hier für deinen Startplatz.'}</p>`;
  if (old) { el.innerHTML = days + '<div class="warn old">Die Wetterdaten sind zu alt für eine Flugplanung. Bitte neu laden.</div>'; reachMap(); return; }
  if (!d.rows.length || d.v === 'VORBEI') { el.innerHTML = days + msg('Für diesen Tag gibt es keine Stunden zum Planen. Wähle einen anderen Tag.'); reachMap(); return; }
  const g = zBest(X), T = d.rows.some(r => r.T === hour) ? hour : zN() ? d.rows[0].T : g ? g.T : bestHour(d);
  const chips = hrs(d.rows.length, 'Startzeit wählen', d.rows.map((r, i) => `<button data-rh="${r.T}" aria-pressed="${r.T === T}"><i class="${X ? ZC[X[i].l] : r.show}"></i>${hr(r.T)}</button>`).join(''));
  const tr = VS ? `<div class="seg" role="group" aria-label="Trimmer">${[['0', 'Trimmer zu', VA], ['1', 'Trimmer offen', VS]].map(([k, n, v]) => `<button data-trim="${k}" aria-pressed="${trimO() === (k === '1')}"><span>${n}</span><small>${wv(v)} km/h</small></button>`).join('')}</div>` : '';
  const ZR = ziel && zN() <= zZ() ? `<button class="stb" data-zw><small>Ziel</small><b>${esc(ziel.name)}</b><em>Ändern</em></button>` : '', wo = `${zN() ? '' : SR}${ZR}${ZR && !zHeim() ? `<div class="seg" role="group" aria-label="Hin und zurück oder nur hin?">${[[0, 'Hin und zurück'], [2, 'Nur hin']].map(([v, t]) => `<button data-rw="${v}" aria-pressed="${(zRw() === 2) === (v === 2)}"><span>${t}</span></button>`).join('')}</div>` : ''}<button class="btn g" data-zx>Neue Route</button>`, zeit = chips + tr;
  el.innerHTML = ul(`${days}${ziel ? `<section class="suz">${wo}</section><section>${head('uhr', 'Wann willst du los?', zN() ? `Ab ${esc(zP(zSeq()[0]).name)}` : '')}${zeit}</section>` : ''}${zielCard(d, X, T, SR)}${XP() ? range2(d, T, ziel ? '' : zeit) : '<button class="xm" data-xp="1"><b>Mehr unter „Erweitert“:</b> Zwischenziele, Tanken, Routen importieren, Reichweite</button>'}`); reachMap(); if (ziel && !X) zload();
}
document.addEventListener('change', e => { const k = e.target.id, v = +e.target.value, q = /^z([kql])(\d)$/.exec(k); if (q && stops[q[2]]) { stops[q[2]][{ k: 'k', q: 'p', l: 'l' }[q[1]]] = v; store.set('zstops', stops); } else if (zab && (k === 'zr' || k === 'zg')) { zab[k === 'zr' ? 'r' : 'l'] = v; store.set('zab', zab); } else if (['zlo', 'zhi', 'zst', 'ztk', 'zrw', 'zt0'].includes(k)) store.set(k, v); else return;
  flugDraw(); const n = $('#' + k); if (n) n.focus({ preventScroll: true }); });
const zp0 = p => okZ(p && { lat: +f5(p.lat), lon: +f5(p.lon), name: String(p.name || '').trim().slice(0, 40) || 'Eigene Markierung' });
function setStops(A) { stops = okS(A); store.set('zstops', stops); hour = null; flugDraw(); }
function addStop(p) { const s = zp0(p); if (!s || stops.length >= ZMAX) return; zopen.p = true; setStops([...stops, { ...s, k: 1, p: .5 }]); }
function setAb(a) { zab = a; store.set('zab', a); hour = null; flugDraw(); const z = $('#zi'); if (z) z.scrollIntoView(); }
function setStart(p) { sSet(p, 1); hour = null; flugDraw(); }
let zalt = null; // zuletzt geleerte Route, für „Rückgängig“
function neueRoute() { zalt = { ziel, stops, start, zab }; setZiel(null); scrollTo(0, 0); }
function alteRoute() { const a = zalt; if (!a) return; zalt = null; sSet(a.start, a.start ? a.start.e : 0); ziel = a.ziel; store.set('ziel', ziel); stops = a.stops; store.set('zstops', stops); zab = a.zab; store.set('zab', zab); hour = null; flugDraw(); }
function setZiel(p) {
  if (p && !start) sSet(place, 0); // ab jetzt hat die Route ihren eigenen Start
  const alt = zN() && zN() === zZ() && p ? ziel : null; // am Ziel gelandet und weiter: das alte Ziel wird zum erledigten Zwischenziel
  if (alt) { if (stops.length >= ZMAX) { stops.shift(); zab.n--; } stops.push({ ...alt, k: 1, p: .5, l: 5 }); store.set('zstops', stops); zab.h = false; store.set('zab', zab); }
  ziel = zp0(p); store.set('ziel', ziel); if (!ziel) { if (start && !start.e) sSet(null); stops = []; store.set('zstops', stops); zab = null; store.set('zab', null); } hour = null; flugDraw(); }
document.addEventListener('click', e => imFlug(() => { const q = s => e.target.closest(s);
  if (q('[data-gk]')) bigMap(q('[data-gk]').dataset.gk); else if (q('[data-zs]')) openPick('', 'a'); else if (q('[data-zw]')) openPick('', true); else if (q('[data-rw]')) { const v = +q('[data-rw]').dataset.rw; if ((zRw() === 2) !== (v === 2)) store.set('zrw', v); flugDraw(); $(`[data-rw="${v}"]`).focus({ preventScroll: true }); } else if (q('[data-zx]')) neueRoute(); else if (q('[data-zy]')) alteRoute(); else if (q('[data-zr]')) { zload(true); flugDraw(); } else if (q('[data-za]')) openPick('', 's'); else if (q('[data-ga]')) { const b = q('[data-ga]').dataset; setAb({ n: +b.ga, day: view.day, p: pk(place), r: +b.gr, l: +b.gl, h: false }); } else if (q('[data-zj]')) setAb(null); else if (q('[data-zh]')) setAb({ ...zab, h: !zab.h }); else if (q('#zf')) info('flug'); else if (q('[data-zn]')) setStops(stops.filter((_, i) => i !== +q('[data-zn]').dataset.zn));
  else if (q('[data-zu]')) { const i = +q('[data-zu]').dataset.zu, A = [...stops]; [A[i - 1], A[i]] = [A[i], A[i - 1]]; setStops(A); }
  else if (q('[data-zp]')) { const p = (store.get('places') || [])[q('[data-zp]').dataset.zp], s = $('#pick').open && zmode; if (s) $('#pick').close(); if (s === 's') addStop(p); else if (s === 'a') setStart(p); else setZiel(p); } }));
const GK = k => `<button class="gk" data-gk="${k}" aria-label="Karte vergrößern"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg></button>`;
const still = el => { const m = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomAnimation: false, fadeAnimation: false, zoomSnap: .25 }); m.attributionControl.setPrefix(''); return m; };
const tiles = m => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(m);
function zielMap() {
  if (zmap) { zmap.remove(); zmap = null; } const el = $('#zm'); if (!el || !zline || !window.L || !el.offsetWidth) return; zielIn(zmap = still(el), [44, 40]);
}
function zielIn(m, pad, big) { // Strecke zeichnen, klein auf der Seite oder groß zum Schieben und Zoomen
  const A = zSeq().map(i => [zP(i).lat, zP(i).lon]), c = ['#1f7f47', '#b75a00', '#c22f25', '#52646f'][zline.l]; m.fitBounds(A, { padding: pad, maxZoom: 14 }); tiles(m); A.slice(1).forEach((b, i) => { const a = A[i]; if (!A.slice(1, i + 1).some((d, k) => String(d) === String(a) && String(A[k]) === String(b))) L.polyline([a, b], { color: c, weight: 4, dashArray: '9 7', interactive: false }).addTo(m); }); /* gleiche Strecke zurück nicht doppelt zeichnen */ if (zline.u && zline.u.t > 0) L.marker([zline.u.lat, zline.u.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'zi1 zu', iconSize: [26, 26], iconAnchor: [13, 41], html: '↩' }) }).addTo(m);
  [place, ...zPts()].forEach((p, i) => { const k = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, zIndexOffset: !i || i === zZ() ? 1e4 : 0, icon: L.divIcon({ className: 'zi1', iconSize: [26, 26], html: String(i + 1) }) }).addTo(m); if (big) k.bindTooltip(esc(p.name), { permanent: true, direction: 'bottom', offset: [0, 10], className: 'zt1' }); }); // gleiche Nummern wie im Ablauf
}
function reachMap(only) { // festes Bild ohne Wischen, damit die Seite weiter scrollt
  if (!only) zielMap();
  if (rmap) { rmap.remove(); rmap = null; } const el = $('#rm'); if (!el || !area || !window.L || !el.offsetWidth) return; weitIn(rmap = still(el), [14, 14]);
}
function weitIn(m, pad) {
  const to = ((area.dir ?? 0) + 180) * Math.PI / 180, P = Array.from({ length: 72 }, (_, i) => { const a = i * Math.PI / 36, r = area.x.r(a - to) / 111.32; return [place.lat + r * Math.cos(a), place.lon + r * Math.sin(a) / Math.cos(place.lat * Math.PI / 180)]; });
  const f = L.polygon(P, { color: '#0b5a8a', weight: 3, fillOpacity: .15, smoothFactor: 0, interactive: false }); m.fitBounds(f.getBounds(), { padding: pad });
  tiles(m); f.addTo(m); L.circleMarker([place.lat, place.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#c22f25', fillOpacity: 1, interactive: false }).addTo(m);
}
let bmap = null;
function bigMap(k) { // Karte groß: schieben und zoomen
  if (!window.L || (k === 'z' ? !zline : !area) || $('#big').open) return; $('#bh').textContent = k === 'z' ? 'Deine Strecke' : 'Reichweite'; $('#bt').hidden = !(k === 'z' && zline.u && zline.u.t > 0); if (!$('#bt').hidden) $('#bt').innerHTML = $('#zi .zl').innerHTML; $('#big').showModal();
  if (bmap) bmap.remove(); bmap = L.map('bm', { zoomControl: false, zoomSnap: .25 }); bmap.attributionControl.setPrefix(''); L.control.zoom({ position: 'topright', zoomInTitle: 'Vergrößern', zoomOutTitle: 'Verkleinern' }).addTo(bmap);
  if (k === 'z') zielIn(bmap, [56, 56], true); else weitIn(bmap, [24, 24]);
}
$('#big').addEventListener('close', () => { if (bmap && !$('#big').open) { bmap.remove(); bmap = null; } }); /* das Ereignis kommt verzögert, vielleicht ist die Karte schon wieder offen */ $('#bx').onclick = () => $('#big').close();
// ---- Wer fliegt mit? Fertige Nachricht zum Teilen
INFO.mit = () => {
  const d = view, W = inWin(d), mx = k => wv(Math.max(...W.map(r => r[k]))), best = d.rows.filter(r => r.tier === 'best'), b = best[0] || W[0], D = new Date(d.day), day = dname(d);
  const T = ['🪂 Wer fliegt mit?', `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}., ${place.name}`, '', d.v === 'JA' ? `Fliegbar: ${when(d)}` : `Vielleicht fliegbar: ${when(d)}`, ...(best.length ? [`Am besten: ${spans(best.map(r => r.T))}`] : []), `Boden bis ${mx('g')}, Böen bis ${mx('gu')}, Höhenwind bis ${mx('alt')} km/h${b.dir == null ? '' : `, Wind aus ${dirN(b.dir)}`}`, ...(d.sure ? [`Noch ${d.k} Tage hin, nur ${d.sure}`] : []), '', 'Ohne Gewähr, bitte prüft das Wetter selbst.', 'Flugwetter-App: https://mariusxyz-blip.github.io/flugwetter/'];
  return ['Wer fliegt mit?', `<p>Du kannst den Text vor dem Teilen noch ändern, zum Beispiel einen Treffpunkt ergänzen.</p><textarea id="mx" rows="11" aria-label="Nachricht">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Teilen</button></p>`];
};
// ---- Meine Routen: speichern, laden, als Datei teilen und einlesen (GPX, CUP, KMZ)
const RMAX = 10, RS = (d, t, a) => `<button class="btn g" ${a}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19h14M12 ${d ? '15V4M7 9l5-5 5 5' : '4v11M7 10l5 5 5-5'}"/></svg>${t}</button>`;
const RI2 = a => `${RS(0, 'Importieren', a)}${rNow() ? RS(1, 'Exportieren', 'data-ex') : ''}`, RT = (c = '') => `<div class="zg ri">${c}<button class="btn g" data-rt>Meine Routen</button>${RI2('data-im')}</div>`; 
let rweg = null, rauf = -1, rtxt = ''; // zuletzt gelöscht {r, i}, aufgeklappte Zeile (-2: aktuelle Route), Meldung
const okR = r => r && okZ(r.s) && okZ(r.z) ? { n: String(r.n || r.z.name).trim().slice(0, 40), s: zp0(r.s), z: zp0(r.z), p: okS(r.p), w: [0, 1, 2].includes(r.w) ? r.w : 0, t: ZST.includes(r.t) ? r.t : 0, l: [0, ...ZLI, VOLL].includes(r.l) ? r.l : 0 } : null; // s Start, z Ziel, p Zwischenziele, w Rückweg, t Pause am Ziel, l Liter am Ziel
const rAll = () => { const A = store.get('routen'); return (Array.isArray(A) ? A : []).map(okR).filter(Boolean).slice(0, RMAX); }, rKey = r => JSON.stringify([[r.s, ...r.p, r.z].map(p => [p.lat.toFixed(3), p.lon.toFixed(3), p.k || 0, p.k ? p.p : 0, p.k === 2 ? p.l : 0]), r.w, r.t, r.t ? r.l : 0]); // gleiche Route, auch wenn Namen abweichen
const rNow = () => ziel && okR({ s: place, z: ziel, p: stops, w: zRw(), t: zSt(), l: zTk() }), rPts = r => [r.s, ...r.p, r.z, ...(r.w === 2 ? [] : r.w ? [...r.p].reverse().concat(r.s) : [r.s])];
const rZ = r => ({ k: r.t ? r.l ? 2 : 1 : 0, p: r.t, l: r.l }); // Landung am Ziel
function gpx(r) { // eigene Angaben (landen, tanken, Pause) stehen in extensions, andere Apps überlesen sie
  const n = r.p.length + 1, S = p => p.k ? `<extensions><fw:stop xmlns:fw="https://mariusxyz-blip.github.io/flugwetter/" k="${p.k}" p="${p.p}" l="${p.l}"/></extensions>` : '', T = rZ(r);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Flugwetter" xmlns="http://www.topografix.com/GPX/1/1">\n<rte><name>${esc(r.n)}</name>\n${rPts(r).map((p, i) => `<rtept lat="${p.lat}" lon="${p.lon}"><name>${esc(p.name)}</name>${i > 0 && i < n ? S(p) : i === n ? S(T) : ''}</rtept>`).join('\n')}\n</rte>\n</gpx>\n`;
}
function eck(P, max) { // behält Anfang, Ende und die Punkte, die am weitesten neben der Linie liegen
  const K = [0, P.length - 1], c = Math.cos(P[0].lat * Math.PI / 180), xy = p => [p.lon * c, p.lat];
  while (K.length < Math.min(max, P.length)) {
    let b = 0, m = -1; for (let k = 1; k < K.length; k++) { const A = xy(P[K[k - 1]]), B = xy(P[K[k]]), dx = B[0] - A[0], dy = B[1] - A[1], q = dx * dx + dy * dy;
      for (let i = K[k - 1] + 1; i < K[k]; i++) { const X = xy(P[i]), t = q ? Math.max(0, Math.min(1, ((X[0] - A[0]) * dx + (X[1] - A[1]) * dy) / q)) : 0, d = Math.hypot(X[0] - A[0] - t * dx, X[1] - A[1] - t * dy); if (d > m) { m = d; b = i; } } }
    if (m < 0) break; K.push(b); K.sort((x, y) => x - y);
  }
  return K.map(i => P[i]);
}
function cup(r) { // SeeYou: Wegpunkte und eine Aufgabe; eigene Angaben stehen in der Beschreibung
  const A = [r.s, ...r.p, r.z], N = [], q = t => `"${t.replace(/"/g, "'").replace(/\s+/g, ' ')}"`, g = (v, n, h) => { const m = Math.round(Math.abs(v) * 6e4), d = Math.floor(m / 6e4); return String(d).padStart(n, '0') + ((m - d * 6e4) / 1e3).toFixed(3).padStart(6, '0') + h[v < 0 ? 1 : 0]; };
  for (const p of A) { let n = p.name.replace(/"/g, "'").replace(/\s+/g, ' '), i = 2; while (N.includes(n)) n = `${p.name.replace(/"/g, "'")} ${i++}`; N.push(n); }
  const T = rPts(r).map(p => q(N[A.indexOf(p)])), D = i => { const p = !i ? {} : i === A.length - 1 ? rZ(r) : r.p[i - 1]; return p.k ? `fw ${p.k} ${p.p} ${p.l}` : ''; };
  return ['name,code,country,lat,lon,elev,style,rwdir,rwlen,freq,desc', ...A.map((p, i) => [q(N[i]), `P${i + 1}`, '', g(p.lat, 2, 'NS'), g(p.lon, 3, 'EW'), '', 1, '', '', '', q(D(i))].join(',')), '-----Related Tasks-----', [q(r.n), T[0], ...T, T[T.length - 1]].join(',')].join('\r\n') + '\r\n';
}
function kml(r) {
  const A = [r.s, ...r.p, r.z], D = i => { const p = !i ? {} : i === A.length - 1 ? rZ(r) : r.p[i - 1]; return p.k ? `<ExtendedData><Data name="fw"><value>${p.k} ${p.p} ${p.l}</value></Data></ExtendedData>` : ''; };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(r.n)}</name>\n${A.map((p, i) => `<Placemark><name>${esc(p.name)}</name>${D(i)}<Point><coordinates>${p.lon},${p.lat}</coordinates></Point></Placemark>`).join('\n')}\n<Placemark><name>${esc(r.n)}</name><LineString><tessellate>1</tessellate><coordinates>${rPts(r).map(p => `${p.lon},${p.lat}`).join(' ')}</coordinates></LineString></Placemark>\n</Document></kml>\n`;
}
function zip(name, D) { // ein Archiv mit genau einer unkomprimierten Datei
  let c = ~0; for (const b of D) { c ^= b; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); } c = ~c >>> 0;
  const N = new TextEncoder().encode(name), n = D.length, h = a => a.flatMap(([v, k]) => Array.from({ length: k }, (_, i) => v >>> 8 * i & 255)), M = [[20, 2], [2048, 2], [0, 2], [0, 2], [33, 2], [c, 4], [n, 4], [n, 4], [N.length, 2], [0, 2]];
  const L = [...h([[0x04034b50, 4], ...M]), ...N], C = [...h([[0x02014b50, 4], [20, 2], ...M, [0, 2], [0, 2], [0, 2], [0, 4], [0, 4]]), ...N], Z = new Uint8Array(L.length + n + C.length + 22);
  Z.set(L); Z.set(D, L.length); Z.set(C, L.length + n); Z.set(h([[0x06054b50, 4], [0, 2], [0, 2], [1, 2], [1, 2], [C.length, 4], [L.length + n, 4], [0, 2]]), L.length + n + C.length); return Z;
}
function inflate(S, size) { // entpackt Deflate (RFC 1951)
  let p = 0, buf = 0, cnt = 0, o = 0; const O = new Uint8Array(size), bits = n => { while (cnt < n) { if (p >= S.length) throw Error('zip'); buf |= S[p++] << cnt; cnt += 8; } const v = buf & (1 << n) - 1; buf >>>= n; cnt -= n; return v; };
  const tree = A => { const c = new Uint16Array(16), f = new Uint16Array(16), y = []; for (const l of A) c[l]++; c[0] = 0; for (let i = 1; i < 16; i++) f[i] = f[i - 1] + c[i - 1]; A.forEach((l, i) => { if (l) y[f[l]++] = i; }); return { c, y }; };
  const sym = t => { let c = 0, a = 0, i = 0; for (let l = 1; l < 16; l++) { c |= bits(1); const n = t.c[l]; if (c - n < a) return t.y[i + c - a]; i += n; a = a + n << 1; c <<= 1; } throw Error('zip'); };
  const put = b => { if (o >= size) throw Error('zip'); O[o++] = b; }, LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0], DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  for (let end = 0; !end;) {
    end = bits(1); const t = bits(2); let l, d;
    if (t === 0) { buf = cnt = 0; const n = S[p] | S[p + 1] << 8; p += 4; if (!(p + n <= S.length)) throw Error('zip'); for (let i = 0; i < n; i++) put(S[p++]); continue; }
    if (t === 1) { l = tree(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)); d = tree(Array(30).fill(5)); }
    else if (t === 2) { const a = bits(5) + 257, b = bits(5) + 1, n = bits(4) + 4, C = Array(19).fill(0), A = []; for (let i = 0; i < n; i++) C[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3); const c = tree(C);
      while (A.length < a + b) { const s = sym(c); if (s < 16) A.push(s); else { const v = s === 16 ? A[A.length - 1] : 0; for (let k = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); k--;) A.push(v); } } l = tree(A.slice(0, a)); d = tree(A.slice(a, a + b)); }
    else throw Error('zip');
    for (;;) { const s = sym(l); if (s === 256) break; if (s < 256) { put(s); continue; } if (!LB[s - 257]) throw Error('zip'); const n = LB[s - 257] + bits(LX[s - 257]), q = sym(d), w = DB[q] + bits(q < 4 ? 0 : (q >> 1) - 1); if (!(w <= o)) throw Error('zip'); for (let i = 0; i < n; i++) put(O[o - w]); }
  }
  return O.subarray(0, o);
}
function unzip(Z) { // liest die KML-Datei aus einem KMZ
  const V = new DataView(Z.buffer, Z.byteOffset, Z.length), u2 = i => V.getUint16(i, true), u4 = i => V.getUint32(i, true); let e = Z.length - 22; while (u4(e) !== 0x06054b50) e--; let hit = null;
  for (let n = u2(e + 10), i = u4(e + 16); n-- && u4(i) === 0x02014b50; i += 46 + u2(i + 28) + u2(i + 30) + u2(i + 32)) { const name = new TextDecoder().decode(Z.subarray(i + 46, i + 46 + u2(i + 28))); if (/\.kml$/i.test(name) && (!hit || /^doc\.kml$/i.test(name))) hit = i; }
  const h = u4(hit + 42), a = h + 30 + u2(h + 26) + u2(h + 28), D = Z.subarray(a, a + u4(hit + 20)), size = u4(hit + 24); if (hit === null || size > 3e7) throw Error('zip'); return u2(hit + 10) === 8 ? inflate(D, size) : D;
}
const fwP = t => { const m = /^fw ?([12]) ([\d.]+) (\d+)$|^([12]) ([\d.]+) (\d+)$/.exec(t || ''); return m ? { k: +(m[1] || m[4]), p: +(m[2] || m[5]), l: +(m[3] || m[6]) } : { k: 0 }; };
function cupIn(t) { // → {P, name, ort: nur eine Ortsliste}
  const row = l => { const A = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const x = l[i]; if (q) { if (x === '\\' && l[i + 1] === '"') { c += '"'; i++; } else if (x === '"') { if (l[i + 1] === '"') { c += x; i++; } else q = false; } else c += x; } else if (x === '"') q = true; else if (x === ',') { A.push(c.trim()); c = ''; } else c += x; } return [...A, c.trim()]; };
  const [w, task = ''] = t.split(/^-+ ?Related Tasks ?-+.*$/im), L = w.split(/\r?\n/).filter(l => l.trim()), H = row(L[0] || '').map(x => x.toLowerCase()), at = (k, i) => { const j = H.indexOf(k); return H.includes('lat') ? j : i; };
  const deg = x => { const m = /^(\d{2,3})(\d\d\.\d+)([NSEW])$/i.exec(x || ''); return m ? (+m[1] + m[2] / 60) * (/[SW]/i.test(m[3]) ? -1 : 1) : NaN; };
  const W = (H.includes('lat') ? L.slice(1) : L).map(row).map(a => ({ name: a[at('name', 0)] || '', lat: deg(a[at('lat', 3)]), lon: deg(a[at('lon', 4)]), ...fwP(a[at('desc', 10)]) })).filter(p => isFinite(p.lat) && isFinite(p.lon));
  for (const l of task.split(/\r?\n/)) { if (!l.trim() || /^(options|obszone|point=|version)/i.test(l.trim())) continue; const a = row(l), P = a.slice(1).map(n => n && W.find(p => p.name === n)).filter(Boolean).map(p => ({ ...p })); if (P.length > 1) return { P, name: a[0] }; }
  return { P: W, name: '', ort: true };
}
function kmlIn(d, all, kid) {
  const c = e => e.textContent.trim().split(/\s+/).map(t => { const [o, a] = t.split(',').map(parseFloat); return { lat: a, lon: o, name: '', k: 0 }; }), up = (e, k) => { while (e && e.localName !== k) e = e.parentElement; return e; }, len = P => P.reduce((s, p, i) => i ? s + (distKm(P[i - 1], p) || 0) : 0, 0);
  const O = all(d, 'Point').map(e => { const m = up(e, 'Placemark'), k = all(e, 'coordinates')[0], x = m && all(m, 'Data').find(q => q.getAttribute('name') === 'fw'); return k && { ...c(k)[0], name: m ? kid(m, 'name') : '', ...fwP(x && x.textContent.trim()) }; }).filter(Boolean);
  const L = [...all(d, 'LineString').map(e => [e, all(e, 'coordinates').flatMap(c)]), ...all(d, 'Track').map(e => [e, all(e, 'coord').map(q => { const [o, a] = q.textContent.trim().split(/\s+/).map(Number); return { lat: a, lon: o, name: '', k: 0 }; })])].filter(x => x[1].length > 1).sort((a, b) => len(b[1]) - len(a[1]))[0];
  if (!L) return { P: O, name: all(d, 'Document').map(e => kid(e, 'name'))[0] || '', ort: true }; const m = up(L[0], 'Placemark');
  return { P: L[1].map(p => { const o = O.find(q => distKm(p, q) < .05); return o ? { ...o, lat: p.lat, lon: p.lon } : p; }), name: m ? kid(m, 'name') : '' };
}
function gpxInX(d, all, kid) {
  const box = all(d, 'rte').find(e => all(e, 'rtept').length > 1) || all(d, 'trk').find(e => all(e, 'trkpt').length > 1), src = box ? all(box, box.localName === 'rte' ? 'rtept' : 'trkpt') : all(d, 'wpt');
  return { name: box ? kid(box, 'name') : '', ort: !box, P: src.map(e => { const a = e.getAttribute('lat'), o = e.getAttribute('lon'), x = all(e, 'stop')[0]; return { lat: a ? +a : NaN, lon: o ? +o : NaN, name: kid(e, 'name'), ...(x ? { k: +x.getAttribute('k'), p: +x.getAttribute('p'), l: +x.getAttribute('l') } : { k: 0 }) }; }) };
}
function lies(B) { // erkennt das Format am Inhalt, nicht am Namen → {P, name, ort} oder null
  if (B[0] === 0x50 && B[1] === 0x4b) B = unzip(B); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(B); } catch { t = new TextDecoder(B[0] === 255 ? 'utf-16le' : B[0] === 254 ? 'utf-16be' : 'windows-1252').decode(B); } t = t.replace(/^\uFEFF/, '').trim();
  if (t[0] !== '<') return /\d[NS]"?,"?\d{5}/i.test(t) ? cupIn(t) : null; const d = new DOMParser().parseFromString(t, 'application/xml');
  const all = (e, k) => [...e.getElementsByTagNameNS('*', k)], kid = (e, k) => { const x = [...e.children].find(c => c.localName === k); return x ? x.textContent.trim() : ''; };
  const w = d.documentElement && d.documentElement.localName; if (all(d, 'parsererror').length) return null; return w === 'gpx' ? gpxInX(d, all, kid) : w === 'kml' ? kmlIn(d, all, kid) : null;
}
function rIn(B, file = '') { // → {r, n: Punkte in der Datei, wenn vereinfacht}, {ort: Orte, name} bei einer Ortsliste oder null
  let g; try { g = lies(typeof B === 'string' ? new TextEncoder().encode(B) : B); } catch { } if (!g) return null;
  let P = g.P.filter(p => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180); const kurzN = file.replace(/(\.(gpx|cup|km[lz]|xml|txt))+$/i, ''); if (g.ort) return P.length ? { ort: P, name: g.name || kurzN } : null;
  if (P.length < 2) return null; const n = P.length, zu = n > 2 && distKm(P[0], P[n - 1]) < 1; let E = zu ? P[n - 1] : null, w = zu ? 0 : 2, kurz = false;
  P = P.filter((p, i) => !i || distKm(P[i - 1], p) >= .001); let Q = zu ? P.slice(0, -1) : P;
  if (zu && Q.length > 3 && Q.length % 2 === 0 && Q.length <= 2 * ZMAX + 2 && Q.every((p, i) => !i || distKm(p, Q[Q.length - i]) < .05)) { Q = Q.slice(0, Q.length / 2 + 1); w = 1; } // Rückweg über dieselben Punkte
  if (Q.length > ZMAX + 2) { Q = eck(zu ? [...Q, E] : Q, ZMAX + (zu ? 3 : 2)); if (zu) Q.pop(); kurz = true; }
  const q = Q.length; Q = Q.filter((p, i) => !i || distKm(Q[i - 1], p) >= 1); if (Q.length < 2) return null; if (Q.length < q) kurz = true; // Punkte dicht beieinander zählen als einer
  Q.forEach((p, i) => { if (!p.name) p.name = i ? `Punkt ${i + 1}` : 'Start'; }); const z = Q[Q.length - 1];
  const r = okR({ n: g.name || kurzN || z.name, s: Q[0], z, p: Q.slice(1, -1), w, t: z.k ? z.p : 0, l: z.k === 2 ? z.l : 0 }); return r && { r, n: kurz ? n : 0 };
}
const FMT = { gpx: ['GPX (Navi-Apps)', 'application/gpx+xml', gpx], cup: ['CUP (SeeYou, XCSoar)', 'application/octet-stream', cup], kmz: ['KMZ (Google Earth)', 'application/vnd.google-earth.kmz', r => zip('doc.kml', new TextEncoder().encode(kml(r)))] }, rFmt = () => FMT[store.get('rfm')] ? store.get('rfm') : 'gpx';
const rFile = r => (r.n.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Route') + '.' + rFmt(), rByt = r => { const x = FMT[rFmt()][2](r); return typeof x === 'string' ? new TextEncoder().encode(x) : x; }, rF = r => new File([rByt(r)], rFile(r), { type: FMT[rFmt()][1] }), rTeil = () => native ? !!native.file : !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.' + rFmt(), { type: FMT[rFmt()][1] })] }));
const rNat = (r, s) => native.file(rFile(r), btoa(Array.from(rByt(r), b => String.fromCharCode(b)).join('')), s);
INFO.routen = () => {
  const A = rAll(), c = rNow(), neu = c && !A.some(r => rKey(r) === rKey(c)), form = i => `<label class="rn"><small>Dateiformat</small><select id="rfo">${Object.keys(FMT).map(k => `<option value="${k}"${k === rFmt() ? ' selected' : ''}>${FMT[k][0]}</option>`).join('')}</select></label><div class="rz">${rTeil() ? `<button class="btn g" data-re="${i}">Teilen</button>` : ''}<button class="btn g" data-rd="${i}">Als Datei</button>${i === 'c' ? '' : `<button class="btn g" data-rx="${i}">Löschen</button>`}</div>`;
  return ['Meine Routen', `${rtxt ? `<p class="rt" role="status">${rtxt}</p>` : ''}${rweg ? `<div class="pe" role="status"><span>„${esc(rweg.r.n)}“ gelöscht</span><button id="ru">Rückgängig</button></div>` : ''}${rauf === -2 && c ? `<div class="rc"><b>„${esc(c.n)}“ exportieren</b>${form('c')}</div>` : ''}${!neu ? '' : A.length < RMAX ? `<label class="rn"><small>Name der aktuellen Route</small><input id="rn" maxlength="40" value="${esc(c.n)}"></label><button class="btn" id="rs" autofocus>Aktuelle Route speichern</button>` : `<p class="s">Alle ${RMAX} Plätze sind belegt. Lösche eine Route, um die aktuelle zu speichern.</p>`}<div class="zg ri">${RI2('id="ri"')}</div><p class="s rh">Geht mit GPX, CUP, KMZ und KML.</p>`
    + (A.length ? `<div class="rl">${A.map((r, i) => `<div class="rr"><button data-ro="${i}"><b>${esc(r.n)}</b><small>Ab ${esc(r.s.name)}, ${kmT(rPts(r).reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0))}${r.p.length ? `, Zwischenziele: ${r.p.length}` : ''}</small></button><button class="ib" data-rm="${i}" aria-expanded="${rauf === i}" aria-label="${esc(r.n)}: exportieren, löschen">⋯</button></div>${rauf === i ? form(i) : ''}`).join('')}</div><p class="s">Tippe auf eine Route, um sie zu laden. Über ⋯ kannst du sie exportieren oder löschen.</p>` : '<p class="s">Noch keine Route gespeichert.</p>')
    + `${okO() && !fresh ? `<button class="btn g" id="ro">Orte aus Datei (${okO().P.length})</button>` : ''}<input type="file" id="rf" hidden>`];
};
function rDraw(f) { const y = $('#ib').scrollTop; $('#ib').innerHTML = ul(INFO.routen()[1]); $('#ib').scrollTop = y; const e = f && $(f); if (e) e.focus({ preventScroll: true }); }
// Ortsliste aus einer Datei: Orte in der Reihenfolge antippen, daraus wird eine Route
let owahl = []; const okO = () => { const o = store.get('olist'); return o && Array.isArray(o.P) && o.P.length ? o : null; }, oP = i => { const [name, lat, lon] = okO().P[i]; return zp0({ name, lat, lon }); };
function oRow() {
  const q = ($('#oq') ? $('#oq').value : '').trim().toLowerCase(), A = okO().P.map(([n], i) => ({ n, i, km: distKm(place, oP(i)) })).filter(x => !q || String(x.n).toLowerCase().includes(q)).sort((a, b) => a.km - b.km);
  return A.slice(0, 60).map(x => { const k = owahl.indexOf(x.i); return `<button data-oi="${x.i}" aria-pressed="${k >= 0}"><i>${k >= 0 ? k + 1 : ''}</i><span><b>${esc(oP(x.i).name)}</b><small>${kmT(x.km)} ${dirN(course(place, oP(x.i)))}</small></span></button>`; }).join('') + (A.length > 60 ? '<p class="s">Weitere Orte findest du über die Suche.</p>' : A.length ? '' : '<p class="s">Kein Ort gefunden.</p>');
}
const oKm = () => [place, ...owahl.map(oP), place].reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0), oBtn = () => owahl.length ? `Route planen, ${kmT(oKm())}` : 'Route planen';
INFO.oliste = () => { const o = okO(); return ['Orte aus Datei', !o ? '<p>Noch keine Liste importiert. Unter „Meine Routen“ kannst du eine Datei mit Orten einlesen.</p>' : `<p><b>${esc(o.n)}</b><br>Tippe bis zu ${ZMAX + 1} Orte in deiner Flugreihenfolge an. Der letzte ist dein Ziel, danach geht es zurück zum Start.</p>${o.P.length > 12 ? '<input id="oq" type="search" autocomplete="off" placeholder="Ort suchen" aria-label="Ort suchen">' : ''}<div class="ow" id="ow">${oRow()}</div><button class="btn" id="og"${owahl.length ? '' : ' disabled'}>${oBtn()}</button><button class="btn g" id="ox">Liste entfernen</button>`]; };
function oDraw() { const y = $('#ow').scrollTop; $('#ow').innerHTML = ul(oRow()); $('#ow').scrollTop = y; $('#og').textContent = ul(oBtn()); $('#og').disabled = !owahl.length; }
function oOpen() { if ($('#info').open) $('#info').close(); owahl = []; info('oliste'); if ($('#ow')) $('#ow').scrollTop = 0; }
document.addEventListener('click', e => imFlug(() => { const q = s => e.target.closest(s);
  if (q('#ro')) { oOpen(); return; } if (!q('#ib')) return;
  if (q('[data-oi]')) { const i = +q('[data-oi]').dataset.oi, k = owahl.indexOf(i); if (k >= 0) owahl.splice(k, 1); else if (owahl.length <= ZMAX) owahl.push(i); else return; oDraw(); const b = $(`[data-oi="${i}"]`); if (b) b.focus({ preventScroll: true }); }
  else if (q('#og') && owahl.length) { const P = []; for (const p of owahl.map(oP)) { const a = P[P.length - 1]; if (a && distKm(a, p) < 1) a.name = `${a.name}, ${p.name}`.slice(0, 40); else P.push(p); } const z = P.pop(); /* direkte Nachbarn zählen als ein Ort */ rLoad(okR({ n: z.name, s: place, z, p: P.map(p => ({ ...p, k: 0 })), w: 0 })); }
  else if (q('#ox')) { store.set('olist', null); $('#info').close(); rtxt = ''; rweg = null; rauf = -1; info('routen'); } }));
function rImport(B, file) {
  const g = rIn(B, file), A = rAll(); rweg = null; rauf = -1;
  if (g && g.ort) { // höchstens 500 Orte behalten, die nächsten zuerst
    store.set('olist', { n: (g.name || 'Orte').slice(0, 60), P: g.ort.map(p => [distKm(place, p), p]).sort((a, b) => a[0] - b[0]).slice(0, 500).map(([, p], i) => [(p.name || `Punkt ${i + 1}`).slice(0, 40), +f5(p.lat), +f5(p.lon)]) });
    if (fresh) rtxt = 'Die Orte sind eingelesen. Wähle zuerst deinen Startplatz.'; else { oOpen(); return; }
  } else
  if (!g) rtxt = 'In der Datei wurde keine Route gefunden. Wähle eine GPX-, CUP-, KMZ- oder KML-Datei mit mindestens zwei Punkten.'; else if (A.some(r => rKey(r) === rKey(g.r))) rtxt = `Diese Route hast du schon gespeichert.`; else if (A.length >= RMAX) rtxt = `Alle ${RMAX} Plätze sind belegt. Lösche zuerst eine Route.`;
  else { store.set('routen', [g.r, ...A]); rtxt = `„${esc(g.r.n)}“ ist importiert.${g.n ? ` Die Datei hat ${g.n} Punkte, übernommen sind die wichtigsten.` : ''}`; }
  if ($('#info').open) rDraw('[data-ro]'); else info('routen');
}
function rLoad(r) {
  $('#info').close(); sSet(r.s, 0);
  zab = null; stops = r.p; ziel = r.z; hour = null; for (const [k, v] of [['zab', null], ['zstops', stops], ['ziel', ziel], ['zrw', r.w], ['zst', r.t], ['ztk', r.l]]) store.set(k, v);
  if (page !== 'f') go('f'); flugDraw(); const z = $('#zi'); if (z) z.scrollIntoView();
}
window.onFile = ok => { rtxt = ok ? 'Datei gespeichert.' : 'Das hat leider nicht geklappt.'; if ($('#rf')) rDraw(); };
document.addEventListener('click', e => imFlug(() => { const q = s => e.target.closest(s), A = () => rAll(), at = k => { const v = q(`[data-${k}]`).dataset[k]; return v === 'c' ? rNow() : A()[v]; }; let r;
  if (q('[data-rt]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); }
  else if (q('[data-im]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); $('#rf').click(); }
  else if (q('[data-ex]')) { rtxt = ''; rweg = null; rauf = -2; if (q('#ib')) { rDraw('#rfo'); $('#ib').scrollTop = 0; } else info('routen'); } else if (!q('#ib')) return;
  else if (q('#rs')) { const c = rNow(); if (c && A().length < RMAX) { c.n = $('#rn').value.trim() || c.n; store.set('routen', [c, ...A()]); rtxt = `„${esc(c.n)}“ ist gespeichert.`; rweg = null; rauf = -1; } rDraw('[data-ro]'); }
  else if (q('[data-ro]')) { if ((r = at('ro'))) rLoad(r); } else if (q('[data-rm]')) { const i = +q('[data-rm]').dataset.rm; rauf = rauf === i ? -1 : i; rDraw(`[data-rm="${i}"]`); }
  else if (q('[data-rx]')) { const i = +q('[data-rx]').dataset.rx; rweg = { r: A()[i], i }; rauf = -1; rtxt = ''; store.set('routen', A().filter((_, k) => k !== i)); rDraw('#ru'); }
  else if (q('#ru')) { const B = A(); if (rweg && B.length < RMAX) { B.splice(rweg.i, 0, rweg.r); store.set('routen', B); } rweg = null; rDraw('[data-ro]'); }
  else if (q('#ri')) $('#rf').click();
  else if (q('[data-re]')) { r = at('re'); if (native) rNat(r, true); else navigator.share({ files: [rF(r)] }).catch(x => { if (x.name !== 'AbortError') onFile(false); }); }
  else if (q('[data-rd]')) { r = at('rd'); if (native) { if (native.file) rNat(r, false); else onFile(false); return; } const a = document.createElement('a'), u = URL.createObjectURL(rF(r)); a.href = u; a.download = rFile(r); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4); } }));
document.addEventListener('change', e => { if (e.target.id === 'rfo') { store.set('rfm', e.target.value); rDraw("#rfo"); return; } if (e.target.id !== 'rf') return; const f = e.target.files[0]; if (!f) return; if (f.size > 5e6) { rImport(''); return; } const R = new FileReader(); R.onload = () => rImport(new Uint8Array(R.result), f.name); R.onerror = () => rImport(''); R.readAsArrayBuffer(f); });
INFO.flug = () => { // Ablauf des geplanten Flugs verschicken
  const r = zline, d = view, sag = '<p>Schicke den Ablauf an Mitflieger oder deine Familie. Du kannst den Text vorher noch ändern.</p>'; if (!r || !r.x || r.x.bad != null) return ['Flug teilen', sag];
  const D = new Date(d.day), day = dname(d), T = ['🪂 Mein geplanter Flug', `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}.`, '', `${hm(volle(r.start))} Start: ${zP(r.G[0].a).name}`, ...r.x.legs.map((l, i) => { const g = r.G[i], p = !g.end && r.D[g.b].k ? durN(r.D[g.b].p) : '', t = hm(volle(r.arr[i].t)), n = zP(g.b).name; return p ? `${t} ${n}, ${p} Pause` : `${t} ${n}`; }), '', `Strecke ${kmT(r.G.reduce((a, g) => a + g.km, 0))}, Flugzeit ${mins(r.x.air)}`, 'Geplante Zeiten, ohne Gewähr.', 'Flugwetter-App: https://mariusxyz-blip.github.io/flugwetter/'];
  return ['Flug teilen', `${sag}<textarea id="mx" rows="12" aria-label="Nachricht">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Teilen</button></p>`];
};
INFO.wer = () => ['Wer fliegt mit?', `<p>Der Knopf macht aus dem Flugwetter des gewählten Tages eine fertige Nachricht. Du kannst sie noch ändern und dann in deine Gruppe schicken, zum Beispiel über WhatsApp.</p><p><b>Knopf ist grau:</b> An diesem Tag passt das Wetter nicht oder die Wetterdaten sind veraltet. Wähle dann einen anderen Tag oder lade neu.</p>`];
INFO.emp = () => { // Nachricht an Freunde
  const T = ['Hallo! 🪂', '', 'Ich habe eine tolle App für uns Motorschirmflieger und musste dabei an dich denken: Flugwetter zeigt dir auf einen Blick, ob und wann du fliegen kannst.', '', 'Sie ist kostenlos, ohne Werbung und ohne Anmeldung, für Android, iPhone und Browser.', '', 'Schau mal rein:', 'https://mariusxyz-blip.github.io/flugwetter/', '', 'Vielleicht fliegen wir ja bald mal wieder zusammen. Immer gute Landungen! 😊'];
  return ['App Freunden empfehlen', `<p>Danke, dass du die App weitersagst! Du kannst den Text vor dem Teilen noch ändern.</p><textarea id="mx" rows="13" aria-label="Nachricht">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Teilen</button></p>`];
};
document.addEventListener('click', e => { // Trimmer umschalten
  const b = e.target.closest('[data-trim]'); if (!b || !view) return; store.set('trim', +b.dataset.trim); again2($('#pf .hrs'), `[data-trim="${b.dataset.trim}"]`, b);
});
document.addEventListener('click', e => {
  if (e.target.closest('#ef')) { info('emp'); return; }
  if (e.target.closest('#mf') && view) { info('mit'); return; }
  if (e.target.closest('[data-mot]')) { if (!motorsAll().length) { em = 0; motForm(); } go('e'); $('#mot').scrollIntoView(); $('#motv').focus({ preventScroll: true }); return; }
  if (e.target.id !== 'mg') return; const t = $('#mx').value, copy = () => { $('#mx').select(); $('#mg').textContent = document.execCommand('copy') ? 'Kopiert, jetzt in deine Nachricht einfügen' : 'Bitte den Text lange antippen'; };
  if (native && native.share) native.share(t); else if (navigator.share) navigator.share({ text: t }).catch(x => { if (x.name !== 'AbortError') copy(); }); else copy();
});
const CL = 'M8.5 19a5.5 5.5 0 0 1 .7-11 8 8 0 0 1 15 2.5A4.5 4.5 0 0 1 24 19z';
const WX = { // Wettersymbole
  sun: '<circle cx="16" cy="16" r="6.5" fill="#f5a300"/><path d="M16 3v4M16 25v4M3 16h4M25 16h4M6.8 6.8l2.8 2.8M22.4 22.4l2.8 2.8M25.2 6.8l-2.8 2.8M9.6 22.4l-2.8 2.8" stroke="#f5a300" stroke-width="2.4" stroke-linecap="round"/>',
  part: '<circle cx="12" cy="11" r="6" fill="#f5a300"/><path d="M11 26a5.5 5.5 0 0 1 .6-11 7 7 0 0 1 13 2.2A4.5 4.5 0 0 1 24 26z" fill="#fff" stroke="#5f7888" stroke-width="1.6"/>',
  cloud: `<path transform="translate(0 4)" d="${CL}" fill="#8fa4b1" stroke="#4c6373" stroke-width="1.6"/>`,
  fog: '<path d="M5 9h22M8 14.5h19M5 20h17M9 25.5h18" stroke="#6b8290" stroke-width="2.6" stroke-linecap="round"/>',
  rain: `<path d="${CL}" fill="#8fa4b1" stroke="#4c6373" stroke-width="1.6"/><path d="M11 23l-2 5M17 23l-2 5M23 23l-2 5" stroke="#1f78b4" stroke-width="2.4" stroke-linecap="round"/>`,
  snow: `<path d="${CL}" fill="#b9c8d1" stroke="#4c6373" stroke-width="1.6"/><path d="M10 24v.1M16 24v.1M22 24v.1M13 28v.1M19 28v.1" stroke="#1f78b4" stroke-width="3.2" stroke-linecap="round"/>` };
const wx = r => { const c = r.code; return c === 45 || c === 48 ? ['fog', 'Nebel'] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', 'Schnee'] : c >= 95 ? ['rain', 'Gewitter'] : c >= 51 ? ['rain', 'Regen'] : r.cloud == null ? ['cloud', 'keine Angabe'] : r.cloud < 25 ? ['sun', 'sonnig'] : r.cloud < 75 ? ['part', 'teils bewölkt'] : ['cloud', 'bedeckt']; };
const GRAY = [['#d3ebfa', '#14384d'], ['#b9d3e2', '#14384d'], ['#9db5c3', '#0f2a3a'], ['#5d7584', '#fff'], ['#435866', '#fff']];
function clouds(d) { // Himmel als Schnittbild: oben hohe, unten tiefe Wolken
  if (!d.rows.length || d.rows.every(r => r.cloud == null)) return '';
  const R = d.rows, mean = R.reduce((a, r) => a + (r.cloud || 0), 0) / R.length, low = Math.max(...R.map(r => r.low || 0));
  const word = mean < 15 ? 'Meist klarer Himmel' : mean < 40 ? 'Überwiegend sonnig' : mean < 70 ? 'Wechselnd bewölkt' : mean < 90 ? 'Überwiegend bewölkt' : 'Fast durchgehend bedeckt';
  const cell = v => {
    if (v == null) return '<td class="tn">–</td>';
    const [b, f] = GRAY[v < 15 ? 0 : v < 40 ? 1 : v < 65 ? 2 : v < 88 ? 3 : 4], k = v < 5 ? 0 : .5 + v * .006; // Wolke wächst mit der Bedeckung
    return `<td style="background:${b};color:${f}"><svg class="cl" viewBox="0 0 34 20" aria-hidden="true">${k ? `<path transform="translate(${(17 - 16.2 * k).toFixed(1)} ${(10 - 11 * k).toFixed(1)}) scale(${k.toFixed(2)})" d="${CL}" fill="#fff"/>` : ''}</svg>${r0(v)}</td>`;
  };
  const row = (n, s, k) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(r => cell(r[k])).join('')}</tr>`;
  return `${fold('wolken', 'cloud', 'Bewölkung', `${word}, tiefe bis ${r0(low)} %`, 'wolken', `<div class="sc"><table class="m sky2"><tr><th>Zeit</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
<tr><th scope="row"><b>Wetter</b></th>${R.map(r => { const [k, n] = wx(r); return `<td class="wx"><svg viewBox="0 0 32 32" fill="none" role="img" aria-label="${n}">${WX[k]}</svg></td>`; }).join('')}</tr>
${row('Hoch', 'ab 8 km', 'high')}${row('Mittel', '3–8 km', 'mid')}${row('Tief', 'bis 3 km', 'low')}
<tr><th scope="row"><b>Gesamt</b></th>${R.map(r => `<td class="tn"><b>${r0(r.cloud)}</b></td>`).join('')}</tr>
<tr><th scope="row"><b>Untergrenze</b>grob, ${HU}</th>${R.map(r => `<td class="${r.probs.cloud ? 't1' : 'tn'}">${r.base == null || (r.low || 0) < 20 ? '–' : hn(Math.round(r.base / 50) * 50)}</td>`).join('')}</tr></table></div><p class="s">Bedeckung in Prozent (ICON). Je dunkler das Feld, desto mehr Wolken. Uhrzeiten in Ortszeit.</p>`)}`;
}
// Stationen, die mosmix.de kennt (Stand 12/2026). Andere öffnen dort nur „Keine Station festgelegt“
const MMZ = '06210 06235 06240 06242 06250 06260 06270 06275 06279 06280 06290 06310 06330 06344 06350 06370 06375 06380 06590 06601 06604 06605 06606 06609 06610 06612 06616 06619 06620 06621 06623 06624 06625 06626 06628 06629 06630 06631 06632 06633 06635 06636 06637 06638 06639 06641 06643 06645 06646 06647 06648 06650 06651 06655 06657 06659 06660 06664 06666 06669 06670 06672 06673 06674 06675 06676 06678 06679 06680 06681 06682 06683 06685 06687 06688 06689 06690 06693 06700 06702 06704 06705 06710 06711 06712 06717 06720 06722 06724 06727 06730 06734 06735 06744 06745 06748 06750 06751 06753 06756 06759 06760 06762 06770 06771 06775 06778 06780 06782 06783 06784 06786 06787 06788 06790 06791 06792 06793 06794 06795 06796 06798 06799 06990 10015 10018 10020 10022 10026 10028 10033 10034 10035 10037 10038 10042 10044 10046 10055 10063 10091 10093 10097 10113 10122 10125 10126 10129 10130 10131 10136 10139 10142 10143 10146 10147 10150 10152 10156 10161 10162 10168 10170 10172 10177 10180 10181 10184 10193 10200 10203 10210 10215 10218 10224 10234 10235 10238 10246 10249 10253 10261 10264 10267 10268 10270 10272 10273 10277 10280 10281 10282 10289 10291 10305 10306 10308 10309 10312 10314 10315 10317 10320 10321 10324 10325 10326 10334 10335 10338 10343 10348 10356 10359 10361 10365 10368 10376 10379 10381 10382 10384 10385 10389 10393 10396 10400 10401 10403 10404 10405 10406 10410 10416 10418 10424 10426 10427 10430 10432 10433 10435 10438 10439 10441 10442 10444 10449 10452 10453 10454 10457 10458 10460 10466 10469 10471 10474 10476 10480 10487 10488 10490 10492 10493 10495 10496 10499 10500 10501 10502 10505 10506 10510 10513 10514 10515 10516 10517 10519 10520 10521 10526 10532 10534 10535 10536 10537 10540 10542 10544 10546 10548 10552 10554 10555 10557 10558 10564 10565 10567 10569 10574 10575 10577 10578 10579 10582 10591 10609 10613 10615 10616 10617 10618 10619 10628 10633 10635 10637 10640 10641 10645 10646 10648 10655 10658 10671 10675 10677 10684 10685 10686 10688 10704 10706 10708 10714 10722 10724 10727 10729 10731 10733 10735 10736 10738 10739 10742 10743 10747 10755 10756 10761 10763 10765 10771 10776 10777 10782 10788 10791 10796 10803 10805 10815 10818 10827 10828 10836 10837 10838 10840 10850 10852 10853 10856 10857 10858 10860 10863 10865 10870 10872 10875 10893 10895 10908 10929 10935 10945 10946 10947 10948 10954 10962 10963 10980 10982 11001 11008 11010 11012 11015 11018 11019 11020 11021 11022 11028 11030 11032 11034 11035 11036 11040 11053 11055 11060 11070 11075 11078 11082 11101 11105 11109 11110 11112 11116 11120 11128 11130 11132 11134 11140 11141 11143 11144 11145 11146 11148 11149 11150 11154 11156 11157 11165 11170 11172 11174 11176 11182 11190 11192 11194 11201 11204 11210 11212 11213 11231 11240 11245 11270 11292 11295 11308 11312 11314 11322 11350 11354 11355 11357 11380', MMP = '0004 0006 0009 0012 0013 0016 0017 0018 0019 0020 0021 0022 0023 0025 0026 0027 0028 0029 0030 0031 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0050 0051 0053 0054 0055 0056 0057 0058 0059 0060 0061 0062 0063 0065 0066 0067 0068 0069 0091 0092 0101 0102 0103 0104 0105 0106 0107 0108 0109 0110 0111 0112 0113 0114 0119 0120 0121 0122 0123 0124 0125 0126 0127 0128 0129 0130 0131 0132 0133 0134 0135 0136 0137 0138 0139 0140 0141 0142 0143 0144 0145 0146 0147 0148 0149 0150 0151 0152 0157 0158 0159 0160 0161 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0186 0187 0188 0189 0190 0191 0192 0193 0194 0195 0196 0197 0198 0199 0200 0201 0202 0203 0204 0205 0206 0207 0208 0209 0210 0211 0212 0213 0214 0215 0216 0217 0218 0219 0220 0221 0222 0223 0224 0225 0226 0227 0228 0229 0230 0231 0232 0233 0234 0247 0248 0249 0250 0251 0252 0253 0254 0255 0256 0257 0258 0259 0260 0261 0262 0263 0264 0265 0266 0267 0268 0269 0273 0274 0275 0276 0277 0278 0279 0280 0281 0282 0283 0284 0285 0286 0288 0289 0290 0291 0292 0293 0295 0297 0298 0299 0300 0301 0302 0303 0304 0305 0306 0307 0308 0309 0310 0311 0312 0314 0326 0327 0328 0329 0330 0331 0332 0346 0347 0348 0349 0350 0351 0352 0353 0354 0355 0356 0357 0358 0359 0360 0361 0362 0363 0364 0365 0366 0385 0386 0387 0388 0389 0390 0391 0392 0393 0394 0395 0402 0403 0409 0410 0411 0412 0413 0414 0415 0416 0430 0431 0432 0433 0434 0435 0441 0442 0443 0444 0445 0446 0476 0477 0481 0482 0483 0484 0488 0489 0490 0491 0494 0495 0496 0497 0498 0499 0500 0501 0502 0503 0504 0505 0506 0507 0508 0509 0510 0511 0512 0513 0514 0515 0516 0532 0533 0534 0559 0560 0561 0576 0577 0578 0600 0601 0602 0603 0604 0605 0606 0607 0608 0609 0610 0616 0617 0618 0619 0620 0621 0622 0624 0625 0626 0627 0628 0629 0630 0631 0632 0633 0634 0635 0636 0637 0638 0639 0640';
const mmHas = id => /^\d{5}$/.test(id) ? MMZ.includes(id) : /^P\d{4}$/.test(id) ? MMP.split(' ').includes(id.slice(1)) : /^[KN]\d{4}$/.test(id) && !/^N96(08|09|10)$/.test(id);
function mosmix(d) { // Punktprognose neben ICON
  const R = d.rows, m = raw.mos; if (!R.length) return '';
  if (!m || !R.some(r => r.mos)) { // Karte bleibt sichtbar und sagt, warum Werte fehlen
    const w = raw.mosErr ? ['Gerade nicht geladen', 'Der Dienst hat nicht geantwortet. Die App versucht es von selbst noch einmal.'] : m ? ['Keine Werte für diesen Tag', 'Die nächste Station liefert für diesen Tag nichts.'] : ['Keine Station in der Nähe', 'Im Umkreis von 30 km gibt es keine passende Station in ähnlicher Höhe.'];
    return fold('mos', 'flag', 'MOSMIX vor Ort', w[0], 'mos', `<p class="s">${w[1]}</p>${raw.mosErr ? '<button class="btn g mb" data-mr>Erneut versuchen</button>' : ''}`);
  }
  const lv = (v, k) => v == null ? 'tn' : v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2';
  const V = R.filter(r => r.mos && r.mos.gu != null), df = V.length ? V.reduce((a, r) => a + r.mos.gu - r.gui, 0) / V.length : 0;
  const say = !V.length ? 'Böen liefert sie nicht' : Math.abs(df) < 3 ? 'Böen etwa wie ICON' : `Böen ${wv(Math.abs(df))} km/h ${df > 0 ? 'stärker' : 'schwächer'} als ICON`;
  const row = (n, s, f) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(f).join('')}</tr>`, two = (n, k, l) => row(n, 'MOSMIX', r => `<td class="${lv(r.mos && r.mos[k], l)}">${wv(r.mos && r.mos[k])}</td>`) + `<tr class="vs"><th scope="row">ICON</th>${R.map(r => `<td>${wv(r[k + 'i'])}</td>`).join('')}</tr>`;
  return `${fold('mos', 'flag', 'MOSMIX vor Ort', say, 'mos', `<p class="s ld">Nächste Wetterstation, ${m.km < 1 ? 'unter 1' : r0(m.km)} km entfernt</p><div class="sc"><table class="m sky2"><tr><th>Zeit</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
${two('Boden', 'g', 'ground')}${V.length ? two('Böen', 'gu', 'gust') : ''}${row('Regen', 'Prozent', r => `<td class="tn">${r0(r.mos && r.mos.pp)}</td>`)}${row('Sicht', 'km', r => { const v = r.mos && r.mos.vis; return `<td class="${v == null ? 'tn' : v < 1500 ? 't2' : v < 3000 ? 't1' : 'tn'}">${v == null ? '–' : v >= 10000 ? '>10' : de(v / 1000)}</td>`; })}
</table></div>${mmHas(m.id) ? `<button class="btn g mb" data-m="${esc(m.id)}">Diagramm auf mosmix.de</button>` : ''}`)}`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const u = 'https://mosmix.de/online.html#/' + encodeURIComponent(b.dataset.m) + '/start'; native ? native.open(u) : window.open(u, '_blank', 'noopener'); });
const THN = ['Ruhig', 'Leicht', 'Mäßig', 'Stark'];
function calm(d) { // ein Satz: wann ist die Luft ruhig?
  const R = d.rows.filter(r => r.th != null); if (!R.length) return '';
  const hi = R.filter(r => thL(r.th) >= 1); if (!hi.length) return R.some(r => r.gu > LIM.gust[0] || r.gu - r.g > LIM.spread[0]) ? 'Kaum Thermik, aber unruhig durch Böen' : 'Kaum Thermik, die Luft bleibt ruhig';
  const m = Math.max(...hi.map(r => thL(r.th)));
  return `${['', 'Leichte', 'Mäßige', 'Starke'][m]} Thermik, unruhig etwa ${spans(hi.map(r => r.T))}`;
}
function thermik(d) {
  const R = d.rows; if (!R.some(r => r.th != null)) return '';
  const max = Math.max(3, ...R.map(r => r.th || 0));
  return `${fold('therm', 'therm', 'Thermik', calm(d), 'therm', `<div class="sc"><div class="th">${R.map(r => { const l = r.th == null ? 'x' : thL(r.th); return `<div><b>${r.th == null ? '–' : de(r.th)}</b><span><i class="h${l}" style="height:${((r.th || 0) / max * 100).toFixed(0)}%"></i></span><em>${hr(r.T)}</em><small>${r.th == null || l === 0 ? '–' : hn(Math.round(r.top / 100) * 100)}</small></div>`; }).join('')}</div></div>
<div class="lg">${THN.map((n, i) => `<span><i class="h${i}"></i>${n}${i ? ` ab ${de(TH[i - 1])}` : ''}</span>`).join('')}</div><p class="s">Oben: typisches Steigen in m/s (GFS). Unten: Uhrzeit und wie hoch die Thermik etwa reicht, in ${HU} über Grund.</p>`)}`;
}
function compare(d) {
  const ms = Object.keys(MODELS).map(m => ({ ...(d.models.find(x => x.m === m) || { m, v: '?' }), n: MODELS[m].name, by: MODELS[m].by }));
  const sw = (m, n) => `<label class="us"><span>${USE.includes(m) ? 'zählt' : 'zählt nicht'}</span><input type="checkbox" role="switch" data-u="${m}" aria-label="${n} mitzählen"${USE.includes(m) ? ' checked' : ''}></label>`;
  const top = Math.max(LIM.alt[1] * 1.4, ...ms.filter(x => x.alt).map(x => x.alt[1])), pc = v => Math.min(100, v / top * 100);
  return `${fold('cmp', 'layers', 'Modellvergleich', votes(d) || 'Was jedes Modell zum Wind sagt', 'cmp', `<p class="s ld">Nur Wind, ${d.k === 0 && d.v !== 'VORBEI' ? 'restlicher Tag' : 'ganzer Tag'}. Balken: Wind in ${refT()} über Grund</p>
${ms.map(x => `<div class="mo${USE.includes(x.m) ? '' : ' off'}"><div class="mt"><b>${x.n}</b><small>${x.by}</small>${x.v && x.v !== '?' ? `<em class="${x.v}">${VT[x.v]}</em>` : ''}${sw(x.m, x.n)}</div>${x.alt ? `<div class="tk">${LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v).toFixed(1)}%"></u>`).join('')}<i class="f${altL(x.alt[1])}" style="left:${Math.min(97, pc(x.alt[0])).toFixed(1)}%;width:${Math.max(3, pc(x.alt[1]) - pc(x.alt[0])).toFixed(1)}%"></i></div>
<div class="mv">${x.g ? `<span>Boden <b>${wrange(x.g)}</b></span><span>Böen <b>${wrange(x.gu)}</b></span>` : ''}<span>Höhe <b>${wrange(x.alt)}</b></span></div>` : '<div class="mv">keine Daten für diesen Tag</div>'}</div>`).join('')}
${raw.mos ? `<div class="mo${USE.includes('mos') ? '' : ' off'}"><div class="mt"><b>MOSMIX</b><small>DWD-Station</small>${sw('mos', 'MOSMIX')}</div><div class="mv">Zählt nur für Boden und Böen, oft strenger</div></div>` : ''}
<p class="s" id="um" role="status">Alles in km/h. Mit den Schaltern wählst du, was für Ja oder Nein zählt. Die Striche im Balken sind deine Grenzen (${wl(LIM.alt[0])} und ${wl(LIM.alt[1])}).</p>`)}`;
}
function sunArc(d) {
  const n = nowL(), f = (n - d.rise) / (d.sset - d.rise), on = d.k === 0 && f >= 0 && f <= 1, a = Math.PI * (1 - f), x = 160 + 130 * Math.cos(a), y = 104 - 88 * Math.sin(a);
  return `<div class="sun"><svg viewBox="0 0 320 112" role="img" aria-label="Sonne von ${hm(d.rise)} bis ${hm(d.sset)} Uhr"><path d="M30 104A130 88 0 0 1 290 104z" fill="#fff" opacity=".35"/><path d="M30 104A130 88 0 0 1 290 104" fill="none" stroke="#b56a00" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/><path d="M8 104H312" stroke="#8a5200" stroke-width="2" stroke-linecap="round"/>${on ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#f08a00" stroke="#fff" stroke-width="3"/>` : ''}<text x="160" y="80" text-anchor="middle" font-size="26" font-weight="700" fill="#2f1c00">${Math.floor((d.sset - d.rise) / H)} h ${Math.round((d.sset - d.rise) % H / MIN)} min</text><text x="160" y="97" text-anchor="middle" font-size="13" fill="#5a3600">Tageslicht</text></svg>
<div class="st"><div>Aufgang<b>${hm(d.rise)}</b></div><div>Untergang<b>${hm(d.sset)}</b></div><div>+30 min<b>${hm(d.end)}</b></div><div>Dämmerung<b>${hm(d.civil)}</b></div></div></div>`;
}
function more(d) {
  const v = d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : d.rows, R = v.length ? v : d.rows, g = k => { const a = R.map(r => r[k]).filter(x => x != null); return a.length ? [Math.min(...a), Math.max(...a)] : null; };
  const t = g('t2'), b = g('base'), rows = [];
  const add = (i, n, s, x) => rows.push(`<div>${ico(i)}<span>${n}</span><b>${x}</b>${s ? `<small>${s}</small>` : ''}</div>`);
  if (t) { add('temp', 'Temperatur', '', range(t) + ' °C'); if (t[0] <= 10) { const c = 13.12 + .6215 * t[0] + (.3965 * t[0] - 11.37) * VA ** .16; add('wind', 'Gefühlt im Flug', `bei ${wv(VA)} km/h Fahrtwind in Bodennähe`, r0(c) + ' °C'); } }
  const s = R.map(r => r.t2 != null && r.td != null ? r.t2 - r.td : null).filter(x => x != null); if (s.length) add('drop', 'Taupunktabstand', 'unter 2 °C steigt die Nebelgefahr', de(Math.min(...s)) + ' °C');
  if (g('cloud')) add('cloud', 'Bewölkung', 'tiefe Wolken: ' + range(g('low')) + ' %', range(g('cloud')) + ' %');
  if (b) add('base', 'Wolkenuntergrenze', 'grobe Schätzung, bei Hochnebel ungenau', `~${hgt(Math.round(b[0] / 50) * 50)}`);
  if (g('qnh')) add('gauge', 'QNH', 'hPa', range(g('qnh'))); if (g('frz')) add('snow', 'Nullgradgrenze', 'über NN', hgt(Math.round(g('frz')[0] / 50) * 50));
  if (g('cape')) add('storm', 'CAPE', 'Gewitterenergie, ab 200 Vorsicht', r0(g('cape')[1]) + ' J/kg');
  return `${fold('sun', 'sun', 'Sonne', d.sset - d.rise > 23.9 * H ? 'Mitternachtssonne, sie geht nicht unter' : `Aufgang ${hm(d.rise)}, Untergang ${hm(d.sset)} Uhr`, 'sun', `<p class="s ld">Flugfenster enden spätestens 30 min nach Sonnenuntergang</p>${sunArc(d)}`)}${fold('luft', 'temp', 'Luft und Wolken', [t && range(t) + ' °C', g('qnh') && 'QNH ' + range(g('qnh'))].filter(Boolean).join(', ') || 'Temperatur, Wolken, Luftdruck', 'luft', `<p class="s ld">${d.wins.length ? 'Für das Flugfenster' : 'Für die angezeigten Stunden'}</p><div class="gr">${rows.join('')}</div>`)}`;
}
const LINKS = () => [['Windkarte', 'Windy, ICON-D2', `https://www.windy.com/${LAT}/${LON}?iconD2,${LAT},${LON},10`], ['Regenradar', 'Windy', `https://www.windy.com/-Weather-radar-radar?radar,${LAT},${LON},9`]];
const LI = ['map', 'radar'];
// Einmal bestätigen, danach steht der Hinweis dauerhaft bei „Vor dem Start prüfen“
const duty = () => store.get('ok') ? '' : `<section class="ask duty" id="duty"><h2>Bitte zuerst lesen</h2><p>Diese App ist nur eine Hilfe. <b>Ein persönlicher Wettercheck ist vor jedem Flug nötig</b>, auch bei „Ja“.</p><p>Vorhersagen und Berechnungen können falsch, veraltet oder unvollständig sein. Alle Angaben sind ohne Gewähr. Ob du startest, entscheidest du selbst.</p><button class="btn" data-ok>Verstanden</button></section>`;
document.addEventListener('click', e => { if (e.target.closest('[data-ok]')) { store.set('ok', 1); $('#duty').remove(); scrollTo(0, 0); } });
const links = () => `<section class="links">${head('check', 'Vor dem Start prüfen', '', 'links')}<p class="dy"><b>Ein persönlicher Wettercheck ist immer nötig.</b> Alle Angaben der App sind ohne Gewähr.</p><div>${LINKS().map((l, i) => `<button data-l="${i}">${ico(LI[i])}<b>${l[0]}</b><small>${l[1]}</small></button>`).join('')}</div></section>`;

function render(err) {
  $('#fq').innerHTML = ul(refSel()); $('#eh').innerHTML = seg();
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = 'Ort fehlt noch'; $('#app').innerHTML = '<section class="ask"><h2>Wo fliegst du?</h2><p>Wähle deinen Startplatz. Dafür berechnet die App das Flugwetter.</p><button class="btn" data-w>Ort wählen</button></section>'; flugDraw(); return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (lost) msg += '<div class="warn">Dein Browser speichert den Ort nicht, beim nächsten Öffnen ist er weg. Auf dem iPhone hilft: Einstellungen, Safari, „Alle Cookies blockieren“ ausschalten.</div>';
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? 'Keine Daten' : 'Lade …'; view = null; flugDraw(); return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? 'Dein Platz liegt so hoch, dass es bis zu deiner Flughöhe keine Winddaten gibt. Wähle einen tieferen Ort oder setze in den Einstellungen beim Schirm alles auf Standard zurück.' : days && days.slice(1, 4).every(dark) ? 'Im Moment ist es an deinem Ort zu kurz hell für ein Flugfenster.' : 'Die gespeicherten Daten sind zu alt oder unvollständig. Bitte neu laden.'}</div>`; $('#app').innerHTML = ''; $('#st').textContent = 'Keine aktuellen Daten'; view = null; flugDraw(); return; }
  if (old) msg += `<div class="warn old">Achtung: Daten sind ${Math.round(age)} Stunden alt. Nicht danach entscheiden, erst neu laden.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">Nicht geladen: ${esc(miss.join(', '))}. Das Ergebnis beruht auf den übrigen Quellen.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `Stand ${hm(L)} Uhr` : `Stand ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = ul(duty() + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : 'Heute'}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: 'Ja', VIELLEICHT: 'Vllt.', NEIN: 'Nein', VORBEI: 'Vorbei', '?': '?' }[x.v]}</span></button>`).join('')}</div>` + alerts() + hero(d, days, old) + measured(d) + `<div class="mfr"><button id="mf"${d.wins.length && !old ? '' : ' disabled'}>${ico('team')}<span>Wer fliegt mit?</span></button>${ib('wer', 'Wer fliegt mit?')}</div>` + ask() + myPlaces()
    + (d.rows.length ? `<button id="al" aria-expanded="${!!OPEN.length}"><span>${allT()}</span><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>` + kpis(d) + hours(d) + why(d) + mosmix(d) + thermik(d) + clouds(d) + air(d) + compare(d) + more(d) : '') + links());
  flugDraw(); if ($('#pick').open) places();
  if ($('#op') && OPEN.includes('orte') && !(native && native.done) && clock() - ovAt > 10 * MIN) { overview(); ovDraw(); }
}
document.addEventListener('click', e => {
  const iq = e.target.closest('[data-i].q-i'); if (iq) { info(iq.dataset.i); return; }
  if (e.target.id === 'info' || e.target.closest('#ix')) { if (iq0 === 'hilfe' && e.target.id !== 'info') store.set('hilfe', 1); closeInfo(); return; }
  const b = e.target.closest('[data-d]'), q = e.target.closest('[data-h],[data-rh]'), l = e.target.closest('[data-l]');
  if (q && (view || start)) {
    const k = q.dataset.h ? 'h' : 'rh'; hour = +(q.dataset.h || q.dataset.rh); again2(q.closest('.hrs') ? q.parentNode : null, `[data-${k}="${hour}"]`, q);
  }
  if (b) { sel = +b.dataset.d; render(''); $(`${page === 'f' ? '#pf' : '#pw'} [data-d="${sel}"]`).focus({ preventScroll: true }); }
  if (l) { const u = LINKS()[l.dataset.l][2]; native ? native.open(u) : window.open(u, '_blank', 'noopener'); }
});
function again2(bar, s, was) { // Höhenwinde und Flug neu zeichnen, ohne dass die Seite springt
  const A = $('#air'), o = [...document.querySelectorAll('#air .tab')].map(t => t.open), F = was.closest('[data-f]'), y = was.getBoundingClientRect().top; if (A && view) A.outerHTML = ul(air(view)); flugDraw(); document.querySelectorAll('#air .tab').forEach((t, i) => { t.open = !!o[i]; });
  const n = F && $(`[data-f="${F.dataset.f}"] ${s}`) || $(s); if (!n) return; n.focus({ preventScroll: true }); if (bar || !was.classList.contains('btn')) scrollBy(0, n.getBoundingClientRect().top - y);
}
// Seitlich wischen wechselt den Reiter. Nicht in Fenstern, im Feld mit dem Schreibzeiger, seitlich rollenden Leisten und am Bildschirmrand (dort ist die Zurück-Geste des Handys)
let sw = null;
document.addEventListener('touchstart', e => {
  const t = e.touches[0]; sw = null; if (e.touches.length > 1 || document.querySelector('dialog[open]') || t.clientX < 28 || t.clientX > innerWidth - 28 || (e.target === document.activeElement && e.target.matches('input,textarea')) || e.target.closest('#nav')) return;
  for (let x = e.target; x && x !== document.body; x = x.parentElement) if (x.scrollWidth > x.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return;
  sw = { x: t.clientX, y: t.clientY, t: Date.now() };
}, { passive: true });
document.addEventListener('touchcancel', () => { sw = null; }, { passive: true });
document.addEventListener('touchend', e => {
  const s = sw, t = e.changedTouches[0]; sw = null; if (!s || e.touches.length || Date.now() - s.t > 700) return;
  const dx = t.clientX - s.x, P = ['w', 'f', 'e'], n = P[P.indexOf(page) + (dx < 0 ? 1 : -1)]; if (n && Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(t.clientY - s.y)) go(n);
}, { passive: true });
$('#rl').onclick = load;

// ---- Widget und Meldungen (nur in der Android-App)
let last = null, cfg = store.get('note'); // null: noch nicht gefragt
const app = !!(native && native.save), conf = () => ({ ...NOTE, ...cfg });
function tell(days) { // Ergebnis an Android weitergeben
  if (app) native.save(JSON.stringify({ at: days ? raw.at : 0, place: place.name, tz: TZ, note: conf().on, hour: conf().hour, days: (days || []).filter(d => d.v !== '?').map(d => brief(d, place.dirs)) }));
}
function report() { // im Hintergrund: Meldung fällig?
  if (!last) return false;
  const W = USE.filter(k => MODELS[k]), n = notice(last, nowL(), conf(), store.get('sent'), place.name, W.filter(k => raw.models[k]).length, W.length, place.dirs);
  if (n && native.notify(n.title, n.text)) store.set('sent', n.sent);
  return true;
}
const ask = () => app && !cfg ? `<section class="ask"><h2>Soll ich mich bei Flugwetter melden?</h2><p>Abends um 18 Uhr, wenn du am nächsten Tag fliegen kannst. Sonst bleibt das Handy still.</p><button class="btn" data-n="yes">Ja, bitte</button><button class="btn g" data-n="no">Nein</button></section>` : '';
function setNote(c) { cfg = { ...conf(), ...c }; store.set('note', cfg); showNote(); if (last) tell(last); }
function showNote(msg) {
  if (!app) return; $('#note').hidden = false; const c = conf(), ok = native.canNotify();
  $('#no').checked = c.on; $('#nm').checked = c.maybe; $('#nh').value = c.hour; $('#nd').hidden = !c.on;
  $('#nw').hidden = !c.on || ok; $('#ns').textContent = msg || '';
}
window.onNotify = ok => showNote(ok ? '' : 'Meldungen sind in den Handy-Einstellungen gesperrt.');
document.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; setNote({ on: b.dataset.n === 'yes' }); if (cfg.on) native.askNotify(); render(''); });
$('#no').onchange = e => { setNote({ on: e.target.checked }); if (cfg.on) native.askNotify(); render(''); };
$('#nm').onchange = e => setNote({ maybe: e.target.checked }); $('#nh').onchange = e => setNote({ hour: +e.target.value });
$('#nt').onclick = () => showNote(native.notify('Test: So meldet sich Flugwetter', 'Wenn du das liest, kommen die Meldungen auf deinem Handy an.') ? 'Test-Meldung gesendet.' : 'Meldungen sind in den Handy-Einstellungen gesperrt.');
$('#ne').onclick = () => native.notifySettings();
$('#nb').onclick = () => { if (!native.addWidget()) $('#wi').hidden = false; };
const setTxt = [...$('#set').querySelectorAll('p,label,small')].flatMap(e => [...e.childNodes]).filter(n => n.nodeType === 3 && /km\/h/.test(n.data)).map(n => [n, n.data]); // feste Texte mit Einheit
const field = v => `data-v="${v}" data-o="${wl(v)}" value="${wl(v)}"`, num = i => i.value.trim() === i.dataset.o ? +i.dataset.v : Math.round(parseFloat(i.value.replace(',', '.')) / WUS[WU][1] * 100) / 100; // unverändert: genau der alte Wert
let ew; // im Formular geöffneter Schirm, null: keiner
const WINGI = '<svg class="wi" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 40M27 21l24 48M77 21L53 69M98 29L54 69" stroke-width="2.5"/><circle cx="52" cy="70" r="6" fill="currentColor" stroke="none"/></svg>';
const ewing = () => wingsAll().find(w => w.id === ew);
function limForm() {
  const W = wingsAll(), act = wingNow().id, many = W.length > 1, f = $('#wf'), put = (i, v) => { i.dataset.v = v; i.dataset.o = i.value = v ? wl(v) : ''; };
  if (ew === undefined) ew = null; const w = W.find(x => x.id === ew); if (!w) ew = null;
  setTxt.forEach(([n, t]) => { n.data = ul(t); }); f.hidden = !w; $('#set').append(f);
  $('#wh').textContent = many ? 'Tippe den Schirm an, mit dem du fliegst. Er gilt an allen Plätzen.' : 'Tippe auf den Schirm, um Tempo und Windgrenzen zu ändern.';
  $('#ws').innerHTML = W.map(x => { const on = x.id === act, open = x === w, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${WINGI}<span><b>${esc(x.name)}</b><small>${wv(x.va)}${x.vs ? '–' + wv(x.vs) : ''} ${WUS[WU][0].replace('/', '&#47;')}</small>${many && on ? '<em>Ausgewählt</em>' : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-wa="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-wk="${x.id}" aria-expanded="${open}" aria-label="${esc(x.name)} bearbeiten"><span>Ändern</span>${cv}</button></div>` : `<button class="wa" data-wk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  $('#wc').hidden = W.length >= 6;
  if (!w) return; $('.wk.on').append(f); $('#wn').value = w.name; $('#wd').hidden = !w.id; $('#wd').textContent = 'Schirm löschen'; const LIM = w.lim;
  put($('#va'), w.va); put($('#vs'), w.vs);
  $('#lim').innerHTML = '<span></span><small>grün bis</small><small>gelb bis</small>' + [['ground', 'Bodenwind'], ['gust', 'Böen'], ['spread', 'Böigkeit'], ['alt', 'Höhenwind']].map(([k, n]) => `<span>${n}</span>` + [0, 1].map(i => `<input inputmode="decimal" aria-label="${n} ${i ? 'gelb' : 'grün'} bis" data-k="${k}" data-i="${i}" ${field(LIM[k][i])}>`).join('')).join('');
}
$('#sv').onclick = () => {
  const say = t => { $('#le').textContent = ul(t); }, va = num($('#va')); if (!(va >= 19.9 && va <= 80.1)) return say(`Eigengeschwindigkeit bitte zwischen ${wl(20)} und ${wl(80)} km/h eingeben.`);
  const vs = $('#vs').value.trim() ? num($('#vs')) : 0; if (vs !== 0 && !(vs >= va && vs <= 90.1)) return say(`Das Tempo mit offenem Trimmer muss mindestens so hoch sein wie mit geschlossenem, höchstens ${wl(90)} km/h.`);
  const n = { ground: [], gust: [], spread: [], alt: [] }; document.querySelectorAll('#lim input').forEach(i => { n[i.dataset.k][+i.dataset.i] = num(i); });
  if (Object.values(n).some(([a, b]) => !(a > 0 && b >= a && b <= 100.1))) return say('Bitte Zahlen eingeben, „gelb“ mindestens so hoch wie „grün“.');
  const w = ewing(); saveWing({ id: w.id, name: $('#wn').value.trim().slice(0, 30) || w.name, lim: n, va, vs }); setWing(); limForm(); showPlace(); say('Gespeichert.'); render('');
};
$('#df').onclick = () => { const w = ewing(); if (w.id) saveWing({ ...w, lim: DEFAULT_LIM, va: 38, vs: 48 }); else for (const k of ['lim', 'va', 'vs']) store.set(k, null); setWing(); setRef(REF0); store.set('ref', null); setUse(); store.set('use', null); limForm(); $('#le').textContent = 'Standardwerte wiederhergestellt.'; render(''); };
const seg = () => `<div class="seg" role="group" aria-label="Einheiten"><button data-un="m" aria-pressed="${WU === 'kmh'}">km&#47;h, m</button><button data-un="air" aria-pressed="${WU === 'kn'}">kn, ft</button></div>`;
document.addEventListener('click', e => { // Einheiten umschalten
  const b = e.target.closest('[data-un]'); if (!b) return; const u = b.dataset.un, top = b.getBoundingClientRect().top;
  setUnits(u); store.set('unit', u); limForm(); $('#le').textContent = ''; render(''); const n = $(`[data-un=${u}]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - top);
});
// ---- Motoren: motors = [{ id, name, tank, use, useO, res }], mot: Nr. des gewählten
const lit = v => String(Math.round(v * 100) / 100).replace('.', DC);
const MOTI = '<svg class="wi" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="4"><circle cx="52" cy="42" r="37"/><path d="M52 42C40 34 30 20 27 15c8-2 22 12 25 27zM52 42c12 8 22 22 25 27-8 2-22-12-25-27z" fill="currentColor" stroke="none"/><circle cx="52" cy="42" r="6" fill="currentColor" stroke="none"/></svg>';
let em; // im Formular geöffneter Motor, 0: neuer Motor, null: keiner
function motForm(msg = '') {
  const A = motorsAll(), act = motor(), many = A.length > 1, f = $('#motf'); if (em === undefined || (em && !A.length)) em = null;
  const m = A.find(x => x.id === em), neu = em === 0; if (!m && !neu) em = null; $('#mot').append(f); f.hidden = !m && !neu;
  $('#moth').textContent = !A.length ? 'Damit rechnet die App deine Reichweite aus.' : many ? 'Tippe den Motor an, mit dem du fliegst.' : 'Tippe auf den Motor, um Tankinhalt und Verbrauch zu ändern.';
  $('#ml').innerHTML = A.map(x => { const on = x.id === act.id, open = x === m, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${MOTI}<span><b>${esc(x.name)}</b><small>${lit(x.tank)} Liter, reicht etwa ${dur(fuelH(x))}</small>${many && on ? '<em>Gewählt</em>' : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-ma="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-mk="${x.id}" aria-expanded="${open}" aria-label="${esc(x.name)} bearbeiten"><span>Ändern</span>${cv}</button></div>` : `<button class="wa" data-mk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  if (m) $('#ml .on').append(f); $('#mc').hidden = neu || A.length >= 6; $('#mc').textContent = A.length ? '+ Weiteren Motor anlegen' : 'Motor eintragen'; $('#mm').textContent = f.hidden ? msg : ''; $('#motl').textContent = f.hidden ? '' : msg;
  const v = m || {}; let nr = A.length + 1; while (A.some(x => x.name === `Motor ${nr}`)) nr++;
  $('#motn').value = v.name || (A.length ? `Motor ${nr}` : 'Mein Motor'); $('#motv').value = v.tank ? lit(v.tank) : ''; $('#motu').value = v.use ? lit(v.use) : ''; $('#moto').value = v.useO ? lit(v.useO) : ''; $('#motr').value = v.res ?? 30;
  $('#motx').hidden = false; $('#motx').textContent = neu ? 'Abbrechen' : 'Löschen';
}
$('#mots').onclick = () => {
  const n = i => parseFloat($(i).value.replace(',', '.')), tank = n('#motv'), use = n('#motu'), o = $('#moto').value.trim() ? n('#moto') : 0, say = t => { $('#motl').textContent = t; };
  if (!(tank >= 1 && tank <= 40)) return say('Bitte beim Tankinhalt 1 bis 40 Liter eingeben.');
  if (!(use >= 1 && use <= 20)) return say('Bitte beim Verbrauch 1 bis 20 Liter pro Stunde eingeben.');
  if (o !== 0 && !(o >= use && o <= 30)) return say('Mit offenem Trimmer ist der Verbrauch mindestens so hoch wie mit geschlossenem.');
  const A = motorsAll(), id = em || Math.max(0, ...A.map(x => x.id)) + 1, first = !A.length; store.set('motors', A.filter(x => x.id !== id).concat({ id, name: $('#motn').value.trim().slice(0, 30) || (first ? 'Mein Motor' : `Motor ${id}`), tank, use, useO: o, res: +$('#motr').value }).sort((a, b) => a.id - b.id));
  if (first) store.set('mot', id); em = id; motForm('Gespeichert.'); render('');
};
$('#motx').onclick = e => { // neuer Motor: abbrechen; sonst zweimal tippen. War er ausgewählt, gilt wieder der erste
  if (!em) { em = null; motForm(); return; } if (e.target.textContent === 'Löschen') { e.target.textContent = 'Wirklich löschen?'; return; }
  store.set('motors', motorsAll().filter(x => x.id !== em)); em = undefined; motForm(); $('#mm').textContent = 'Motor gelöscht.'; render('');
};
$('#mc').onclick = () => { em = 0; motForm(motorsAll().length ? 'Trage die Werte deines weiteren Motors ein.' : ''); $('#motn').focus(); $('#motn').select(); };
$('#ml').onclick = e => {
  const a = e.target.closest('[data-ma]'), b = e.target.closest('[data-mk]'), q = a || b; if (!q) return; const k = a ? 'ma' : 'mk', id = +q.dataset[k], y = q.getBoundingClientRect().top;
  if (a) { store.set('mot', id); if (em === 0) em = null; } else em = em === id ? null : id; motForm(); if (a) render('');
  const n = $(`[data-${k}="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
};
motForm();
$('#ws').onclick = e => { const a = e.target.closest('[data-wa]'); if (a) { store.set('wing', +a.dataset.wa); $('#le').textContent = $('#wm').textContent = ''; setWing(); limForm(); showPlace(); render(''); $(`[data-wa="${a.dataset.wa}"]`).focus({ preventScroll: true }); return; } const b = e.target.closest('[data-wk]'); if (!b) return; const id = +b.dataset.wk, y = b.getBoundingClientRect().top; ew = ew === id ? null : id; $('#le').textContent = $('#wm').textContent = ''; limForm(); const n = $(`[data-wk="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y); };
$('#wc').onclick = () => { // weiterer Schirm: startet mit den Werten des jetzigen
  const W = wingsAll(); let nr = W.length + 1; while (W.some(w => w.name === `Schirm ${nr}`)) nr++; // kein Name doppelt
  const id = Math.max(...W.map(w => w.id)) + 1; saveWing({ ...wingNow(), id, name: `Schirm ${nr}` }); ew = id; limForm(); showPlace(); render(''); $('#wm').textContent = '';
  $('#le').textContent = 'Neuer Schirm angelegt. Gib ihm einen Namen und passe die Werte an.'; $('#wn').focus(); $('#wn').select();
};
$('#wd').onclick = e => { // zweimal tippen; war er ausgewählt, gilt wieder der erste
  if (!ew) return; if (e.target.textContent === 'Schirm löschen') { e.target.textContent = 'Wirklich löschen?'; return; }
  const id = ew; store.set('wings', (store.get('wings') || []).filter(w => w.id !== id));
  if (store.get('wing') === id) store.set('wing', 0); ew = undefined; setWing(); limForm(); showPlace(); render(''); $('#wm').textContent = 'Schirm gelöscht.';
};
window.onAppResume = () => { showNote(); if (takeShared() || fresh) return; if (!raw || Date.now() - raw.at > 20 * MIN) { sel = null; load(); } render(''); };

// ---- Ort wählen
const f5 = v => String(Math.round(v * 1e5) / 1e5), fmt = p => `${de(p.lat, 4)} / ${de(p.lon, 4)}`;
let map = null, pin = null, draft = null;
function showPlace() { $('#pn').textContent = fresh ? 'Kein Ort' : place.name; $('#pc').textContent = fresh ? 'Für ganz Europa, am genauesten in Deutschland und den Nachbarländern' : fmt(place) + (wingsAll().length > 1 ? ', ' + wingNow().name : ''); $('#pb em').textContent = fresh ? 'Ort wählen' : 'Ort ändern'; }
document.addEventListener('click', e => { if (e.target.closest('[data-w]')) openPick(); });
// ---- Meine Plätze: heute und morgen für alle gespeicherten Orte
const OV = new Map(), pk = p => f5(p.lat) + ',' + f5(p.lon), clock = () => window.__now || Date.now();
let ovJob = null;
function withPlace(p, tz, fn) { const a = [LAT, LON, TZ]; setPlace(p.lat, p.lon, tz); try { return fn(); } finally { setPlace(...a); } } // Rechnung für einen anderen Ort
const ovOk = p => { const e = OV.get(pk(p)); return e && clock() - e.at < H && (e.mosDone || !USE.includes('mos')); };
function ovDays(p) {
  if (samePlace(p, place)) return last;
  const e = ovOk(p) && OV.get(pk(p)); if (!e) return null;
  try { return withPlace(p, e.tz, () => evaluate(e, nowL(), wingNow().lim)); } catch { return null; }
}
let ovAt = 0; // letzte Abfrage der Übersicht
function ovRows() {
  return (store.get('places') || []).map((p, i) => {
    const d = ovDays(p), cur = samePlace(p, place), em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: 'Ja', VIELLEICHT: 'Vllt.', NEIN: 'Nein', VORBEI: 'Vorbei' }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const w = (d || []).slice(0, 2).filter(x => x.wins.length).map(x => `${x.k ? 'Morgen' : 'Heute'} ${when(x)}`);
    return `<button data-op="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${w.map(x => `<small>${x}</small>`).join('')}</b>${em(0)}${em(1)}</button>`; }).join('');
}
function ovDraw() { const o = $('#op'); if (o) o.innerHTML = ovRows(); }
function myPlaces() { // Übersicht auf der Hauptseite, ab zwei Plätzen
  const n = (store.get('places') || []).length; if (n < 2) return '';
  return fold('orte', 'map', 'Meine Plätze', `${n} Plätze, heute und morgen im Vergleich`, 'orte', `<div class="ol"><div class="plh"><span></span><span>Heute</span><span>Morgen</span></div><div id="op">${ovRows()}</div></div>`);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (!b) return; const p = (store.get('places') || [])[b.dataset.op]; if (p && !samePlace(p, place)) { usePlace(p); scrollTo(0, 0); } });
let edit = false, gone = null; // Orte löschen: Modus und zuletzt gelöschter Ort {p, i}
function places(ps = store.get('places') || []) {
  const show = ps.length > 1 || (ps.length === 1 && (fresh || !samePlace(ps[0], place))) || !!gone; $('#pl').hidden = !show; if (!show) return;
  const miss = new Set();
  $('#pl').innerHTML = `<div class="plh"><h3>Meine Plätze</h3>${edit ? '' : '<span>Heute</span><span>Morgen</span>'}</div>` + ps.map((p, i) => {
    const d = ovDays(p), cur = !fresh && samePlace(p, place), src = cur ? raw : OV.get(pk(p)); if (d && src) src.failed.filter(m => USE.includes(m)).forEach(m => miss.add(MODELS[m].name));
    const em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: 'Ja', VIELLEICHT: 'Vllt.', NEIN: 'Nein', VORBEI: 'Vorbei' }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const wd = d ? ['heute', 'morgen'].filter((_, k) => d[k] && d[k].v !== 'VORBEI' && misfit(d[k], p.dirs)) : [], sm = [cur && 'gerade gewählt', wd.length && `Windrichtung ${wd.join(' und ')} prüfen`].filter(Boolean).join(', ');
    if (edit) return `<div class="pe"><b>${esc(p.name)}${cur ? '<small>gerade gewählt</small>' : ''}</b>${cur ? '' : `<button data-x="${i}" aria-label="${esc(p.name)} löschen">Löschen</button>`}</div>`;
    return `<button data-p="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${sm ? `<small>${sm}</small>` : ''}</b>${em(0)}${em(1)}</button>`; }).join('')
    + (edit ? '' : !ovJob && ps.some(p => !(!fresh && samePlace(p, place)) && !ovDays(p)) ? '<p class="s">Ein Strich heißt: gerade keine Daten.</p>' : miss.size ? `<p class="s">Nicht geladen: ${esc([...miss].join(', '))}.</p>` : '');
  if (gone) $('#pl').innerHTML += `<div class="pe" role="status"><span>„${esc(gone.p.name)}“ gelöscht</span><button id="un">Rückgängig</button></div>`;
  $('#pl').innerHTML += `<button id="ed">${edit ? 'Fertig' : 'Orte löschen'}</button>`;
  $('#pl').onclick = e => {
    const x = e.target.closest('[data-x]'), all = store.get('places') || [];
    if (x) { const i = +x.dataset.x; gone = { p: all[i], i }; store.set('places', all.filter((_, k) => k !== i)); places(); $('#un').focus({ preventScroll: true }); return; }
    if (e.target.closest('#un')) { all.splice(gone.i, 0, gone.p); store.set('places', all); gone = null; places(); $('#ed').focus({ preventScroll: true }); return; }
    if (e.target.closest('#ed')) { edit = !edit; gone = null; places(); if ($('#ed')) $('#ed').focus({ preventScroll: true }); return; }
    const b = e.target.closest('[data-p]'); if (b) { $('#pick').close(); usePlace(ps[b.dataset.p]); }
  };
}
function overview() { // alle Plätze in einer Abfrage je Modell
  if (ovJob) return; const todo = (store.get('places') || []).filter(p => (fresh || !samePlace(p, place)) && !ovOk(p)); if (!todo.length) return;
  const at = ovAt = clock(), got = todo.map(() => ({ at, models: {}, failed: [], mos: null, mosDone: false, tz: null }));
  const all = { lat: todo.map(p => f5(p.lat)).join(','), lon: todo.map(p => f5(p.lon)).join(',') };
  ovJob = (async () => {
    await Promise.all(Object.keys(MODELS).map(async m => {
      try { const j = JSON.parse(await net(withPlace(all, null, () => modelUrl(m, 2)))), a = Array.isArray(j) ? j : [j]; if (a.length !== todo.length || a.some(x => !x.hourly || !x.hourly.time)) throw Error('keine Daten'); a.forEach((x, i) => { got[i].models[m] = { elevation: x.elevation, hourly: x.hourly }; got[i].tz = got[i].tz || x.timezone; }); }
      catch { got.forEach(g => g.failed.push(m)); }
    }));
    if (USE.includes('mos')) await Promise.race([new Promise(r => setTimeout(r, 15e3)), Promise.all(todo.map(async (p, i) => {
      const g = got[i], ic = g.models.icon_seamless; if (!ic) return;
      try { const s = mosPick(JSON.parse(await net(withPlace(p, null, mosSources))).sources, ic.elevation ?? 140, at); if (s) { const w = JSON.parse(await net(mosUrl(s.src, at))).weather; g.mos = withPlace(p, g.tz, () => ({ id: s.id, km: s.km, rows: mosRows(w, s.src) })); } } catch { } // ohne Station zählen die Modelle allein
    }))]);
    todo.forEach((p, i) => { got[i].mosDone = USE.includes('mos'); if (got[i].models.icon_seamless) OV.set(pk(p), got[i]); });
  })().catch(() => { }).then(() => { ovJob = null; if ($('#pick').open) places(); ovDraw(); });
}
function usePlace(p, voll) { // voll: gespeicherte Orte nicht verdrängen, wenn die Liste voll ist
  const first = fresh; fresh = false;
  const known = (store.get('places') || []).find(x => samePlace(x, p));
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], web: webLink(p.web ?? (known && known.web)) || '', name: (p.name || '').trim().slice(0, 40) || 'Eigene Markierung' };
  const old = store.get('places') || [], all = voll && !known && old.length > 5 ? old : [place, ...old.filter(x => !samePlace(x, place))].slice(0, 6);
  store.set('place', place); store.set('places', all); lost = !store.get('place'); setWing(); limForm(); showPlace();
  if (!first && raw && samePlace(raw.loc || HOME, place)) { render(''); return; }
  if (raw && start && samePlace(raw.loc || HOME, start)) ZW[pk(start)] = raw; // der geplante Flug behält sein Wetter
  if (raw && raw.loc) OV.set(pk(raw.loc), { ...raw, mosDone: !raw.mosErr }); // für die Übersicht aufheben
  setPlace(place.lat, place.lon); raw = null; sel = null; hour = null; $('#app').innerHTML = ''; busy = false; last = null; tell(null); render(''); load();
}
async function nameOf(p) { // Ortsname zur Markierung
  try { const j = JSON.parse(await net(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=${LANG}&lat=${f5(p.lat)}&lon=${f5(p.lon)}`)), a = j.address || {}; return a.village || a.hamlet || a.town || a.suburb || a.city || a.municipality || j.name || ''; } catch { return ''; }
}
const webMsg = bad => { $('#wl').textContent = bad ? 'Das ist kein gültiger Link. Kopiere die Adresse der Station aus dem Browser.' : 'Kennst du eine private Station in der Nähe? Den Link öffnest du dann bei „Gerade gemessen“.'; $('#wl').className = bad ? 't2' : ''; };
$('#wu').oninput = () => webMsg();
let ddirs = []; // Windrichtungen in der Ortsauswahl
function showDirs() { $('#dw').innerHTML = DIRS.map(x => `<button type="button" data-w8="${x}" aria-pressed="${ddirs.includes(x)}">${DIRT[DIRS.indexOf(x)]}</button>`).join(''); $('#dh').textContent = ddirs.length ? 'Bei anderem Wind warnt dich die App.' : 'Nichts gewählt heißt: Die Richtung ist egal.'; }
$('#dw').onclick = e => { const b = e.target.closest('[data-w8]'); if (!b) return; const x = b.dataset.w8; ddirs = ddirs.includes(x) ? ddirs.filter(y => y !== x) : DIRS.filter(y => y === x || ddirs.includes(y)); showDirs(); $(`[data-w8="${x}"]`).focus({ preventScroll: true }); };
function setDraft(p, name, move) {
  const k = (store.get('places') || []).find(x => samePlace(x, p)), near = draft && Math.hypot(draft.lat - p.lat, (draft.lon - p.lon) * .65) < .02; // Markierung nur zurechtgeschoben: Richtungen behalten
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); $('#wu').value = p.web ?? (k ? k.web || '' : near ? $('#wu').value : ''); webMsg(); showDirs(); $('#pu').textContent = zmode === 's' ? 'Zwischenziel übernehmen' : zmode === 'a' ? 'Startplatz übernehmen' : zmode ? 'Ziel übernehmen' : !fresh && samePlace(p, place) ? 'Speichern' : 'Diesen Ort nehmen';
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').setAttribute('aria-disabled', 'false');
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = 'Name wird gesucht …'; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = 'Eigene Markierung'; if (!$('#dn').value) $('#dn').value = n; }); }
}
let zmode = false; // Ortsauswahl: false Wetterort, true Ziel, 's' Zwischenziel, 'a' Start der Route
let weg = null; // geplante Strecke in der Ortsauswahl, zur Orientierung
function showWeg(z) {
  if (weg) { weg.remove(); weg = null; } if (!z || fresh || !map) return;
  const P = [place, ...zPts()], A = ziel ? zFull().map(i => [P[i].lat, P[i].lon]) : []; weg = L.layerGroup().addTo(map);
  if (A.length > 1) L.polyline(A, { color: '#0b5a8a', weight: 4, opacity: .7, dashArray: '9 7', interactive: false }).addTo(weg);
  P.forEach((p, i) => { if (!p || (z === 'a' && !i) || (z === true && ziel && i === zZ())) return; // dort sitzt schon die Markierung
    const m = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'zi1', iconSize: [26, 26], html: String(i + 1) }) }).addTo(weg), t = !i ? 'Start' : i === zZ() ? 'Ziel' : ''; if (t) m.bindTooltip(t, { permanent: true, direction: 'bottom', offset: [0, 10], className: 'zt1' }); });
  if ((z === 's' || z === 'a') && ziel) map.fitBounds(P.map(p => [p.lat, p.lon]), { padding: [44, 44], maxZoom: 13, animate: false });
}
function openPick(msg, z = false) {
  zmode = z; $('#pick').classList.toggle('zi', z); $('#ph').textContent = z === 's' ? 'Zwischenziel wählen' : z === 'a' ? 'Startplatz wählen' : z ? 'Ziel wählen' : 'Ort wählen'; const leer = z && z !== 'a' && (z === 's' || !ziel), at = z && z !== 'a' && ziel ? ziel : place;
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: 'Vergrößern', zoomOutTitle: 'Verkleinern' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: 'Markierung', icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else { map.setView([at.lat, at.lon], leer ? 10 : 12); if (leer) pin.remove(); } showWeg(z); }
  $('#zq').hidden = !z; $('#zq').innerHTML = z ? (store.get('places') || []).map((p, i) => samePlace(p, place) || zPts().some(q => q && samePlace(p, q)) ? '' : `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('') : '';
  draft = null; ddirs = []; $('#wu').value = ''; webMsg(); showDirs();
  if (fresh || leer) { $('#pu').textContent = z === 's' ? 'Zwischenziel übernehmen' : z === 'a' ? 'Startplatz übernehmen' : z ? 'Ziel übernehmen' : 'Diesen Ort nehmen'; $('#dn').value = ''; $('#dn').placeholder = 'Name des Ortes'; $('#dc').textContent = 'noch keine'; $('#pu').setAttribute('aria-disabled', 'true'); $('#pm').textContent = msg || ''; $('#ps').hidden = false; $('#ps').textContent = z === 's' ? 'Suche ein Zwischenziel oder tippe auf die Karte.' : z && z !== 'a' ? 'Suche dein Ziel oder tippe auf die Karte.' : 'Suche deinen Startplatz oder tippe auf die Karte.'; } else { $('#ps').hidden = true; setDraft(at, at.name); }
  edit = false; gone = null; overview(); places(); $('#pick').scrollTop = 0;
}
let seek = null; // laufende Standortsuche: die Markierung zu Beginn
function seeking(on) { $('#lo').disabled = on; $('#lo span').textContent = on ? 'Standort wird gesucht …' : 'Aktuellen Standort verwenden'; }
window.onLocate = (lat, lon, acc, err) => {
  const s = seek; seek = null; seeking(false); if (!s || !$('#pick').open || draft !== s.draft) return; // inzwischen anders entschieden
  if (err) { $('#pm').textContent = { nein: 'Die App darf den Standort nicht sehen. Erlauben kannst du es in den Handy-Einstellungen: Apps, Flugwetter, Berechtigungen, Standort.', aus: 'Der Standort ist am Handy ausgeschaltet. Schalte ihn ein und tippe noch einmal.' }[err] || 'Kein Standort gefunden. Versuche es im Freien noch einmal oder tippe auf die Karte.'; return; }
  setDraft({ lat, lon }, '', true); $('#sr').innerHTML = ''; if (acc > 500) $('#pm').textContent = `Nur ungefähr gefunden (auf etwa ${acc < 1000 ? acc + ' m' : de(acc / 1000) + ' km'}). Schiebe die Markierung bei Bedarf zurecht.`;
};
$('#lo').hidden = !(native && native.locate);
$('#lo').onclick = () => { seek = { draft }; seeking(true); $('#pm').textContent = ''; native.locate(); };
const PLATZ = /(?:segel|sonder|verkehrs)?(?:flugplatz|fluggelände|flugplätze|flughafen|landeplatz|startplatz)|airfield|airport|aérodrome|aéroport|lotnisko|letiště|aeroporto|aviosuperficie/i;
async function osm(q) { // Ortssuche bei OpenStreetMap, Flugplätze zuerst
  const j = JSON.parse(await net(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&addressdetails=1&accept-language=${LANG}&q=${encodeURIComponent(q)}`)), air = x => x.category === 'aeroway' || x.type === 'aerodrome';
  return j.filter(x => x.lat && x.lon).sort((x, y) => air(y) - air(x)).slice(0, 6).map(x => { const d = x.address || {}, n = x.name || String(x.display_name || '').split(',')[0]; return { name: n, latitude: +x.lat, longitude: +x.lon, admin2: [d.village || d.town || d.city].find(v => v && v !== n), admin1: d.state, country: d.country }; });
}
async function search(q) {
  q = q.trim(); if (!q) return; $('#pm').textContent = '';
  const c = parseCoords(q); if (c) { setDraft(c, '', true); $('#sr').innerHTML = ''; return; }
  if (/https?:\/\//.test(q)) { fromLink(q); return; }
  try {
    const om = async n => JSON.parse(await net(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=${LANG}&name=${encodeURIComponent(n)}`)).results || [];
    let a = PLATZ.test(q) ? [] : await om(q), off = false; // Flugplätze kennt nur OpenStreetMap
    if (!a.length) try { a = await osm(q); } catch { off = true; }
    const kurz = q.replace(PLATZ, ' ').trim(); if (!a.length && kurz) { a = await om(kurz); if (a.length && kurz !== q) $('#pm').textContent = 'Flugplatz nicht gefunden. Wähle den Ort und schiebe die Markierung auf deinen Platz.'; }
    if (!a.length && off) throw Error('OpenStreetMap');
    $('#sr').innerHTML = a.map((x, i) => `<button data-s="${i}"><b>${esc(x.name)}</b><small>${esc([x.admin3 || x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('');
    $('#sr').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; const x = a[b.dataset.s]; $('#sr').innerHTML = ''; $('#sq').blur(); setDraft({ lat: x.latitude, lon: x.longitude }, x.name, true); };
    if (!a.length) $('#pm').textContent = 'Kein Ort gefunden. Tippe stattdessen auf die Karte.';
  } catch (e) { $('#pm').textContent = 'Die Suche hat nicht geklappt (' + e.message + ').'; }
}
async function fromLink(text) { // geteilter Text aus Google Maps
  const url = (/https?:\/\/\S+/.exec(text) || [])[0], first = text.split('\n')[0].replace(/https?:\/\/\S+/, '').trim();
  let c = parseCoords(url || text) || parseCoords(first);
  if (!c && url && native) { const id = ++seq; try { c = parseCoords(await new Promise((a, b) => { pend[id] = [a, b]; native.resolve(id, url); })); } catch { } }
  if (c) { const n = /^(abgelegte|gesetzte|dropped|markierung)/i.test(first) || parseCoords(first) ? '' : first; if ($('#pick').open) { setDraft(c, n, true); return; } usePlace({ ...c, name: n || await nameOf(c) }); return; }
  if (!$('#pick').open) openPick(); $('#pm').textContent = 'Der geteilte Link enthielt keine Koordinaten. Suche den Ort oben oder tippe auf die Karte.'; if (first) $('#sq').value = first;
}
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; if (t.startsWith('datei:')) { const i = t.indexOf('\n'); render(''); go('f'); rImport(Uint8Array.from(atob(t.slice(i + 1)), c => c.charCodeAt(0)), t.slice(6, i)); return false; } const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
// Nicht mit disabled gesperrt und zusätzlich per touchend: ältere iPhones verschlucken sonst den Klick, etwa wenn gerade die Tastatur zugeht
function take() {
  if (!$('#pick').open) return; if (!draft) { $('#pm').textContent = 'Suche zuerst einen Ort oder tippe auf die Karte.'; $('#pick').scrollTop = 0; return; }
  if (zmode) { const p = { ...draft, name: $('#dn').value }; $('#dn').blur(); $('#pick').close(); if (zmode === 's') addStop(p); else if (zmode === 'a') setStart(p); else setZiel(p); return; }
  const web = webLink($('#wu').value); if (web === null) { webMsg(true); $('#wu').focus(); return; }
  const p = { ...draft, dirs: ddirs, web, name: $('#dn').value }; $('#dn').blur(); $('#wu').blur(); $('#pick').close(); usePlace(p);
}
$('#pu').onclick = take;
{ let t0 = null; const at = e => { const t = e.changedTouches[0]; return [t.clientX, t.clientY]; };
  $('#pu').addEventListener('touchstart', e => { t0 = e.touches.length === 1 ? at(e) : null; }, { passive: true });
  $('#pu').addEventListener('touchend', e => { const p = t0 && at(e); if (p && Math.hypot(p[0] - t0[0], p[1] - t0[1]) < 12) { e.preventDefault(); take(); } t0 = null; }); }
$('#gm').onclick = () => { const u = !draft ? 'https://www.google.com/maps' : `https://www.google.com/maps/search/?api=1&query=${f5(draft.lat)}%2C${f5(draft.lon)}`; native ? native.open(u) : window.open(u, '_blank', 'noopener'); };

// Alles, was den geplanten Flug liest, läuft mit Ort und Wetter des Startplatzes
{ const w = f => (...a) => imFlug(() => f(...a)); flugDraw = w(flugDraw); reachMap = w(reachMap); zload = w(zload); addStop = w(addStop); setZiel = w(setZiel); setAb = w(setAb); setStart = w(setStart); neueRoute = w(neueRoute); alteRoute = w(alteRoute); rImport = w(rImport); rLoad = w(rLoad); rDraw = w(rDraw); oDraw = w(oDraw); for (const k of ['routen', 'oliste', 'flug']) INFO[k] = w(INFO[k]); }
document.addEventListener('input', e => { if (e.target.id === 'oq') { $('#ow').innerHTML = ul(imFlug(oRow)); $('#ow').scrollTop = 0; } });
$('#rl').addEventListener('click', () => { if (page === 'f') zload(true); });
setUnits(store.get('unit')); setRef(store.get('ref')); setUse(store.get('use')); raw = store.get('raw'); place = store.get('place');
fresh = !place; place = place || HOME; ziel = okZ(store.get('ziel')); stops = ziel ? okS(store.get('zstops')) : []; zab = store.get('zab') || null; start = okZ(store.get('zstart')); if (!start && ziel && !fresh) start = { ...zp0(place), e: 0 }; zPark(); setWing();
if (raw && !samePlace(raw.loc || HOME, place)) raw = null;
setPlace(place.lat, place.lon, raw && raw.tz); limForm(); showPlace(); showNote(); render(''); if (!takeShared()) load();
