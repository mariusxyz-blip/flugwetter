const $ = s => document.querySelector(s), native = window.Android;
let raw = null, sel = null, hour = null, view = null, // view: angezeigter Tag
  busy = false, LIM = DEFAULT_LIM, VA = 38, VS = 48; // Eigengeschwindigkeit km/h, Trimmer zu und offen (Schätzwerte, einstellbar); VS 0: nur ein Tempo
const vsOf = v => v ?? Math.min(VA + 10, 90);
// Der Browser schreibt localStorage erst nach einigen Sekunden auf die Platte. Einstellungen sichert deshalb Android sofort; raw (Wetterdaten) ist ersetzbar.
const safe = k => k !== 'raw' && native && native.keep;
const store = {
  get(k) { try { const n = safe(k) ? native.kept(k) : ''; return JSON.parse(n || localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { const j = JSON.stringify(v); if (safe(k)) native.keep(k, j); try { localStorage.setItem(k, j); } catch { } }
};
for (const k of ['place', 'places', 'lim', 'va', 'vs', 'ref', 'use', 'open', 'ok', 'note', 'sent', 'lang', 'unit', 'wname', 'wings', 'wing', 'motor', 'motors', 'mot', 'trim']) try { const j = localStorage.getItem(k); if (j && safe(k) && !native.kept(k)) native.keep(k, j); } catch { }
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
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? 'Verbleibende Stunden' : 'Tagesverlauf'}${d.rows.length > 4 ? ' (Ortszeit)' : ''}</span>${ib('tl', 'Tagesverlauf')}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.tier}" role="img" aria-label="${TL[r.tier]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} Uhr`}</div>`).join('')}</div>` : '';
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
<tr><th>Zeit</th>${R.map(r => `<td class="${r.tier}" title="${TL[r.tier]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line('Richtung', r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line('Boden', r => `<td class="${lv(r.g, 'ground')}">${wv(r.g)}</td>`)}${line('Böen', r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${wv(r.gu)}</td>`)}
${line('Höhenwind', r => `<td class="${lv(r.alt, 'alt')}">${wv(r.alt)}</td>`)}${line('Regen %', r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line('Sicht km', r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line('Temp °C', r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.tier === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6', range: 'M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Erklärung: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = store.get('open') || []; // aufgeklappte Karten, bleibt gespeichert
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${OPEN.includes(f) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); if (f === 'weit') reachMap(); if (f === 'orte' && e.target.open) { overview(); ovDraw(); } }, true);
const FOLDS = ['orte', 'mos', 'therm', 'wolken', 'air', 'tempo', 'weit', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? 'Alle Karten zuklappen' : 'Alle Karten aufklappen';
document.addEventListener('click', e => { // alle Karten auf oder zu
  if (!e.target.closest('#al')) return; OPEN = OPEN.length ? [] : [...FOLDS]; store.set('open', OPEN);
  document.querySelectorAll('[data-f]').forEach(x => { x.open = OPEN.includes(x.dataset.f); }); allBtn();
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
const NEU = '3.1'; // gehört zum Text INFO.neu: bei jeder neuen Version beides anpassen, der Test prüft es
$('#vn').textContent = `Version ${NEU}: Was ist neu?`; $('#vn').onclick = () => info('neu'); $('#si').onclick = () => info('si'); $('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  si: () => ['Ist die App sicher?', li(['<b>Wer steckt dahinter?</b> Ein Motorschirmflieger. Die App ist ein Hobbyprojekt, programmiert mit Hilfe einer KI (Claude). Sie ist kostenlos und ohne Werbung.',
    '<b>Welche Daten?</b> Kein Konto, kein Tracking, kein eigener Server. Orte und Einstellungen bleiben auf dem Handy. Nur Koordinaten und Suchbegriffe gehen an die Wetter- und Kartendienste. Mehr steht unter „Datenschutz“.',
    native ? '<b>Welche Rechte?</b> Internet, Meldungen und Standort. Den Standort nur, wenn du auf „Aktuellen Standort verwenden“ tippst. Kein Zugriff auf Kontakte, Fotos, Nachrichten oder Mikrofon.' : '<b>Welche Rechte?</b> Nur der Standort, und auch der nur, wenn du auf „Aktuellen Standort verwenden“ tippst und es erlaubst. Es wird nichts installiert, die App läuft im Browser.',
    '<b>Wo liegt sie?</b> Auf GitHub. Jeder kann sie dort herunterladen, ändern kann sie nur der Entwickler.',
    ...(native ? ['<b>Warum warnt Android beim Installieren?</b> Weil die App nicht aus dem Play Store kommt. Das ist bei jeder solchen App so. Lade sie nur von der offiziellen Seite. Updates nimmt Android nur an, wenn sie mit demselben Schlüssel unterschrieben sind.', '<b>Selbst prüfen:</b> Du kannst die Installationsdatei auf virustotal.com von vielen Virenscannern prüfen lassen. Oder du nutzt die Fassung im Browser, dann wird nichts installiert.'] : [])])],
  ds: () => ['Datenschutz', `<p>Die App hat kein Konto, keine Werbung und keine Auswertung deines Verhaltens. Der Entwickler bekommt keine Daten von dir, außer du schreibst ihm selbst eine Feedback-Mail.</p>${li(['<b>Auf dem Handy</b> bleiben deine Orte, Einstellungen und die letzten Wetterdaten.' + (native ? ' Beim Deinstallieren werden sie gelöscht.' : ' Löschst du die App vom Home-Bildschirm oder die Websitedaten in Safari, sind sie weg.'), '<b>Standort:</b> nur wenn du auf „Aktuellen Standort verwenden“ tippst, nie im Hintergrund. Du kannst den Ort auch von Hand wählen.', '<b>Koordinaten</b> deiner gespeicherten Orte gehen verschlüsselt an Open-Meteo und Bright Sky, damit sie das Wetter liefern.' + (native ? ' Mit Widget oder Meldungen passiert das auch im Hintergrund.' : ''), '<b>Karten und Ortsnamen</b> kommen von OpenStreetMap, auch die Karte zur Reichweite. Die Ortssuche kommt von Open-Meteo und OpenStreetMap.', '<b>Tasten zu anderen Seiten</b> (Windy, mosmix.de, Google Maps, deine Wetterstation) öffnen sich außerhalb der App.' + (native ? ' Teilst du einen Kurzlink aus Google Maps, ruft die App ihn bei Google ab.' : ''), ...(native ? ['<b>Neue Versionen:</b> Beim Öffnen fragt die App bei GitHub nach, ob es ein Update gibt. Dabei werden keine Orte übertragen.'] : []), native ? 'Alle diese Dienste sehen dabei technisch bedingt deine <b>IP-Adresse</b>.' : 'Alle diese Dienste und der Anbieter, bei dem diese Seite liegt, sehen dabei technisch bedingt deine <b>IP-Adresse</b>.'])}<!--ANBIETER-->`],
  lz: () => ['Quellen und Lizenzen', `${li([`<b>Wetter:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, mit Daten von DWD, ECMWF, Météo-France, NOAA und UK Met Office`, `<b>MOSMIX, Messwerte und amtliche Warnungen:</b> ${ext('https://www.dwd.de/', 'Deutscher Wetterdienst')}, ${ext(BY, 'CC BY 4.0')}, über ${ext('https://brightsky.dev/', 'Bright Sky')}. Die Werte sind für die App umgerechnet und gerundet.`, `<b>Karte und Ortsnamen:</b> ${ext('https://www.openstreetmap.org/copyright', '© OpenStreetMap-Mitwirkende')}, ODbL`, `<b>Kartenanzeige:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, BSD-2-Lizenz, © Volodymyr Agafonkin, CloudMade`])}<p>Die Bewertung (Ja, Vielleicht, Nein) berechnet die App selbst. Sie stammt nicht von den Wetterdiensten.</p>`],
  lang: () => ['Sprache', `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  orte: () => ['Meine Plätze', `<p>Alle gespeicherten Plätze mit heute und morgen untereinander. So siehst du auf einen Blick, wo du fliegen kannst.</p><p>Darunter steht das Flugfenster. Antippen wechselt zum Platz. Neue Plätze legst du über <b>Ort ändern</b> an, höchstens 6.</p><p>Bewertet wird nur das Wetter an den Plätzen selbst, nicht auf der Strecke dazwischen.</p>`],
  hoehe: () => ['MSL, NN und AGL', `${li(['<b>MSL:</b> Höhe über dem Meeresspiegel. Das ist praktisch dasselbe wie „über Normalnull“ (NN). So stehen Höhen auf Luftfahrtkarten.', '<b>AGL:</b> Höhe über Grund, hier immer ab deinem Platz. Der Platz selbst liegt also auf 0 m AGL.'])}<p>Gerechnet wird: Höhe deines Platzes plus Flughöhe über Grund ergibt die Flughöhe über dem Meer.</p><p>Die Platzhöhe kommt aus einem Geländemodell mit etwa 90 m Raster. In steilem Gelände kann sie deutlich abweichen. Fliegst du über tieferes oder höheres Gelände, ändert sich dein Abstand zum Boden.</p><p>Die Werte sind gerundet und nicht für Luftraumgrenzen gedacht. Dafür zählen Höhenmesser und aktuelle Karte.</p>`],
  app: () => ['So liest du die App', `<p><b>Für Motorschirmflieger</b> in ganz Europa, am genauesten in Deutschland und den Nachbarländern.</p><p><b>Ein persönlicher Wettercheck ist immer nötig.</b> Die App ist nur eine Hilfe, alle Angaben sind ohne Gewähr.</p><p>Oben steht, ob du am gewählten Tag fliegen kannst:</p>${li(['<b>Ja:</b> mindestens 2 Stunden am Stück ist alles im grünen Bereich (am Tagesende reicht 1 Stunde).', '<b>Vielleicht:</b> es gibt ein Fenster, aber einzelne Werte sind grenzwertig.', '<b>Nein:</b> kein ausreichendes Fenster.', '<b>Vorbei:</b> für heute ist es zu spät.'])}<p>Die Karten weiter unten zeigen das Wichtigste in einer Zeile. Antippen klappt sie auf, und das bleibt so, bis du sie wieder schließt.</p><p>Unter <b>Ort ändern</b> siehst du alle deine Plätze mit heute und morgen. Antippen wechselt den Platz, mit <b>Orte löschen</b> räumst du auf. Dort gibst du auch an, bei welchen <b>Windrichtungen</b> du starten kannst. Passt der Wind nicht, warnt die App. Ja, Vielleicht oder Nein ändert das nicht.</p><p>Oben wählst du den Tag. Ab 3 Tagen im Voraus ist es nur eine Tendenz.</p><p><b>Windmodelle</b> zählt, wie viele Wettermodelle für sich allein Ja, Vielleicht oder Nein sagen. Je einiger, desto verlässlicher.</p><p><b>Start gegen SW</b> heißt: Der Wind kommt aus Südwest, du startest in diese Richtung.</p><p>Alle <b>Uhrzeiten</b> sind Ortszeit am gewählten Ort, nicht UTC. In NOTAM und amtlichem Flugwetter steht dagegen UTC: in Deutschland im Winter 1 Stunde dazurechnen, im Sommer 2.</p><p>Den <b>Ort</b> änderst du mit der Taste direkt unter dem Titel.</p><p>Mit dem Pfeil oben rechts lädst du neue Daten. „Stand“ zeigt, von wann sie sind.</p>`],
  jetzt: () => ['Gerade gemessen', `<p>Echte Messung der nächsten Station des Deutschen Wetterdienstes, die Wind misst. Keine Vorhersage.</p>${li(['<b>Wind:</b> Mittel der letzten 10 Minuten in 10 m Höhe.', '<b>Böen:</b> stärkste Böe der letzten Stunde.', '<b>Vergleich:</b> In Klammern steht, was ICON für jetzt vorhersagt. Weicht die Messung deutlich ab, stimmt die Vorhersage gerade nicht.'])}<p>Die Station steht nicht an deinem Platz. Je weiter weg und je hügeliger, desto weniger gilt der Wert. Schau vor Ort immer selbst auf den Windsack.</p><p>Stationen gibt es fast nur in Deutschland und nahe der Grenze. Die Werte sind oft 15 bis 45 Minuten alt.</p><p><b>Meine Wetterstation:</b> Tippe auf „+ Meine Wetterstation“ und füge den Link einer Station ein. Der Knopf öffnet sie im Browser. Ihre Werte zählen nicht für Ja oder Nein.</p>`],
  dwd: () => ['Amtliche Warnungen', `<p>Diese Warnungen gibt der Deutsche Wetterdienst für deine Gemeinde heraus, die App zeigt den Text unverändert.</p>${li([col('f1', 'Gelb:') + ' Wetterwarnung', col('fo2', 'Orange:') + ' markantes Wetter', col('f2', 'Rot:') + ' Unwetter'])}<p>Sie ändern Ja oder Nein nicht, denn sie gelten oft nur für Teile der Gemeinde oder größere Höhen. Lies deshalb den Text. Warnungen gibt es nur für Deutschland. Im Widget und in den Meldungen erscheinen sie nicht.</p>`],
  tl: () => ['Tagesverlauf', `<p>Jedes Feld ist eine Stunde. Die Zahl ist die Uhrzeit, zu der sie beginnt: <b>15</b> bedeutet 15 bis 16 Uhr.</p>${li([col('best', 'Am besten:') + ' die ruhigsten Stunden', col('mid', 'Gut:') + ' alles grün, aber näher an deinen Grenzen', col('marg', 'Grenzwertig:') + ' mindestens ein Wert ist gelb', col('no', 'Nicht fliegbar:') + ' mindestens ein Wert ist rot', col('short', 'Fenster zu kurz:') + ' die Stunde passt, aber zu wenige am Stück'])}<p>Heute siehst du nur die Stunden, die noch übrig sind. Gezeigt wird die Zeit von etwa 30 Minuten vor Sonnenaufgang bis 30 Minuten nach Sonnenuntergang.</p>`],
  kpi: () => ['Boden, Böen, Höhenwind', `<p>Die höchsten Werte im Flugfenster. Gibt es keins, gelten alle angezeigten Stunden.</p>${li([`<b>Boden:</b> mittlerer Wind in 10 m Höhe. Gut bis ${wl(LIM.ground[0])}, Grenze bis ${wl(LIM.ground[1])} km/h.`, `<b>Böen:</b> kurze Windspitzen am Boden. Gut bis ${wl(LIM.gust[0])}, Grenze bis ${wl(LIM.gust[1])} km/h.`, `<b>Höhenwind:</b> stärkster Wind bis zu deiner Flughöhe, gerade ${refT()} über Grund. Gut bis ${wl(LIM.alt[0])}, Grenze bis ${wl(LIM.alt[1])} km/h.`])}<p>Die <b>Flughöhe</b> stellst du in den Einstellungen ein. Sie zählt über Grund, also ab deinem Startplatz. Nimm die größte Höhe, auf die du steigen willst: Weiter oben weht es meist stärker, das Ergebnis wird dann strenger. Sie gilt auch für Widget und Meldungen.</p><p>Die Grenzen kannst du in den Einstellungen ändern.</p>`],
  neu: () => [`Neu in Version ${NEU}`, li(['<b>Fehlende Daten:</b> Fehlen Werte zu Regen oder Gewitter, sagt die App höchstens Vielleicht und nennt dir, was fehlt.', '<b>Böen:</b> Melden mehrere andere Modelle zu starke Böen, heißt es ebenfalls nur noch Vielleicht.', '<b>Seit Version 3.0:</b> Meine Wetterstation. Speichere je Platz den Link zu einer Station in deiner Nähe.'])],
  scher: () => ['Scherwind und CAPE', `<p><b>Scherwind:</b> Nimmt der Wind bis ${hgt(150)} um mindestens ${wl(15)} km/h zu, bis ${hgt(300)} um ${wl(20)} km/h, oder dreht er stark, warnt die App. Dazwischen kann es turbulent sein, und oben kommst du gegen den Wind schlechter voran. Typisch ist das morgens und abends. Auf Ja oder Nein hat der Hinweis selbst keinen Einfluss.</p><p><b>CAPE:</b> Energie für Gewitter und starke Thermik. Unter 200 ruhig, ab 200 Vorsicht, über 500 nicht fliegbar.</p><p>Gezeigt wird der höchste Wert im Flugfenster. Gibt es keins, gelten alle angezeigten Stunden. Scherwind kommt aus dem Modell ICON, örtliche Effekte an Hügeln oder Waldkanten kennt es nicht.</p>`],
  hours: () => ['Stunde für Stunde', `<p>Jede Spalte ist eine Stunde. Nach links wischen zeigt weitere Stunden.</p>${li(['<b>Richtung:</b> Die Buchstaben sagen, woher der Wind kommt. Der Pfeil zeigt, wohin er weht. Rot heißt: passt nicht zu den Richtungen, die du für den Platz angegeben hast.', `<b>Böen:</b> Die Farbe zählt auch die Böigkeit, also Böen minus Wind. Gut bis ${wl(LIM.spread[0])}, Grenze bis ${wl(LIM.spread[1])} km/h.`, '<b>Höhenwind:</b> mittlerer Wert deiner gewählten Modelle in deiner Flughöhe. Ist es darunter stärker, zählt der stärkere Wert.', '<b>Regen:</b> Wahrscheinlichkeit. Ab 30 % gelb, ab 60 % oder bei vorhergesagtem Regen rot.', '<b>Sicht:</b> unter 3 km gelb, unter 1,5 km oder bei Nebel rot. Ein Strich heißt: keine Daten.'])}`],
  why: () => ['Warum?', `<p>Hier steht, welche Werte den Tag schwierig machen und zu welchen Uhrzeiten.</p>${li([col('f2', 'Zu viel:') + ' in diesen Stunden nicht fliegbar', col('f1', 'Grenze:') + ' möglich, aber mit Vorsicht'])}<p><b>Böigkeit</b> ist der Unterschied zwischen Böen und mittlerem Wind. Ein großer Unterschied bedeutet unruhige Luft.</p>`],
  air: () => ['Höhenwinde', `<p>Tippe oben eine Uhrzeit an. Jeder Balken zeigt den Wind in dieser Höhe über dem Boden, je länger, desto stärker.</p>${li([`Die gestrichelten Linien sind deine Grenzen: ${wl(LIM.alt[0])} und ${wl(LIM.alt[1])} km/h.`, `In ${hgt(10)} Höhe gelten deine Grenzen für Bodenwind: ${wl(LIM.ground[0])} und ${wl(LIM.ground[1])} km/h.`, 'Der Pfeil zeigt, wohin der Wind weht. Die Buchstaben sagen, woher er kommt.'])}<p><b>Scherwind:</b> Nimmt der Wind bis ${hgt(150)} um mindestens ${wl(15)} km/h zu, bis ${hgt(300)} um ${wl(20)} km/h, oder dreht er stark, warnt die App. Dazwischen kann es turbulent sein, und oben kommst du gegen den Wind schlechter voran. Typisch ist das morgens und abends. Auf Ja oder Nein hat der Hinweis selbst keinen Einfluss.</p><p>Für Ja oder Nein zählt der Wind bis zu deiner Flughöhe, gerade ${refT()} über Grund. Die Höhen darüber sind nur zur Info.</p>`],
  tempo: () => ['Dein Tempo', `<p>So schnell bist du über dem Boden, wenn du genau gegen oder genau mit dem Wind fliegst. Die Uhrzeit wählst du bei den Höhenwinden.</p>${li([col('f0', `ab ${wl(20)} km/h:`) + ' du kommst gut zurück', col('f1', `${wl(10)} bis ${wl(20)} km/h:`) + ' der Rückweg dauert lange, Sprit einplanen', col('f2', `unter ${wl(10)} km/h:`) + ' du kommst kaum oder gar nicht voran'])}<p>Bei einer Minuszahl würdest du rückwärts getragen.</p><p>${VS ? `<b>Trimmer zu</b> ist dein langsames Tempo (${wv(VA)} km/h), <b>offen</b> das schnelle mit offenem Trimmer oder beschleunigt (${wv(VS)} km/h).` : `Gerechnet wird mit ${wv(VA)} km/h Eigengeschwindigkeit.`} ${VA === 38 || VS === vsOf(null) ? 'Startwerte sind nur geschätzt, jeder Schirm ist anders.' : ''} Miss je Trimmerstellung per GPS einmal gegen und einmal mit dem Wind: Der Mittelwert ist dein Wert. Eintragen kannst du ihn in den Einstellungen.</p><p>Plane den Rückweg lieber mit dem langsamen Tempo, dann hast du mit offenem Trimmer noch Reserve. Wie du bei Turbulenz trimmst und beschleunigst, steht im Handbuch deines Schirms.</p>`],
  cmp: () => ['Modellvergleich', `<p>Jedes Wettermodell rechnet anders. Liegen die Balken nah beieinander, ist die Vorhersage sicherer.</p>${li(['<b>ICON (D2/EU):</b> Deutscher Wetterdienst, für die ersten 2 Tage sehr fein aufgelöst', '<b>AROME/ARPEGE:</b> Frankreich, in Frankreich und Umgebung ebenfalls fein', '<b>ECMWF:</b> europäisches Modell, gut für mehrere Tage', '<b>GFS:</b> USA, eher grob', '<b>UKMO:</b> Großbritannien, anfangs ausgeschaltet', '<b>MOSMIX:</b> Punktprognose des DWD für die nächste Station, anfangs ausgeschaltet'])}<p>Mit den <b>Schaltern</b> bestimmst du, welche Modelle für Ja, Vielleicht oder Nein zählen:</p>${li(['Für den Höhenwind gilt der mittlere Wert aller eingeschalteten Modelle. Mit mehreren bist du sicherer, weil ein Ausreißer weniger ausmacht.', 'Bodenwind und Böen kommen von ICON. Schaltest du ICON aus, gilt der mittlere Wert der übrigen.', 'MOSMIX zählt nur für Boden und Böen, und nur wenn es dort mehr Wind erwartet. Es ist oft strenger.', 'Regen, Wolken und Temperatur kommen immer von ICON, Thermik von GFS.'])}<p>Der Balken reicht vom schwächsten bis zum stärksten Höhenwind des Tages. Ja, Vielleicht und Nein bewerten hier nur den Wind, nicht Regen oder Nebel.</p>`],
  sun: () => ['Sonne', li(['<b>Aufgang und Untergang</b> für deinen Ort. Der orange Punkt zeigt, wo die Sonne gerade steht.', '<b>+30 min:</b> 30 Minuten nach Sonnenuntergang. Länger gehen die Flugfenster in der App nicht.', '<b>Dämmerung:</b> Ende der bürgerlichen Dämmerung, danach wird es richtig dunkel.'])],
  wolken: () => ['Bewölkung', `<p>Die Karte zeigt den Himmel wie im Querschnitt: oben hohe, unten tiefe Wolken. Die Zahl sagt, wie viel Prozent des Himmels bedeckt sind.</p>${li(['<b>Tiefe Wolken</b> sind für dich am wichtigsten. Sie begrenzen, wie hoch du fliegen kannst.', '<b>Mittlere und hohe Wolken</b> stören kaum, dämpfen aber die Thermik.', '<b>Gesamt</b> ist nicht die Summe, weil sich die Schichten überdecken.', '<b>Untergrenze:</b> grobe Schätzung über dem Boden aus Temperatur und Taupunkt. Sie erscheint ab 20 % tiefer Bewölkung und ist bei Hochnebel oft falsch. Gelb heißt: evtl. sehr tief.'])}<p>Schau vor dem Start immer selbst nach oben.</p>`],
  mos: () => ['MOSMIX vor Ort', `<p>MOSMIX ist die Punktprognose des Deutschen Wetterdienstes. Sie nimmt die Modelle ICON und ECMWF und korrigiert sie mit den Erfahrungen aus echten Messungen, passend zu einer Station in deiner Nähe.</p>${li(['Die farbige Zeile ist MOSMIX, darunter steht zum Vergleich ICON in Grau.', 'Sagen beide dasselbe, kannst du der Vorhersage eher trauen.', 'Erwartet MOSMIX im Flugfenster mehr Wind, als deine Grenzwerte erlauben, steht oben eine Warnung.', 'Die Station kann freier oder geschützter liegen als dein Startplatz.'])}<p>Auf Ja, Vielleicht oder Nein hat MOSMIX nur Einfluss, wenn du es im Modellvergleich einschaltest. Höhenwind liefert es nicht. Die App sucht zu jedem Ort selbst die nächste Station bis 30 km. Gibt es keine, fehlt diese Karte.</p>`],
  therm: () => ['Thermik', `<p>Die Sonne heizt den Boden auf, warme Luft steigt in Blasen auf. Unter dem Motorschirm spürst du das als Ruckeln, Steigen und Sinken.</p>${li([`${col('h0', 'Ruhig:')} kaum etwas zu spüren, angenehm zum Motorfliegen.`, `${col('h1', 'Leicht:')} ab ${de(TH[0])} m/s, es schaukelt etwas.`, `${col('h2', 'Mäßig:')} ab ${de(TH[1])} m/s, deutlich unruhig, macht weniger Spaß.`, `${col('h3', 'Stark:')} ab ${de(TH[2])} m/s, kräftige Turbulenz möglich, besser auf ruhigere Stunden warten.`])}<p>Die Zahl ist ein Mittelwert. Einzelne Aufwinde können etwa doppelt so stark sein. Berechnet aus der Erwärmung am Boden und der Höhe der durchmischten Luft im Modell GFS, die Stufen sind mein Richtwert.</p><p>Starke Thermik gilt als grenzwertig, dann steht dort höchstens „Vielleicht“. „Am besten“ bevorzugt immer ruhige Stunden. Ruhig ist es meist früh am Morgen und am Abend.</p><p>Auch Wind über Bäumen und Hügeln macht die Luft unruhig. Das steht bei „Böen“, nicht hier.</p>`],
  luft: () => ['Luft und Wolken', li([`<b>Gefühlt im Flug:</b> kälteste Stunde mit Fahrtwind, erscheint bis 10 °C.`, '<b>Taupunktabstand:</b> Temperatur minus Taupunkt. Je kleiner, desto feuchter die Luft. Unter 2 °C kann Nebel entstehen.', '<b>Wolkenuntergrenze:</b> grob aus dem Taupunktabstand berechnet. Bei Hochnebel oft falsch, also nach oben schauen.', '<b>QNH:</b> Luftdruck auf Meereshöhe zum Einstellen des Höhenmessers.', '<b>Nullgradgrenze:</b> Höhe, ab der es friert.', '<b>CAPE:</b> Energie für Gewitter und starke Thermik. Unter 200 ruhig, ab 200 Vorsicht, über 500 nicht fliegbar.'])],
  weit: () => ['Reichweite', `<p>So weit kommst du bei diesem Wind <b>hin und wieder zurück</b>, mit Sprit für den Rückweg und deiner Reserve.</p>${li(['<b>Zuerst gegen den Wind</b> ist sicherer: Der Heimweg geht schneller als der Hinweg.', '<b>Zuerst mit dem Wind</b> bist du schnell weit weg. Der Heimweg dauert dann viel länger, deshalb musst du früh umkehren.', '<b>Wind:</b> der stärkste Höhenwind während des Flugs, bis zu deiner Flughöhe. Nur für die Umkehrzeit gegen den Wind zählt der schwächste. Lässt der Wind nach, fehlt dir sonst der Rückenwind auf dem Heimweg.', '<b>Trimmer:</b> Offen bist du schneller, brauchst aber mehr Sprit. Bei wenig Wind kommst du mit geschlossenem Trimmer meist weiter, bei viel Gegenwind kann offen besser sein.', '<b>Form:</b> Bei wenig Wind ist die Fläche fast rund. Je stärker der Wind, desto schmaler wird sie in Windrichtung.', '<b>Flugzeit:</b> endet mit dem Sprit oder mit dem Flugfenster, je nachdem, was früher kommt.'])}<p>Gerechnet wird geradeaus und auf gleicher Höhe. Steigen, Kurven, Umwege und Landeanflug kosten zusätzlich Sprit, dafür ist die Reserve da. Die Karte prüft weder Luftraum noch Gelände oder Landeplätze.</p><p><b>Verlass dich in der Luft auf Tankanzeige, Uhr und GPS, nicht auf diese Karte.</b></p>`],
  mot: () => ['Meine Motoren', `${li(['<b>Tankinhalt:</b> wie viel Sprit du für den Flug einfüllst, nicht wie viel hineinpasst.', '<b>Verbrauch:</b> Liter pro Stunde im Geradeausflug. So misst du ihn: volltanken, eine Stunde normal fliegen, nachtanken. Was hineinpasst, ist dein Verbrauch.', '<b>Trimmer offen:</b> Schneller fliegen kostet mehr Sprit. Kennst du den Wert nicht, lass das Feld leer. Dann schätzt die App ihn vorsichtig aus deinen beiden Geschwindigkeiten.', '<b>Reserve:</b> bleibt im Tank und wird für die Reichweite nicht verplant.'])}<p>Der Verbrauch hängt auch von Gewicht, Schirm und Trimmer ab. Miss lieber mehrmals und nimm den höheren Wert.</p><p><b>Mehrere Motoren:</b> Lege mit „Weiteren Motor anlegen“ einen zweiten an. Dann tippst du den Motor an, mit dem du fliegst.</p><p>Alle Angaben zu Sprit, Flugzeit und Reichweite sind ohne Gewähr.</p>`],
  links: () => ['Vor dem Start prüfen', `<p>Beide Tasten öffnen Windy für deinen Ort.</p>${li(['<b>Windkarte:</b> Wind in der ganzen Region', '<b>Regenradar:</b> wo es gerade regnet'])}<p>Die App prüft weder Luftraum noch NOTAM. Das musst du vor jedem Flug selbst tun.</p>`],
  set: () => ['Grenzwerte und Schirm', `<p>Hier legst du fest, ab wann ein Wert gelb oder rot wird. Danach richten sich alle Farben und das Ja oder Nein.</p>${li(['<b>grün bis:</b> bis hier ist alles gut', '<b>gelb bis:</b> bis hier grenzwertig, darüber rot', '<b>Böigkeit:</b> Böen minus mittlerer Wind', '<b>Eigengeschwindigkeit:</b> dein Tempo bei Windstille, einmal mit geschlossenem und einmal mit offenem Trimmer. Nur für „Dein Tempo“ und die gefühlte Temperatur, nicht für Ja oder Nein'])}<p><b>Mehrere Schirme:</b> Jeder Schirm hat eigene Grenzwerte und Tempi. Lege mit „Weiteren Schirm anlegen“ einen zweiten an. Dann tippst du den Schirm an, mit dem du gerade fliegst. Er gilt an allen Plätzen.</p><p>„Standard“ stellt alles auf die Anfangswerte zurück.</p>`] };
function info(k) { const [t, b] = INFO[k](); $('#ih').textContent = t; $('#ib').innerHTML = ul(b); $('#info').showModal(); $('#ib').scrollTop = 0; }
// ---- Zwei Seiten: w = Wetter, e = Einstellungen
let page = 'w'; const pageY = { w: 0, e: 0 };
function go(p) {
  if (p === page) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
  pageY[page] = scrollY; page = p; $('#pw').hidden = p !== 'w'; $('#pe').hidden = p !== 'e'; document.body.classList.toggle('pe', p === 'e');
  document.querySelectorAll('[data-pg]').forEach(b => b.dataset.pg === p ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); if (p === 'w') reachMap(); scrollTo(0, pageY[p]);
}
$('#nav').onclick = e => { const b = e.target.closest('[data-pg]'); if (b) go(b.dataset.pg); };
window.closeInfo = () => { for (const k of ['#info', '#pick']) if ($(k).open) { $(k).close(); return true; } if (page === 'e') { go('w'); return true; } return false; }; // für die Zurück-Taste
const RI = { therm: 'therm', alt: 'wind', gust: 'gust', spread: 'gust', ground: 'flag', rain: 'rain', storm: 'storm', vis: 'eye', cloud: 'cloud', norain: 'rain', nostorm: 'storm', gdis: 'gust' };
function why(d) {
  const re = reasons(d);
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? 'Worauf achten?' : 'Warum?', '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? 'Zu viel' : /^(norain|nostorm|gdis)$/.test(x.k) ? 'Vorsicht' : 'Grenze'}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? 'Wind und Regen im grünen Bereich (Sicht: keine Daten)' : 'Wind, Regen und Sicht im grünen Bereich'}</div><em class="t0">Gut</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = `<div class="hrs" role="group" aria-label="Uhrzeit wählen">${d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.tier}"></i>${hr(r.T)}</button>`).join('')}</div>`;
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${hgt(z)}</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? wv(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${wl(v)}</s></u>`).join('');
  const full = `<details class="tab"><summary>Alle Stunden als Tabelle</summary><div class="sc"><table class="m"><tr><th>Zeit</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${hgt(z)}</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${wv(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [['Trimmer zu', VA], ['offen', VS]] : [['Tempo', VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => wv(v).replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${hgt(z)}</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${wv(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? 'Gegen den Wind kommst du nicht voran' : !VS ? `Gegen den Wind mindestens ${wv(slow[0])} km/h` : slow[0] <= 0 ? 'Gegen den Wind nur mit offenem Trimmer' : `Gegen den Wind ${wv(slow[0])} bis ${wv(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', 'Höhenwinde', `Höchstens ${wv(Math.max(...shown(d).map(r => r.alt)))} km/h bis ${refT()} Höhe`, 'air', `<p class="s ld">ICON in km/h, Höhe über Grund</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>bis ${wl(LIM.alt[0])}</span><span><i class="f1"></i>bis ${wl(LIM.alt[1])}</span><span><i class="f2"></i>über ${wl(LIM.alt[1])}</span><span>Für ${hgt(10)} gelten deine Bodenwind-Grenzen (${LIM.ground.map(wl).join(' und ')}).</span><span>Der Pfeil zeigt, wohin der Wind weht.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Scherwind um ${hr(T)} Uhr:</b> am Boden ${wv(d.rows[k].gi)} km/h, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}
${sp ? fold('tempo', 'speed', `Dein Tempo um ${hr(T)} Uhr`, slowT, 'tempo', `<p class="s ld">km/h über Grund, bei ${wv(VA)}${VS ? ' (Trimmer zu) und ' + wv(VS) + ' (offen)' : ''} km/h Eigengeschwindigkeit</p><div class="sp spk"><div><span></span><span></span><b>gegen</b><em>mit</em></div></div>${sp}<p class="s">Gegen den Wind: grün ab ${wl(20)}, gelb ab ${wl(10)}, rot darunter. Bei 0 oder weniger kommst du nicht mehr voran.</p>`) : ''}${range2(d, T)}</div>`;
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
function range2(d, T) {
  area = null; const m = motor(), box = (sub, body) => fold('weit', 'range', `Reichweite ab ${hr(T)} Uhr`, sub, 'weit', body);
  if (!m) return box('Wie weit komme ich und komme ich zurück?', '<p class="s ld">Dafür braucht die App deinen Tankinhalt und deinen Verbrauch.</p><button class="btn" data-mot>Motor eintragen</button>');
  const chips = `<div class="hrs" role="group" aria-label="Startzeit wählen">${d.rows.map(r => `<button data-rh="${r.T}" aria-pressed="${r.T === T}"><i class="${r.tier}"></i>${hr(r.T)}</button>`).join('')}</div>`, ld = '<p class="s ld">Wähle deine Startzeit</p>' + chips + (VS ? `<div class="seg" role="group" aria-label="Trimmer">${[['0', 'Trimmer zu', VA], ['1', 'Trimmer offen', VS]].map(([k, n, v]) => `<button data-trim="${k}" aria-pressed="${trimO() === (k === '1')}"><span>${n}</span><small>${wv(v)} km/h</small></button>`).join('')}</div>` : '');
  if (!d.wins.length) return box('Kein Flugfenster an diesem Tag', '<p class="s ld">Eine Reichweite gibt es nur für Stunden, in denen du fliegen kannst.</p>');
  const p = plan(d, T); if (!p) return box('Diese Stunde ist nicht fliegbar', ld + '<p class="s">Eine Reichweite gibt es nur für Stunden, in denen du fliegen kannst.</p>');
  if (p.short) return box('Zu wenig Zeit oder Sprit für einen Streckenflug', ld);
  if (p.back < 10) return box('Zu viel Wind für einen Streckenflug', ld + `<p class="s"><b class="t2">Gegen den Wind bleiben dir nur ${wv(Math.max(0, p.back))} km/h.</b> Bleib am Platz, der Heimweg ist nicht sicher.</p>`);
  const note = [...(motorsAll().length > 1 ? [esc(p.m.name)] : []), ...(p.est ? ['geschätzt'] : [])];
  area = p; const c = (n, v, e, l) => `<div><span>${n}</span><small>Umkehren nach</small><b>${v}</b><em class="t${l}">${e}</em></div>`;
  return box(`Hin und zurück bis ${far(p.x.r(0))} entfernt`, `${ld}<div class="kx kr">${c('Zuerst gegen den Wind', dur(p.x.head), 'Besser', 0)}${c('Zuerst mit dem Wind', dur(p.x.tail), p.back < 20 ? 'Langer Rückweg' : 'Früh umkehren', 1)}</div><p class="s">Kehre um, sobald die Zeit abgelaufen <b>oder</b> die Entfernung erreicht ist, je nachdem, was zuerst kommt.</p>
<div id="rk"><div id="rm" role="img" aria-label="Karte mit der Reichweite"></div>${p.W >= 1 && p.dir != null ? `<div class="rw">${arrow(p.dir)}<span>${dirN(p.dir)} ${wv(p.W)} km/h</span></div>` : ''}</div>
<div class="kv"><div><span>Flugzeit höchstens</span><b>${dur(p.t)}</b></div><div><span>Spätestens landen</span><b>${hm(p.start + Math.floor(p.t * 12 + 1e-6) * 5 * MIN)} Uhr</b></div><div><span>In Windrichtung</span><b>${far(p.x.r(0))}</b></div><div><span>Quer zum Wind</span><b>${far(p.x.r(Math.PI / 2))}</b></div></div>
<p class="s">${p.byWin ? `Begrenzt durch das Flugfenster bis ${hm(p.end)} Uhr, der Sprit würde länger reichen.` : `Begrenzt durch den Sprit, ${p.m.res} % Reserve bleiben im Tank.`} Gerechnet mit ${wv(p.V)} km/h Eigengeschwindigkeit (${esc(wingNow().name)}) und ${lit(p.use)} Litern pro Stunde${note.length ? ` (${note.join(', ')})` : ''}.</p>${p.est ? '<p class="s">Miss deinen Verbrauch mit offenem Trimmer und trage ihn in den Einstellungen ein, dann stimmt die Reichweite besser.</p>' : ''}<p class="s"><b>Sprit und Reichweite ohne Gewähr.</b> In der Luft zählen Tankanzeige, Uhr und GPS. Luftraum, Gelände und Landeplätze prüfst du selbst.</p>`);
}
function reachMap() { // festes Bild ohne Wischen, damit die Seite weiter scrollt
  if (rmap) { rmap.remove(); rmap = null; } const el = $('#rm'); if (!el || !area || !window.L || !el.offsetWidth) return;
  const to = ((area.dir ?? 0) + 180) * Math.PI / 180, P = Array.from({ length: 72 }, (_, i) => { const a = i * Math.PI / 36, r = area.x.r(a - to) / 111.32; return [place.lat + r * Math.cos(a), place.lon + r * Math.sin(a) / Math.cos(place.lat * Math.PI / 180)]; });
  rmap = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomAnimation: false, fadeAnimation: false, zoomSnap: .25 });
  const f = L.polygon(P, { color: '#0b5a8a', weight: 3, fillOpacity: .15, smoothFactor: 0, interactive: false }); rmap.fitBounds(f.getBounds(), { padding: [14, 14] }); rmap.attributionControl.setPrefix('');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(rmap); f.addTo(rmap); L.circleMarker([place.lat, place.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#c22f25', fillOpacity: 1, interactive: false }).addTo(rmap);
}
// ---- Wer fliegt mit? Fertige Nachricht zum Teilen
INFO.mit = () => {
  const d = view, W = inWin(d), mx = k => wv(Math.max(...W.map(r => r[k]))), best = d.rows.filter(r => r.tier === 'best'), b = best[0] || W[0], D = new Date(d.day), day = dname(d);
  const T = ['🪂 Wer fliegt mit?', `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}., ${place.name}`, '', d.v === 'JA' ? `Fliegbar: ${when(d)}` : `Vielleicht fliegbar: ${when(d)}`, ...(best.length ? [`Am besten: ${spans(best.map(r => r.T))}`] : []), `Boden bis ${mx('g')}, Böen bis ${mx('gu')}, Höhenwind bis ${mx('alt')} km/h${b.dir == null ? '' : `, Wind aus ${dirN(b.dir)}`}`, ...(d.sure ? [`Noch ${d.k} Tage hin, nur ${d.sure}`] : []), '', 'Ohne Gewähr, bitte prüft das Wetter selbst.', 'Flugwetter-App: https://mariusxyz-blip.github.io/flugwetter/'];
  return ['Wer fliegt mit?', `<p>Du kannst den Text vor dem Teilen noch ändern, zum Beispiel einen Treffpunkt ergänzen.</p><textarea id="mx" rows="11" aria-label="Nachricht">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Teilen</button></p>`];
};
INFO.wer = () => ['Wer fliegt mit?', `<p>Der Knopf macht aus dem Flugwetter des gewählten Tages eine fertige Nachricht. Du kannst sie noch ändern und dann in deine Gruppe schicken, zum Beispiel über WhatsApp.</p><p><b>Knopf ist grau:</b> An diesem Tag passt das Wetter nicht oder die Wetterdaten sind veraltet. Wähle dann einen anderen Tag oder lade neu.</p>`];
INFO.emp = () => { // Nachricht an Freunde
  const T = ['Hallo! 🪂', '', 'Ich habe eine tolle App für uns Motorschirmflieger und musste dabei an dich denken: Flugwetter zeigt dir auf einen Blick, ob und wann du fliegen kannst.', '', 'Sie ist kostenlos, ohne Werbung und ohne Anmeldung, für Android, iPhone und Browser.', '', 'Schau mal rein:', 'https://mariusxyz-blip.github.io/flugwetter/', '', 'Vielleicht fliegen wir ja bald mal wieder zusammen. Immer gute Landungen! 😊'];
  return ['App Freunden empfehlen', `<p>Danke, dass du die App weitersagst! Du kannst den Text vor dem Teilen noch ändern.</p><textarea id="mx" rows="13" aria-label="Nachricht">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Teilen</button></p>`];
};
document.addEventListener('click', e => { // Trimmer umschalten
  const b = e.target.closest('[data-trim]'); if (!b || !view) return; store.set('trim', +b.dataset.trim); const y = b.getBoundingClientRect().top, x = $('.hrs').scrollLeft, o = $('#air .tab').open;
  $('#air').outerHTML = ul(air(view)); document.querySelectorAll('.hrs').forEach(h => { h.scrollLeft = x; }); $('#air .tab').open = o; const n = $(`[data-trim="${b.dataset.trim}"]`); n.focus({ preventScroll: true }); reachMap(); scrollBy(0, n.getBoundingClientRect().top - y);
});
document.addEventListener('click', e => {
  if (e.target.closest('#ef')) { info('emp'); return; }
  if (e.target.closest('#mf') && view) { info('mit'); return; }
  if (e.target.closest('[data-mot]')) { go('e'); $('#mot').scrollIntoView(); $('#motv').focus({ preventScroll: true }); return; }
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
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = 'Ort fehlt noch'; $('#app').innerHTML = '<section class="ask"><h2>Wo fliegst du?</h2><p>Wähle deinen Startplatz. Dafür berechnet die App das Flugwetter.</p><button class="btn" data-w>Ort wählen</button></section>'; return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (lost) msg += '<div class="warn">Dein Browser speichert den Ort nicht, beim nächsten Öffnen ist er weg. Auf dem iPhone hilft: Einstellungen, Safari, „Alle Cookies blockieren“ ausschalten.</div>';
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? 'Keine Daten' : 'Lade …'; return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? 'Dein Platz liegt so hoch, dass es bis zu deiner Flughöhe keine Winddaten gibt. Wähle einen tieferen Ort oder setze in den Einstellungen beim Schirm alles auf Standard zurück.' : days && days.slice(1, 4).every(dark) ? 'Im Moment ist es an deinem Ort zu kurz hell für ein Flugfenster.' : 'Die gespeicherten Daten sind zu alt oder unvollständig. Bitte neu laden.'}</div>`; $('#app').innerHTML = ''; $('#st').textContent = 'Keine aktuellen Daten'; return; }
  if (old) msg += `<div class="warn old">Achtung: Daten sind ${Math.round(age)} Stunden alt. Nicht danach entscheiden, erst neu laden.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">Nicht geladen: ${esc(miss.join(', '))}. Das Ergebnis beruht auf den übrigen Quellen.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `Stand ${hm(L)} Uhr` : `Stand ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = ul(duty() + alerts() + hero(d, days, old) + measured(d) + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : 'Heute'}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: 'Ja', VIELLEICHT: 'Vllt.', NEIN: 'Nein', VORBEI: 'Vorbei', '?': '?' }[x.v]}</span></button>`).join('')}</div>` + `<div class="mfr"><button id="mf"${d.wins.length && !old ? '' : ' disabled'}>${ico('team')}<span>Wer fliegt mit?</span></button>${ib('wer', 'Wer fliegt mit?')}</div>` + ask() + myPlaces()
    + (d.rows.length ? `<button id="al" aria-expanded="${!!OPEN.length}"><span>${allT()}</span><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>` + kpis(d) + hours(d) + why(d) + mosmix(d) + thermik(d) + clouds(d) + air(d) + compare(d) + more(d) : '') + links());
  reachMap(); if ($('#pick').open) places();
  if ($('#op') && OPEN.includes('orte') && !(native && native.done) && clock() - ovAt > 10 * MIN) { overview(); ovDraw(); }
}
document.addEventListener('click', e => {
  const iq = e.target.closest('[data-i].q-i'); if (iq) { info(iq.dataset.i); return; }
  if (e.target.id === 'info' || e.target.closest('#ix')) { closeInfo(); return; }
  const b = e.target.closest('[data-d]'), q = e.target.closest('[data-h],[data-rh]'), l = e.target.closest('[data-l]');
  if (q && view) {
    const x = q.parentNode.scrollLeft, open = $('#air .tab').open, k = q.dataset.h ? 'h' : 'rh', y = q.getBoundingClientRect().top; hour = +(q.dataset.h || q.dataset.rh); $('#air').outerHTML = ul(air(view));
    document.querySelectorAll('.hrs').forEach(h => { h.scrollLeft = x; }); $('#air .tab').open = open; const n = $(`[data-${k}="${hour}"]`); n.focus({ preventScroll: true }); reachMap(); scrollBy(0, n.getBoundingClientRect().top - y);
  }
  if (b) { sel = +b.dataset.d; render(''); $(`[data-d="${sel}"]`).focus({ preventScroll: true }); }
  if (l) { const u = LINKS()[l.dataset.l][2]; native ? native.open(u) : window.open(u, '_blank', 'noopener'); }
});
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
  if (ew === undefined) ew = W.length < 2 ? 0 : null; const w = W.find(x => x.id === ew); if (!w) ew = null;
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
  const A = motorsAll(), act = motor(), many = A.length > 1, f = $('#motf'); if (em === undefined || !A.length) em = A.length ? null : 0;
  const m = A.find(x => x.id === em), neu = em === 0; if (!m && !neu) em = null; $('#mot').append(f); f.hidden = !m && !neu;
  $('#moth').textContent = !A.length ? 'Damit rechnet die App deine Reichweite aus.' : many ? 'Tippe den Motor an, mit dem du fliegst.' : 'Tippe auf den Motor, um Tankinhalt und Verbrauch zu ändern.';
  $('#ml').innerHTML = A.map(x => { const on = x.id === act.id, open = x === m, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${MOTI}<span><b>${esc(x.name)}</b><small>${lit(x.tank)} Liter, reicht etwa ${dur(fuelH(x))}</small>${many && on ? '<em>Gewählt</em>' : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-ma="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-mk="${x.id}" aria-expanded="${open}" aria-label="${esc(x.name)} bearbeiten"><span>Ändern</span>${cv}</button></div>` : `<button class="wa" data-mk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  if (m) $('#ml .on').append(f); $('#mc').hidden = neu || A.length >= 6; $('#mm').textContent = f.hidden ? msg : ''; $('#motl').textContent = f.hidden ? '' : msg;
  const v = m || {}; let nr = A.length + 1; while (A.some(x => x.name === `Motor ${nr}`)) nr++;
  $('#motn').value = v.name || (A.length ? `Motor ${nr}` : 'Mein Motor'); $('#motv').value = v.tank ? lit(v.tank) : ''; $('#motu').value = v.use ? lit(v.use) : ''; $('#moto').value = v.useO ? lit(v.useO) : ''; $('#motr').value = v.res ?? 30;
  $('#motx').hidden = !A.length; $('#motx').textContent = neu ? 'Abbrechen' : 'Löschen';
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
  store.set('motors', motorsAll().filter(x => x.id !== em)); em = undefined; motForm(); (motorsAll().length ? $('#mm') : $('#motl')).textContent = 'Motor gelöscht.'; render('');
};
$('#mc').onclick = () => { em = 0; motForm('Trage die Werte deines weiteren Motors ein.'); $('#motn').focus(); $('#motn').select(); };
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
function usePlace(p) {
  const first = fresh; fresh = false;
  const known = (store.get('places') || []).find(x => samePlace(x, p));
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], web: webLink(p.web ?? (known && known.web)) || '', name: (p.name || '').trim().slice(0, 40) || 'Eigene Markierung' };
  const all = [place, ...(store.get('places') || []).filter(x => !samePlace(x, place))].slice(0, 6);
  store.set('place', place); store.set('places', all); lost = !store.get('place'); setWing(); limForm(); showPlace();
  if (!first && raw && samePlace(raw.loc || HOME, place)) { render(''); return; }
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
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); $('#wu').value = p.web ?? (k ? k.web || '' : near ? $('#wu').value : ''); webMsg(); showDirs(); $('#pu').textContent = !fresh && samePlace(p, place) ? 'Speichern' : 'Diesen Ort nehmen';
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').setAttribute('aria-disabled', 'false');
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = 'Name wird gesucht …'; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = 'Eigene Markierung'; if (!$('#dn').value) $('#dn').value = n; }); }
}
function openPick(msg) {
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: 'Vergrößern', zoomOutTitle: 'Verkleinern' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap-Mitwirkende' }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: 'Markierung', icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else map.setView([place.lat, place.lon], 12); }
  draft = null; ddirs = []; $('#wu').value = ''; webMsg(); showDirs();
  if (fresh) { $('#pu').textContent = 'Diesen Ort nehmen'; $('#dn').value = ''; $('#dn').placeholder = 'Name des Ortes'; $('#dc').textContent = 'noch keine'; $('#pu').setAttribute('aria-disabled', 'true'); $('#pm').textContent = msg || ''; $('#ps').hidden = false; } else { $('#ps').hidden = true; setDraft(place, place.name); }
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
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
// Nicht mit disabled gesperrt und zusätzlich per touchend: ältere iPhones verschlucken sonst den Klick, etwa wenn gerade die Tastatur zugeht
function take() {
  if (!$('#pick').open) return; if (!draft) { $('#pm').textContent = 'Suche zuerst einen Ort oder tippe auf die Karte.'; $('#pick').scrollTop = 0; return; }
  const web = webLink($('#wu').value); if (web === null) { webMsg(true); $('#wu').focus(); return; }
  const p = { ...draft, dirs: ddirs, web, name: $('#dn').value }; $('#dn').blur(); $('#wu').blur(); $('#pick').close(); usePlace(p);
}
$('#pu').onclick = take;
{ let t0 = null; const at = e => { const t = e.changedTouches[0]; return [t.clientX, t.clientY]; };
  $('#pu').addEventListener('touchstart', e => { t0 = e.touches.length === 1 ? at(e) : null; }, { passive: true });
  $('#pu').addEventListener('touchend', e => { const p = t0 && at(e); if (p && Math.hypot(p[0] - t0[0], p[1] - t0[1]) < 12) { e.preventDefault(); take(); } t0 = null; }); }
$('#gm').onclick = () => { const u = !draft ? 'https://www.google.com/maps' : `https://www.google.com/maps/search/?api=1&query=${f5(draft.lat)}%2C${f5(draft.lon)}`; native ? native.open(u) : window.open(u, '_blank', 'noopener'); };

setUnits(store.get('unit')); setRef(store.get('ref')); setUse(store.get('use')); raw = store.get('raw'); place = store.get('place');
fresh = !place; place = place || HOME; setWing();
if (raw && !samePlace(raw.loc || HOME, place)) raw = null;
setPlace(place.lat, place.lon, raw && raw.tz); limForm(); showPlace(); showNote(); render(''); if (!takeShared()) load();
