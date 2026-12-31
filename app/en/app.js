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
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], WDL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const nowL = () => toLocal(window.__now || Date.now());
const r0 = v => v == null ? '–' : Math.round(v), DC = LANG === 'en' ? '.' : ',', de = (v, n = 1) => v.toFixed(n).replace('.', DC);
const arrow = d => d == null ? '' : `<svg class="ar" viewBox="0 0 16 16" role="img" aria-label="from ${dirN(d)}" style="transform:rotate(${Math.round(d + 180)}deg)"><path d="M8 1l4 6H9.2v8H6.8V7H4z" fill="currentColor"/></svg>`;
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
  return `<b>New data could not be loaded.</b> ${off ? "You have no internet connection right now." : lim ? "The weather service Open-Meteo accepts no more requests from your internet connection today, the daily limit is reached. Switch between Wi-Fi and mobile data or try again tomorrow." : "The weather service Open-Meteo cannot be reached right now. This has nothing to do with your place. The app keeps trying by itself. If it keeps failing, switch between Wi-Fi and mobile data and briefly turn off any VPN or ad blocker."}<button class="btn" data-r>Try again</button><small>Technical: ${esc(String(m).slice(0, 120))}</small>`;
}
// Schirme: Nr. 0 liegt wie früher in lim/va/vs, weitere in wings. wing: Nr. des Schirms, mit dem gerade geflogen wird; er gilt an allen Plätzen
const wingsAll = () => { const va = store.get('va') || 38; return [{ id: 0, name: store.get('wname') || "My wing", lim: store.get('lim') || DEFAULT_LIM, va, vs: store.get('vs') ?? Math.min(va + 10, 90) }, ...(store.get('wings') || [])]; };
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
  catch { if (raw !== r) return; if (n < 2) mosLater(n + 1); const b = $('[data-mr]'); if (b) { b.disabled = false; b.textContent = "Try again"; } }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-mr]'); if (!b) return; b.disabled = true; b.textContent = "Loading …"; mosMore(0); });
async function load() {
  if (fresh) { if (native && native.done) native.done(false); else if (!$('#pick').open) openPick(); return; }
  if (busy) return; busy = true; $('#rl').classList.add('busy');
  const t0 = window.__now || Date.now(), g = ++gen, loc = place, ids = Object.keys(MODELS), models = {}, failed = []; let tz = null;
  let mos = null, mosErr = false;
  const jobs = ids.map(async m => {
    try { const j = JSON.parse(await pull(modelUrl(m))); if (!j.hourly || !j.hourly.time) throw Error(j.reason || "no data"); models[m] = { elevation: j.elevation, hourly: j.hourly }; tz = tz || j.timezone; }
    catch (e) { failed.push([m, e.message]); }
  });
  const point = (async () => { // MOSMIX ist Zugabe: höchstens 20 s darauf warten
    mos = await mosGet(async () => { await jobs[ids.indexOf('icon_seamless')]; return models.icon_seamless && models.icon_seamless.elevation; }, t0, pull);
  })().catch(() => { mosErr = true; });
  // Messung und Warnungen nur bei offener App; undefined: nicht abgefragt
  let cur, curErr = false, warn, warnErr = false; const wait = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(Error("too slow")), ms))]), none = e => /404/.test(e.message);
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
  } else if (native && native.done) native.done(false); else render(trouble((failed.find(f => f[0] === 'icon_seamless') || [])[1] || "Error"));
}

const NAMES = { alt: "Wind aloft", gust: "Gusts", spread: "Gust spread (gusts minus wind)", ground: "Ground wind", rain: "Rain", storm: "Thunderstorms/strong thermals", therm: "Strong thermals", vis: "Fog/poor visibility", cloud: "Clouds possibly very low", norain: "Rain unknown, data missing", nostorm: "Thunderstorms unknown, data missing", gdis: "Models disagree on gusts" };
function reasons(d) {
  const out = [];
  for (const k in NAMES) {
    const hit = d.rows.filter(r => r.probs[k]); if (!hit.length) continue;
    const L = Math.max(...hit.map(r => r.probs[k][0])), vs = hit.map(r => r.probs[k][1]).filter(v => v != null), mx = Math.max(...vs), mn = Math.min(...vs);
    const val = /^(storm|norain|nostorm)$/.test(k) ? '' : k === 'gdis' ? `, others up to ${wv(mx)} km/h` : k === 'therm' ? ` up to ${de(mx)} m/s` : k === 'rain' ? ` up to ${r0(mx)}%` : k === 'vis' ? (vs.length ? ` from ${de(mn / 1000)} km` : '') : k === 'cloud' ? ` (base roughly ${hgt(Math.round(mn / 50) * 50)})` : ` up to ${wv(mx)} km/h${k === 'alt' && WU === 'kmh' ? ` (${Math.round(mx / 1.852)}&nbsp;kn)` : ''}`;
    out.push({ L, k, t: NAMES[k] + val, h: spans(hit.map(r => r.T)) });
  }
  return out.sort((a, b) => b.L - a.L);
}
const when = d => d.wins.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(" and ") + " h";
const dname = d => d.k === 0 ? "today" : d.k === 1 ? "tomorrow" : "on " + WDL[new Date(d.day).getUTCDay()];
const dark = d => d.sset - d.rise < 5.2 * H; // hoher Norden im Winter
const VT = { JA: "Yes", VIELLEICHT: "Maybe", NEIN: "No", VORBEI: "Over", '?': "No data" };

const LAND = '<svg class="land" viewBox="0 0 400 78" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C60 14 110 20 170 38S300 52 400 16V78H0z" fill="var(--l1)"/><path d="M0 62C80 40 150 46 220 60S340 70 400 50V78H0z" fill="var(--l2)"/></svg>';
const WING = '<svg class="wing" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 34M27 21l24 42M77 21L53 63M98 29L54 63" stroke-width="1.3"/><circle cx="52" cy="61" r="4" fill="currentColor" stroke="none"/><path d="M52 65v8l7 6" stroke-width="4" stroke-linecap="round"/><circle cx="43" cy="69" r="8" stroke-width="2"/></svg>';
function timeline(d) {
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? "Remaining hours" : "Course of the day"}${d.rows.length > 4 ? " (local time)" : ''}</span>${ib('tl', "Course of the day")}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.tier}" role="img" aria-label="${TL[r.tier]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} h`}</div>`).join('')}</div>` : '';
}
document.addEventListener('change', e => { // Modelle wählen
  const m = e.target.dataset.u; if (!m) return;
  const n = e.target.checked ? [...USE, m] : USE.filter(x => x !== m);
  if (!n.some(x => MODELS[x])) { e.target.checked = true; $('#um').textContent = "At least one weather model must stay enabled."; return; }
  setUse(n); store.set('use', USE); const y = scrollY; render(''); scrollTo(0, y); const b = $(`[data-u="${m}"]`); if (b) b.focus({ preventScroll: true });
});
const refT = () => hgt(REF === REF0 ? 470 : REF);
const feet = m => (Math.round(m * 3.28084 / 50) * 50).toLocaleString(LANG);
function heights() { // Platz und Flughöhe über dem Meer (MSL) und über Grund (AGL)
  const e = raw && raw.models.icon_seamless ? raw.models.icon_seamless.elevation : null; if (e == null) return '';
  const up = REF === REF0 ? 470 : REF, top = Math.round(e) + up, c = (n, v, u) => `<div><span>${n}</span><b>${hgt(v)}</b><small>${u}</small><small>${HU === 'm' ? feet(v) + ' ft' : v + ' m'}</small></div>`;
  return `<div class="hh">${c("Your site", r0(e), "MSL, above sea level")}${c("Flying height", up, "AGL, above ground")}${c("Flying height", top, "MSL, above sea level")}</div><div class="hi"><span>Heights at the chosen place</span>${ib('hoehe', "MSL and AGL")}</div>`;
}
const refSel = () => `<div class="fhc"><label class="fh"><span><b>My flying height</b><small>Wind aloft counts up to here, above ground</small></span><select id="fh">${REFS.map(v => `<option value="${v}"${v === REF ? ' selected' : ''}>${hgt(v === REF0 ? 470 : v)}</option>`).join('')}</select></label>${heights()}</div>`;
document.addEventListener('change', e => { if (e.target.id !== 'fh') return; setRef(+e.target.value); store.set('ref', REF); render(''); $('#fh').focus({ preventScroll: true }); });
const shown = d => d.wins.length ? inWin(d) : d.rows;
const worst = J => J.slice().sort((a, b) => (b.sh.v - b.gi) - (a.sh.v - a.gi))[0];
function danger(W) { // Scherwind und CAPE immer zeigen, auch wenn nichts anliegt
  const J = W.filter(r => r.sh), C = W.map(r => r.cap).filter(v => v != null), c = C.length ? Math.max(...C) : null, l = c == null ? 'n' : c > 500 ? 2 : c > 200 ? 1 : 0;
  return `<div class="kx"><div><span>Wind shear</span><b>${J.length ? spans(J.map(r => r.T)) : "None"}</b>${J.length ? `<small>${shearT(worst(J).sh)}</small>` : ''}<em class="t${J.length ? 1 : 0}">${J.length ? "Caution" : "Good"}</em></div><div><span>CAPE</span><b>${c == null ? '–' : r0(c)}</b><em class="t${l}">${c == null ? "no data" : ["Calm", "Caution", "Too much"][l]}</em></div></div><p class="s kn"><span>Turbulence up to ${hgt(300)} and thunderstorm energy</span>${ib('scher', "Wind shear and CAPE")}</p>`;
}
function kpis(d) { // Höchstwerte im Flugfenster, sonst der angezeigten Stunden
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, W = shown(d);
  return `<div class="kpi">${[['g', "Ground", 'ground'], ['gu', "Gusts", 'gust'], ['alt', "Wind aloft", 'alt']].map(([f, n, k]) => { const v = Math.max(...W.map(r => r[f])), l = lv(v, k); return `<div><span>${n}</span><b>${wv(v)}</b><em class="t${l}">${["Good", "Limit", "Too much"][l]}</em></div>`; }).join('')}</div><p class="s">Highest values in km/h ${d.wins.length ? "in the flying window" : "in the hours shown"}${ib('kpi', "Ground, gusts, wind aloft")}</p>${danger(W)}`;
}
const votes = d => { const a = d.models.filter(m => m.v !== '?' && USE.includes(m.m)); return ['JA', 'VIELLEICHT', 'NEIN'].map(v => [a.filter(m => m.v === v).length, VT[v]]).filter(x => x[0]).map(x => `${x[0]}× ${x[1]}`).join(', '); };
function hero(d, days, old) {
  const best = d.rows.filter(r => r.tier === 'best'), re = reasons(d); let w = '', p = [];
  if (d.wins.length) {
    w = when(d);
    p.push(best.length ? `<b>Best ${spans(best.map(r => r.T))}</b>` : "Only borderline hours");
    const b = best[0] || d.rows.find(r => r.tier === 'mid' || r.tier === 'marg');
    if (b && b.dir != null) p.push(b.g < 4 ? `Take-off direction: almost calm (${wv(b.g)} km/h from ${dirN(b.dir)})` : `Take off towards ${dirN(b.dir)} (${r0(b.dir)}°), ground ${wv(b.g)} km/h`);
    const x = misfit(d, place.dirs); if (x) p.push(`<b>Caution: wind from ${x.from} does not suit your site${x.when && `, ${x.when}`}</b>`);
    if (calm(d)) p.push(calm(d));
    const M = d.rows.filter(r => r.mos && ['best', 'mid', 'marg'].includes(r.tier)), mx = k => Math.max(...M.map(r => r.mos[k] ?? 0));
    if (!USE.includes('mos') && M.length && (mx('g') > LIM.ground[1] || mx('gu') > LIM.gust[1])) p.push(`<b>Caution: MOSMIX expects more wind, ground up to ${wv(mx('g'))}${mx('gu') ? `, gusts up to ${wv(mx('gu'))}` : ''} km/h</b>`);
    const J = inWin(d).filter(r => r.sh), top = J.length && worst(J); if (top) p.push(`<b>Caution, wind shear ${spans(J.map(r => r.T))}: ${wv(top.gi)} km/h at the ground, ${shearT(top.sh)}</b>`);
    const F = inWin(d), miss = [['norain', "Rain"], ['nostorm', "Thunderstorm"]].filter(([k]) => F.some(r => r.probs[k])).map(x => x[1]); if (F.length && F.some(r => r.vis == null && !r.probs.vis)) miss.push("Visibility");
    if (miss.length) p.push(`<b>Data missing: ${miss.join(', ')}. Please check yourself</b>`);
    if (F.some(r => r.probs.gdis)) p.push(`<b>Caution: other models show gusts up to ${wv(Math.max(...F.map(r => (r.probs.gdis || [0, 0])[1])))} km/h</b>`);
    if (d.unsure) p.push("Models disagree on wind aloft, check again shortly before");
  } else if (d.v === 'NEIN') w = re.length && re[0].L === 2 ? re[0].t : "No calm window of 2 hours or more";
  else if (d.v === 'VORBEI') w = "Too late for today";
  else if (d.v === '?' && dark(d)) w = "Not enough daylight for a flying window";
  else if (d.v === '?') w = "The weather service provides too few values for this day";
  const core = d.models.filter(m => m.v !== '?' && USE.includes(m.m)), yes = core.filter(m => m.v === 'JA').length, no = core.filter(m => m.v === 'NEIN').length;
  if (d.v === 'JA' && no >= core.length / 2) p.push(`<b>Caution: ${no} of ${core.length} models say No for wind</b>`);
  else if (d.v !== 'VORBEI' && core.length) { p.push("Wind models: " + votes(d)); };
  if (d.sure) p.push(`Still ${d.k} days away, only ${d.sure}`);
  const nx = days.find(x => x.k > d.k && x.v === 'JA') || days.find(x => x.k > d.k && x.v === 'VIELLEICHT');
  if (!d.wins.length) p.push(nx ? `Next window: <b>${dname(nx)}, ${when(nx)}</b>${nx.v === 'VIELLEICHT' ? " (maybe)" : ''}` : "No window in sight in the outlook after that");
  return `<div id="hero" class="${old || d.v === '?' ? 'x' : d.v}">${LAND}${WING}<div class="q">Flyable ${dname(d)}, ${new Date(d.day).getUTCDate()}.${new Date(d.day).getUTCMonth() + 1}.?</div><div class="v${VT[d.v].length > 6 ? ' l' : ''}">${VT[d.v]}</div><div class="w">${w}</div>${p.map(x => `<p>${x}</p>`).join('')}${timeline(d)}</div>`;
}
const dt = ms => { const t = toLocal(ms), k = Math.round((dayStart(t) - dayStart(nowL())) / 864e5); return `${k === 0 ? "today" : k === 1 ? "tomorrow" : k === -1 ? "yesterday" : WD[new Date(t).getUTCDay()]} ${hm(t)}`; };
const amt = s => esc(s).replace(/km\/h/g, 'km&#47;h'); // amtlicher Text: Einheit nicht umrechnen
const cap = s => s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function alerts() { // Amtliche Warnungen, abgelaufene fallen weg
  const n = window.__now || Date.now(), W = (raw.warn || []).filter(a => !a.b || a.b > n);
  if (raw.warnErr) return `<div class="warn">Official warnings could not be checked. Look at ${ext('https://www.dwd.de/warnungen', 'dwd.de/warnungen')} before take-off.</div>`;
  if (!W.length) return '';
  return `<section class="dw s${W[0].s}"><div class="dh">${ico('note')}<b>${W.length > 1 ? "Official warnings" : "Official warning"} (DWD)</b>${ib('dwd', "Official warnings")}</div>${W.slice(0, 5).map(a => `<div><b>${amt(cap(a.e))}</b><span>${a.a > n ? "from " + dt(a.a) : "in force now"}${a.b ? `, until ${dt(a.b)}` : a.a > n ? " h" : ''}</span><p>${amt(a.t)}</p></div>`).join('')}${W.length > 5 ? `<p>and ${W.length - 5} more</p>` : ''}</section>`;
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
  const n = window.__now || Date.now(), m = raw.cur, box = (t, x = '') => `<section class="ms">${head('gauge', "Measured just now", t, 'jetzt')}${x}${place.web ? `<button class="btn g mb" data-ow><span>My weather station</span><small>${esc(siteOf(place.web))}</small></button>` : "<button class=\"lk\" data-aw>+ My weather station</button>"}</section>`;
  if (raw.curErr) return box("Measurements could not be loaded");
  if (m === undefined) return '';
  if (!m) return box("No suitable station with wind data within 30 km");
  if (n - m.at > 75 * MIN) return box("No current measurement, please reload");
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, c = nowCheck(m, raw, n), far = Math.abs(m.dz) > 150;
  const txt = far ? `The station is ${hgt(Math.abs(m.dz))} ${m.dz > 0 ? "higher" : "lower"} than your site, the wind there can be quite different.` : !c ? '' : `${c.c > 0 ? "<b class=\"t2\">Stronger than forecast</b>" : c.c < 0 ? "Weaker than forecast" : "Matches the forecast"} (${wv(c.g)}, gusts ${wv(c.gu)} km/h)`;
  return box(`${esc(m.name)}, ${r0(m.km)} km away, ${hm(toLocal(m.at))}`, `<div class="mw"><div><span>Wind</span><b>${wv(m.g)}</b><em class="t${far ? 'n' : lv(m.g, 'ground')}">km/h</em></div><div><span>Gusts</span><b>${wv(m.gu)}</b>${m.gu == null ? "<em class=\"tn\">missing</em>" : `<em class="t${far ? 'n' : lv(m.gu, 'gust')}">km/h</em>`}</div><div><span>Direction</span><b>${dirN(m.d) || '–'}</b>${arrow(m.d)}</div></div>${txt ? `<p class="s">${txt}</p>` : ''}`);
}
const shearT = s => s.from != null ? `the wind turns from ${dirN(s.from)} to ${dirN(s.to)} by ${hgt(s.z)}` : `already ${wv(s.v)} km/h at ${hgt(s.z)}`;
const TL = { best: "Best", mid: "Good", marg: "Borderline", no: "Not flyable", short: "Window too short" };
function hours(d) {
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2', R = d.rows;
  const line = (n, f) => `<tr><th scope="row">${n}</th>${R.map(f).join('')}</tr>`;
  return `<section>${head('gauge', "Hour by hour", "km/h. Wind aloft: strongest wind up to " + refT() + " above ground. Local time", 'hours')}<div class="sc"><table class="m">
<tr><th>Time</th>${R.map(r => `<td class="${r.tier}" title="${TL[r.tier]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line("Direction", r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line("Ground", r => `<td class="${lv(r.g, 'ground')}">${wv(r.g)}</td>`)}${line("Gusts", r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${wv(r.gu)}</td>`)}
${line("Wind aloft", r => `<td class="${lv(r.alt, 'alt')}">${wv(r.alt)}</td>`)}${line("Rain %", r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line("Visib. km", r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line('Temp °C', r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.tier === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6', range: 'M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Explanation: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = store.get('open') || []; // aufgeklappte Karten, bleibt gespeichert
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${OPEN.includes(f) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); if (f === 'weit') reachMap(); if (f === 'orte' && e.target.open) { overview(); ovDraw(); } }, true);
const FOLDS = ['orte', 'mos', 'therm', 'wolken', 'air', 'tempo', 'weit', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? "Close all cards" : "Open all cards";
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
$('#vn').textContent = `Version ${NEU}: what's new?`; $('#vn').onclick = () => info('neu'); $('#si').onclick = () => info('si'); $('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  si: () => ["Is the app safe?", li(["<b>Who is behind it?</b> A paramotor pilot. The app is a hobby project, programmed with the help of an AI (Claude). It is free and has no ads.",
    "<b>Which data?</b> No account, no tracking, no server of its own. Places and settings stay on your phone. Only coordinates and search terms go to the weather and map services. More under “Privacy”.",
    native ? "<b>Which permissions?</b> Internet, notifications and location. Location only when you tap “Use current location”. No access to contacts, photos, messages or microphone." : "<b>Which permissions?</b> Only location, and only when you tap “Use current location” and allow it. Nothing is installed, the app runs in the browser.",
    "<b>Where is it hosted?</b> On GitHub. Anyone can download it there, only the developer can change it.",
    ...(native ? ["<b>Why does Android warn when installing?</b> Because the app does not come from the Play Store. That is the same for every such app. Only download it from the official page. Android only accepts updates signed with the same key.", "<b>Check for yourself:</b> you can have the installation file checked by many virus scanners on virustotal.com. Or use the browser version, then nothing is installed."] : [])])],
  ds: () => ["Privacy", `<p>The app has no account, no ads and no tracking of your behaviour. The developer receives no data from you unless you write a feedback email yourself.</p>${li(["<b>On your phone</b> stay your places, settings and the latest weather data." + (native ? " They are deleted when you uninstall the app." : " If you delete the app from the Home Screen or the website data in Safari, they are gone."), "<b>Location:</b> only when you tap “Use current location”, never in the background. You can also choose the place by hand.", "<b>Coordinates</b> of your saved places are sent encrypted to Open-Meteo and Bright Sky so they can deliver the weather." + (native ? " With the widget or notifications this also happens in the background." : ''), "<b>Maps and place names</b> come from OpenStreetMap, including the range map. The place search comes from Open-Meteo and OpenStreetMap.", "<b>Buttons to other sites</b> (Windy, mosmix.de, Google Maps, your weather station) open outside the app." + (native ? " If you share a short link from Google Maps, the app looks it up at Google." : ''), ...(native ? ["<b>New versions:</b> when opened, the app asks GitHub whether there is an update. No places are transmitted."] : []), native ? "For technical reasons, all these services see your <b>IP address</b>." : "For technical reasons, all these services and the provider hosting this page see your <b>IP address</b>."])}<!--ANBIETER-->`],
  lz: () => ["Sources and licences", `${li([`<b>Weather:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, with data from DWD, ECMWF, Météo-France, NOAA and UK Met Office`, `<b>MOSMIX, measurements and official warnings:</b> ${ext('https://www.dwd.de/', "German Weather Service (DWD)")}, ${ext(BY, 'CC BY 4.0')}, via ${ext('https://brightsky.dev/', 'Bright Sky')}. Values are converted and rounded for the app.`, `<b>Map and place names:</b> ${ext('https://www.openstreetmap.org/copyright', "© OpenStreetMap contributors")}, ODbL`, `<b>Map display:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, BSD-2 licence, © Volodymyr Agafonkin, CloudMade`])}<p>The rating (Yes, Maybe, No) is calculated by the app itself. It does not come from the weather services.</p>`],
  lang: () => ["Language", `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  orte: () => ["My sites", `<p>All saved places with today and tomorrow in one list. You see at a glance where you can fly.</p><p>The flying window is shown below. Tap to switch to the place. Add new places with <b>Change place</b>, 6 at most.</p><p>Only the weather at the places themselves is rated, not along the route between them.</p>`],
  hoehe: () => ["MSL and AGL", `${li(["<b>MSL:</b> height above mean sea level. This is how altitudes are shown on aeronautical charts.", "<b>AGL:</b> height above ground, here always measured from your site. The site itself is therefore at 0 m AGL."])}<p>Calculation: elevation of your site plus flying height above ground gives your altitude above sea level.</p><p>The site elevation comes from a terrain model with a grid of about 90 m. In steep terrain it can be clearly off. If you fly over lower or higher ground, your distance to the ground changes.</p><p>The values are rounded and not meant for airspace limits. For those, use your altimeter and a current chart.</p>`],
  app: () => ["How to read the app", `<p><b>For paramotor pilots</b> all over Europe, most accurate in Germany and its neighbours.</p><p><b>Always check the weather yourself.</b> The app is only an aid, all information is without guarantee.</p><p>The top shows whether you can fly on the chosen day:</p>${li(["<b>Yes:</b> everything is in the green for at least 2 hours in a row (1 hour is enough at the end of the day).", "<b>Maybe:</b> there is a window, but some values are borderline.", "<b>No:</b> no sufficient window.", "<b>Over:</b> it is too late for today."])}<p>The cards further down show the essentials in one line. Tap to open them; they stay open until you close them again.</p><p>Under <b>Change place</b> you see all your sites with today and tomorrow. Tap to switch site, tidy up with <b>Delete places</b>. There you also set the <b>wind directions</b> you can take off in. If the wind does not suit, the app warns you. This does not change Yes, Maybe or No.</p><p>Choose the day at the top. From 3 days ahead it is only a trend.</p><p><b>Wind models</b> counts how many weather models on their own say Yes, Maybe or No. The more they agree, the more reliable.</p><p><b>Take off towards SW</b> means: the wind comes from the southwest and you take off in that direction.</p><p>All <b>times</b> are local time at the chosen place, not UTC. NOTAMs and official aviation weather use UTC: in Central Europe add 1 hour in winter, 2 in summer.</p><p>Change the <b>place</b> with the button right below the title.</p><p>Load new data with the arrow at the top right. “As of” shows how recent it is.</p>`],
  jetzt: () => ["Measured just now", `<p>Real measurement from the nearest German Weather Service station that measures wind. Not a forecast.</p>${li(["<b>Wind:</b> average of the last 10 minutes at 10 m height.", "<b>Gusts:</b> strongest gust of the past hour.", "<b>Comparison:</b> the brackets show what ICON forecasts for right now. If the measurement differs clearly, the forecast is off at the moment."])}<p>The station is not at your site. The further away and the hillier, the less the value applies. Always check the windsock on site.</p><p>Stations exist almost only in Germany and near its borders. The values are often 15 to 45 minutes old.</p><p><b>My weather station:</b> tap “+ My weather station” and paste a station's link. The button opens it in the browser. Its values don't count towards Yes or No.</p>`],
  dwd: () => ["Official warnings", `<p>The German Weather Service issues these warnings for your municipality; the app shows its English text unchanged.</p>${li([col('f1', "Yellow:") + " weather warning", col('fo2', 'Orange:') + " significant weather", col('f2', "Red:") + " severe weather"])}<p>They do not change Yes or No, because they often apply only to parts of the municipality or higher altitudes. So read the text. Warnings exist only for Germany. They do not appear in the widget or notifications.</p>`],
  tl: () => ["Course of the day", `<p>Each field is one hour. The number is the time it starts: <b>15</b> means 15:00 to 16:00.</p>${li([col('best', "Best:") + " the calmest hours", col('mid', "Good:") + " all green, but closer to your limits", col('marg', "Borderline:") + " at least one value is yellow", col('no', "Not flyable:") + " at least one value is red", col('short', "Window too short:") + " the hour is fine, but too few in a row"])}<p>For today you only see the hours still left. Shown is the time from about 30 minutes before sunrise to 30 minutes after sunset.</p>`],
  kpi: () => ["Ground, gusts, wind aloft", `<p>The highest values in the flying window. If there is none, all hours shown count.</p>${li([`<b>Ground:</b> mean wind at 10 m height. Good up to ${wl(LIM.ground[0])}, limit up to ${wl(LIM.ground[1])} km/h.`, `<b>Gusts:</b> short wind peaks near the ground. Good up to ${wl(LIM.gust[0])}, limit up to ${wl(LIM.gust[1])} km/h.`, `<b>Wind aloft:</b> strongest wind up to your flying height, currently ${refT()} above ground. Good up to ${wl(LIM.alt[0])}, limit up to ${wl(LIM.alt[1])} km/h.`])}<p>You set the <b>flying height</b> in the settings. It counts above ground, from your take-off site. Pick the highest you want to climb: it is usually windier up there, so the result gets stricter. It also applies to the widget and notifications.</p><p>You can change the limits in the settings.</p>`],
  neu: () => [`New in version ${NEU}`, li(["<b>Missing data:</b> if rain or thunderstorm values are missing, the app says Maybe at best and tells you what is missing.", "<b>Gusts:</b> if several other models show gusts that are too strong, it is also only Maybe.", "<b>Since version 3.0:</b> My weather station. Save a link to a nearby station for each place."])],
  scher: () => ["Wind shear and CAPE", `<p><b>Wind shear:</b> if the wind increases by at least ${wl(15)} km/h up to ${hgt(150)}, by ${wl(20)} km/h up to ${hgt(300)}, or turns strongly, the app warns you. It can be turbulent in between, and up high you make less progress against the wind. This is typical in the morning and evening. The note itself does not affect Yes or No.</p><p><b>CAPE:</b> energy for thunderstorms and strong thermals. Below 200 calm, from 200 caution, above 500 not flyable.</p><p>The highest value in the flying window is shown. If there is none, all hours shown count. Wind shear comes from the ICON model, which does not know local effects at hills or forest edges.</p>`],
  hours: () => ["Hour by hour", `<p>Each column is one hour. Swipe left for more hours.</p>${li(["<b>Direction:</b> the letters say where the wind comes from. The arrow shows where it blows to. Red means: does not match the directions you set for this site.", `<b>Gusts:</b> the colour also includes the gust spread, i.e. gusts minus wind. Good up to ${wl(LIM.spread[0])}, limit up to ${wl(LIM.spread[1])} km/h.`, "<b>Wind aloft:</b> middle value of your chosen models at your flying height. If it is stronger below, the stronger value counts.", "<b>Rain:</b> probability. Yellow from 30%, red from 60% or if rain is forecast.", "<b>Visibility:</b> yellow below 3 km, red below 1.5 km or in fog. A dash means: no data."])}`],
  why: () => ["Why?", `<p>Here you see which values make the day difficult and at what times.</p>${li([col('f2', "Too much:") + " not flyable in these hours", col('f1', "Limit:") + " possible, but with caution"])}<p><b>Gust spread</b> is the difference between gusts and mean wind. A large difference means rough air.</p>`],
  air: () => ["Winds aloft", `<p>Tap a time at the top. Each bar shows the wind at that height above ground; the longer, the stronger.</p>${li([`The dashed lines are your limits: ${wl(LIM.alt[0])} and ${wl(LIM.alt[1])} km/h.`, `At ${hgt(10)} your ground wind limits apply: ${wl(LIM.ground[0])} and ${wl(LIM.ground[1])} km/h.`, "The arrow shows where the wind blows to. The letters say where it comes from."])}<p><b>Wind shear:</b> if the wind increases by at least ${wl(15)} km/h up to ${hgt(150)}, by ${wl(20)} km/h up to ${hgt(300)}, or turns strongly, the app warns you. It can be turbulent in between, and up high you make less progress against the wind. This is typical in the morning and evening. The note itself does not affect Yes or No.</p><p>For Yes or No, wind up to your flying height counts, currently ${refT()} above ground. Heights above that are for information only.</p>`],
  tempo: () => ["Your speed", `<p>This is your ground speed when flying exactly into or exactly with the wind. Choose the time in the winds aloft card.</p>${li([col('f0', `from ${wl(20)} km/h:`) + " you get back well", col('f1', `${wl(10)} to ${wl(20)} km/h:`) + " the way back takes long, plan your fuel", col('f2', `below ${wl(10)} km/h:`) + " you make little or no progress"])}<p>With a negative number you would be blown backwards.</p><p>${VS ? `<b>Trims in</b> is your slow speed (${wv(VA)} km/h), <b>out</b> the fast one with trims out or on speedbar (${wv(VS)} km/h).` : `Calculated with ${wv(VA)} km/h airspeed.`} ${VA === 38 || VS === vsOf(null) ? "Default values are only estimates, every wing is different." : ''} For each trim setting, measure by GPS once into and once with the wind: the average is your value. You can enter it in the settings.</p><p>Better plan the way back with the slow speed, so you still have a reserve with trims out. How to trim and accelerate in turbulence is in your wing's manual.</p>`],
  cmp: () => ["Model comparison", `<p>Every weather model calculates differently. If the bars are close together, the forecast is more certain.</p>${li(["<b>ICON (D2/EU):</b> German Weather Service, very high resolution for the first 2 days in and around Germany", "<b>AROME/ARPEGE:</b> France, also high resolution in and around France", "<b>ECMWF:</b> European model, good for several days ahead", "<b>GFS:</b> USA, rather coarse", "<b>UKMO:</b> United Kingdom, off by default", "<b>MOSMIX:</b> DWD point forecast for the nearest station, off by default"])}<p>Use the <b>switches</b> to decide which models count for Yes, Maybe or No:</p>${li(["For wind aloft, the middle value of all enabled models applies. Several are safer because one outlier matters less.", "Ground wind and gusts come from ICON. If you switch ICON off, the middle value of the others applies.", "MOSMIX only counts for ground wind and gusts, and only if it expects more wind there. It is often stricter.", "Rain, clouds and temperature always come from ICON, thermals from GFS."])}<p>The bar runs from the weakest to the strongest wind aloft of the day. Yes, Maybe and No here only rate the wind, not rain or fog.</p>`],
  sun: () => ["Sun", li(["<b>Sunrise and sunset</b> for your place. The orange dot shows where the sun is right now.", "<b>+30 min:</b> 30 minutes after sunset. The app's flying windows never go beyond this.", "<b>Dusk:</b> end of civil twilight, after that it gets properly dark."])],
  wolken: () => ["Clouds", `<p>The card shows the sky in cross-section: high clouds at the top, low clouds at the bottom. The number is the percentage of sky covered.</p>${li(["<b>Low clouds</b> matter most to you. They limit how high you can fly.", "<b>Mid and high clouds</b> hardly matter but dampen thermals.", "<b>Total</b> is not the sum, because the layers overlap.", "<b>Base:</b> rough estimate above ground from temperature and dew point. Shown from 20% low cloud and often wrong with low stratus. Yellow means: possibly very low."])}<p>Always look up yourself before take-off.</p>`],
  mos: () => ["MOSMIX on site", `<p>MOSMIX is the German Weather Service's point forecast. It takes the ICON and ECMWF models and corrects them with experience from real measurements, tailored to a station near you.</p>${li(["The coloured row is MOSMIX, with ICON in grey below for comparison.", "If both say the same, you can trust the forecast more.", "If MOSMIX expects more wind in the flying window than your limits allow, a warning appears at the top.", "The station may be more exposed or more sheltered than your take-off site."])}<p>MOSMIX only affects Yes, Maybe or No if you switch it on in the model comparison. It provides no winds aloft. For each place the app finds the nearest station within 30 km. If there is none, this card is missing.</p>`],
  therm: () => ["Thermals", `<p>The sun heats the ground and warm air rises in bubbles. Under a paramotor you feel this as bumps, lift and sink.</p>${li([`${col('h0', "Calm:")} hardly noticeable, pleasant for paramotoring.`, `${col('h1', "Light:")} from ${de(TH[0])} m/s, it rocks a little.`, `${col('h2', "Moderate:")} from ${de(TH[1])} m/s, clearly bumpy, less fun.`, `${col('h3', "Strong:")} from ${de(TH[2])} m/s, strong turbulence possible, better wait for calmer hours.`])}<p>The number is an average. Single updrafts can be about twice as strong. Calculated from ground heating and the depth of the mixed air in the GFS model; the levels are my rule of thumb.</p><p>Strong thermals count as borderline, so the result is “Maybe” at most. “Best” always prefers calm hours. It is usually calm early in the morning and in the evening.</p><p>Wind over trees and hills also makes the air rough. That shows under “Gusts”, not here.</p>`],
  luft: () => ["Air and clouds", li([`<b>Feels like in flight:</b> coldest hour including airflow, shown up to 10 °C.`, "<b>Dew point spread:</b> temperature minus dew point. The smaller, the more humid the air. Below 2 °C fog can form.", "<b>Cloud base:</b> roughly calculated from the dew point spread. Often wrong with low stratus, so look up.", "<b>QNH:</b> sea-level pressure for setting your altimeter.", "<b>Freezing level:</b> altitude above which it freezes.", "<b>CAPE:</b> energy for thunderstorms and strong thermals. Below 200 calm, from 200 caution, above 500 not flyable."])],
  weit: () => ["Range", `<p>This is how far you get in this wind <b>there and back</b>, with fuel for the return and your reserve.</p>${li(["<b>Upwind first</b> is safer: the way home is faster than the way out.", "<b>Downwind first</b> takes you far away quickly. The way home then takes much longer, so you have to turn back early.", "<b>Wind:</b> the strongest wind aloft during the flight, up to your flying height. Only the turn-back time for upwind first uses the weakest. If the wind drops, you would otherwise miss the tailwind on the way home.", "<b>Trims:</b> with trims out you are faster but use more fuel. In light wind you usually get further with trims in, in strong headwind trims out can be better.", "<b>Shape:</b> in light wind the area is almost round. The stronger the wind, the narrower it gets along the wind.", "<b>Flight time:</b> ends with the fuel or with the flying window, whichever comes first."])}<p>The calculation assumes straight and level flight. Climbing, turns, detours and the landing approach cost extra fuel, that is what the reserve is for. The map checks neither airspace nor terrain or landing sites.</p><p><b>In the air, rely on your fuel level, watch and GPS, not on this map.</b></p>`],
  mot: () => ["My engines", `${li(["<b>Fuel:</b> how much you fill in for the flight, not how much fits in.", "<b>Consumption:</b> litres per hour in level flight. To measure it: fill up, fly normally for an hour, refill. What fits in is your consumption.", "<b>Trims out:</b> flying faster costs more fuel. If you don't know the value, leave the field empty. The app then makes a cautious estimate from your two speeds.", "<b>Reserve:</b> stays in the tank and is not counted for the range."])}<p>Consumption also depends on weight, wing and trims. Measure more than once and use the higher value.</p><p><b>Several engines:</b> add a second one with “Add another engine”. Then tap the engine you are flying with.</p><p>All figures for fuel, flight time and range are without guarantee.</p>`],
  links: () => ["Check before take-off", `<p>Both buttons open Windy for your place.</p>${li(["<b>Wind map:</b> wind across the whole region", "<b>Rain radar:</b> where it is raining right now"])}<p>The app checks neither airspace nor NOTAMs. You must do that yourself before every flight.</p>`],
  set: () => ["Limits and wing", `<p>Here you set when a value turns yellow or red. All colours and the Yes or No follow from this.</p>${li(["<b>green up to:</b> everything is fine up to here", "<b>yellow up to:</b> borderline up to here, red above", "<b>Gust spread:</b> gusts minus mean wind", "<b>Airspeed:</b> your speed in still air, once with trims in and once with trims out. Only for “Your speed” and wind chill, not for Yes or No"])}<p><b>Several wings:</b> each wing has its own limits and speeds. Add a second one with “Add another wing”. Then tap the wing you are flying. It applies at all places.</p><p>“Default” resets everything to the initial values.</p>`] };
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
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? "What to watch?" : "Why?", '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? "Too much" : /^(norain|nostorm|gdis)$/.test(x.k) ? "Caution" : "Limit"}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? "Wind and rain in the green (visibility: no data)" : "Wind, rain and visibility in the green"}</div><em class="t0">Good</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = `<div class="hrs" role="group" aria-label="Choose time">${d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.tier}"></i>${hr(r.T)}</button>`).join('')}</div>`;
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${hgt(z)}</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? wv(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${wl(v)}</s></u>`).join('');
  const full = `<details class="tab"><summary>All hours as a table</summary><div class="sc"><table class="m"><tr><th>Time</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${hgt(z)}</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${wv(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [["Trims in", VA], ["Trims out", VS]] : [["Speed", VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => wv(v).replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${hgt(z)}</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${wv(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? "You make no progress against the wind" : !VS ? `Against the wind at least ${wv(slow[0])} km/h` : slow[0] <= 0 ? "Against the wind only with trims out" : `Against the wind ${wv(slow[0])} to ${wv(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', "Winds aloft", `At most ${wv(Math.max(...shown(d).map(r => r.alt)))} km/h up to ${refT()}`, 'air', `<p class="s ld">ICON in km/h, height above ground</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>up to ${wl(LIM.alt[0])}</span><span><i class="f1"></i>up to ${wl(LIM.alt[1])}</span><span><i class="f2"></i>above ${wl(LIM.alt[1])}</span><span>For ${hgt(10)} your ground wind limits apply (${LIM.ground.map(wl).join(" and ")}).</span><span>The arrow shows where the wind blows to.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Wind shear at ${hr(T)}:00:</b> ${wv(d.rows[k].gi)} km/h at the ground, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}
${sp ? fold('tempo', 'speed', `Speed at ${hr(T)}:00`, slowT, 'tempo', `<p class="s ld">km/h over ground, at ${wv(VA)}${VS ? " (trims in) and " + wv(VS) + " (trims out)" : ''} km/h airspeed</p><div class="sp spk"><div><span></span><span></span><b>against</b><em>with</em></div></div>${sp}<p class="s">Against the wind: green from ${wl(20)}, yellow from ${wl(10)}, red below. At 0 or less you make no more progress.</p>`) : ''}${range2(d, T)}</div>`;
}
// ---- Reichweite hin und zurück
const dur = h => { const m = Math.floor(h * 12 + 1e-6) * 5; return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`; };
const far = km => WU === 'kn' ? Math.floor(km / 1.852) + ' NM' : Math.floor(km) + ' km';
const motorsAll = () => { // frühere Testfassung: ein einzelner Motor in motor
  const L = store.get('motors'), o = store.get('motor'), A = Array.isArray(L) ? L : o ? [{ ...o, id: 1 }] : [];
  return A.filter(m => m && m.id > 0 && m.tank > 0 && m.use > 0 && m.res >= 0 && m.res < 100).map((m, i) => ({ ...m, name: String(m.name || (i ? `Engine ${m.id}` : "My engine")) }));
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
  area = null; const m = motor(), box = (sub, body) => fold('weit', 'range', `Range from ${hr(T)}:00`, sub, 'weit', body);
  if (!m) return box("How far can I go, and will I get back?", "<p class=\"s ld\">For this the app needs the fuel in your tank and your consumption.</p><button class=\"btn\" data-mot>Enter engine</button>");
  const chips = `<div class="hrs" role="group" aria-label="Choose take-off time">${d.rows.map(r => `<button data-rh="${r.T}" aria-pressed="${r.T === T}"><i class="${r.tier}"></i>${hr(r.T)}</button>`).join('')}</div>`, ld = "<p class=\"s ld\">Choose your take-off time</p>" + chips + (VS ? `<div class="seg" role="group" aria-label="Trims">${[['0', "Trims in", VA], ['1', "Trims out", VS]].map(([k, n, v]) => `<button data-trim="${k}" aria-pressed="${trimO() === (k === '1')}"><span>${n}</span><small>${wv(v)} km/h</small></button>`).join('')}</div>` : '');
  if (!d.wins.length) return box("No flying window on this day", "<p class=\"s ld\">A range is only shown for hours in which you can fly.</p>");
  const p = plan(d, T); if (!p) return box("This hour is not flyable", ld + "<p class=\"s\">A range is only shown for hours in which you can fly.</p>");
  if (p.short) return box("Not enough time or fuel for a trip", ld);
  if (p.back < 10) return box("Too much wind for a trip", ld + `<p class="s"><b class="t2">Against the wind you only have ${wv(Math.max(0, p.back))} km/h left.</b> Stay near the field, the way home is not safe.</p>`);
  const note = [...(motorsAll().length > 1 ? [esc(p.m.name)] : []), ...(p.est ? ["estimated"] : [])];
  area = p; const c = (n, v, e, l) => `<div><span>${n}</span><small>Turn back after</small><b>${v}</b><em class="t${l}">${e}</em></div>`;
  return box(`There and back up to ${far(p.x.r(0))} away`, `${ld}<div class="kx kr">${c("Upwind first", dur(p.x.head), "Better", 0)}${c("Downwind first", dur(p.x.tail), p.back < 20 ? "Long way back" : "Turn back early", 1)}</div><p class="s">Turn back as soon as the time is up <b>or</b> the distance is reached, whichever comes first.</p>
<div id="rk"><div id="rm" role="img" aria-label="Map showing the range"></div>${p.W >= 1 && p.dir != null ? `<div class="rw">${arrow(p.dir)}<span>${dirN(p.dir)} ${wv(p.W)} km/h</span></div>` : ''}</div>
<div class="kv"><div><span>Maximum flight time</span><b>${dur(p.t)}</b></div><div><span>Land by</span><b>${hm(p.start + Math.floor(p.t * 12 + 1e-6) * 5 * MIN)}</b></div><div><span>Along the wind</span><b>${far(p.x.r(0))}</b></div><div><span>Across the wind</span><b>${far(p.x.r(Math.PI / 2))}</b></div></div>
<p class="s">${p.byWin ? `Limited by the flying window until ${hm(p.end)}, the fuel would last longer.` : `Limited by the fuel, ${p.m.res}% reserve stays in the tank.`} Calculated with ${wv(p.V)} km/h airspeed (${esc(wingNow().name)}) and ${lit(p.use)} litres per hour${note.length ? ` (${note.join(', ')})` : ''}.</p>${p.est ? "<p class=\"s\">Measure your consumption with trims out and enter it in the settings, then the range is more accurate.</p>" : ''}<p class="s"><b>Fuel and range without guarantee.</b> In the air, fuel level, watch and GPS count. Check airspace, terrain and landing sites yourself.</p>`);
}
function reachMap() { // festes Bild ohne Wischen, damit die Seite weiter scrollt
  if (rmap) { rmap.remove(); rmap = null; } const el = $('#rm'); if (!el || !area || !window.L || !el.offsetWidth) return;
  const to = ((area.dir ?? 0) + 180) * Math.PI / 180, P = Array.from({ length: 72 }, (_, i) => { const a = i * Math.PI / 36, r = area.x.r(a - to) / 111.32; return [place.lat + r * Math.cos(a), place.lon + r * Math.sin(a) / Math.cos(place.lat * Math.PI / 180)]; });
  rmap = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomAnimation: false, fadeAnimation: false, zoomSnap: .25 });
  const f = L.polygon(P, { color: '#0b5a8a', weight: 3, fillOpacity: .15, smoothFactor: 0, interactive: false }); rmap.fitBounds(f.getBounds(), { padding: [14, 14] }); rmap.attributionControl.setPrefix('');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(rmap); f.addTo(rmap); L.circleMarker([place.lat, place.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#c22f25', fillOpacity: 1, interactive: false }).addTo(rmap);
}
// ---- Wer fliegt mit? Fertige Nachricht zum Teilen
INFO.mit = () => {
  const d = view, W = inWin(d), mx = k => wv(Math.max(...W.map(r => r[k]))), best = d.rows.filter(r => r.tier === 'best'), b = best[0] || W[0], D = new Date(d.day), day = dname(d);
  const T = ["🪂 Who's flying?", `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}., ${place.name}`, '', d.v === 'JA' ? `Flyable: ${when(d)}` : `Maybe flyable: ${when(d)}`, ...(best.length ? [`Best: ${spans(best.map(r => r.T))}`] : []), `Ground up to ${mx('g')}, gusts up to ${mx('gu')}, wind aloft up to ${mx('alt')} km/h${b.dir == null ? '' : `, wind from ${dirN(b.dir)}`}`, ...(d.sure ? [`Still ${d.k} days away, only ${d.sure}`] : []), '', "No guarantee, please check the weather yourselves.", "Flugwetter app: https://mariusxyz-blip.github.io/flugwetter/"];
  return ["Who's flying?", `<p>You can edit the text before sharing, for example to add a meeting point.</p><textarea id="mx" rows="11" aria-label="Message">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Share</button></p>`];
};
INFO.wer = () => ["Who's flying?", `<p>The button turns the selected day's flying weather into a ready-made message. You can still change it and then send it to your group, for example via WhatsApp.</p><p><b>Button is grey:</b> the weather isn't suitable on this day or the weather data is outdated. Choose another day or reload.</p>`];
INFO.emp = () => { // Nachricht an Freunde
  const T = ["Hi! 🪂", '', "I found a great app for us paramotor pilots and thought of you: Flugwetter shows you at a glance whether and when you can fly.", '', "It's free, with no ads and no sign-up, for Android, iPhone and browser.", '', "Take a look:", 'https://mariusxyz-blip.github.io/flugwetter/', '', "Maybe we'll fly together again soon. Happy landings! 😊"];
  return ["Recommend to friends", `<p>Thanks for spreading the word! You can still change the text before sharing.</p><textarea id="mx" rows="13" aria-label="Message">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Share</button></p>`];
};
document.addEventListener('click', e => { // Trimmer umschalten
  const b = e.target.closest('[data-trim]'); if (!b || !view) return; store.set('trim', +b.dataset.trim); const y = b.getBoundingClientRect().top, x = $('.hrs').scrollLeft, o = $('#air .tab').open;
  $('#air').outerHTML = ul(air(view)); document.querySelectorAll('.hrs').forEach(h => { h.scrollLeft = x; }); $('#air .tab').open = o; const n = $(`[data-trim="${b.dataset.trim}"]`); n.focus({ preventScroll: true }); reachMap(); scrollBy(0, n.getBoundingClientRect().top - y);
});
document.addEventListener('click', e => {
  if (e.target.closest('#ef')) { info('emp'); return; }
  if (e.target.closest('#mf') && view) { info("with"); return; }
  if (e.target.closest('[data-mot]')) { go('e'); $('#mot').scrollIntoView(); $('#motv').focus({ preventScroll: true }); return; }
  if (e.target.id !== 'mg') return; const t = $('#mx').value, copy = () => { $('#mx').select(); $('#mg').textContent = document.execCommand('copy') ? "Copied, now paste it into your message" : "Please press and hold the text"; };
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
const wx = r => { const c = r.code; return c === 45 || c === 48 ? ['fog', "Fog"] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', "Snow"] : c >= 95 ? ['rain', "Thunderstorm"] : c >= 51 ? ['rain', "Rain"] : r.cloud == null ? ['cloud', "no information"] : r.cloud < 25 ? ['sun', "sunny"] : r.cloud < 75 ? ['part', "partly cloudy"] : ['cloud', "overcast"]; };
const GRAY = [['#d3ebfa', '#14384d'], ['#b9d3e2', '#14384d'], ['#9db5c3', '#0f2a3a'], ['#5d7584', '#fff'], ['#435866', '#fff']];
function clouds(d) { // Himmel als Schnittbild: oben hohe, unten tiefe Wolken
  if (!d.rows.length || d.rows.every(r => r.cloud == null)) return '';
  const R = d.rows, mean = R.reduce((a, r) => a + (r.cloud || 0), 0) / R.length, low = Math.max(...R.map(r => r.low || 0));
  const word = mean < 15 ? "Mostly clear sky" : mean < 40 ? "Mostly sunny" : mean < 70 ? "Partly cloudy" : mean < 90 ? "Mostly cloudy" : "Overcast almost throughout";
  const cell = v => {
    if (v == null) return '<td class="tn">–</td>';
    const [b, f] = GRAY[v < 15 ? 0 : v < 40 ? 1 : v < 65 ? 2 : v < 88 ? 3 : 4], k = v < 5 ? 0 : .5 + v * .006; // Wolke wächst mit der Bedeckung
    return `<td style="background:${b};color:${f}"><svg class="cl" viewBox="0 0 34 20" aria-hidden="true">${k ? `<path transform="translate(${(17 - 16.2 * k).toFixed(1)} ${(10 - 11 * k).toFixed(1)}) scale(${k.toFixed(2)})" d="${CL}" fill="#fff"/>` : ''}</svg>${r0(v)}</td>`;
  };
  const row = (n, s, k) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(r => cell(r[k])).join('')}</tr>`;
  return `${fold('wolken', 'cloud', "Clouds", `${word}, low clouds up to ${r0(low)}%`, 'wolken', `<div class="sc"><table class="m sky2"><tr><th>Time</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
<tr><th scope="row"><b>Weather</b></th>${R.map(r => { const [k, n] = wx(r); return `<td class="wx"><svg viewBox="0 0 32 32" fill="none" role="img" aria-label="${n}">${WX[k]}</svg></td>`; }).join('')}</tr>
${row("High", "from 8 km", 'high')}${row("Mid", '3–8 km', 'mid')}${row("Low", "up to 3 km", 'low')}
<tr><th scope="row"><b>Total</b></th>${R.map(r => `<td class="tn"><b>${r0(r.cloud)}</b></td>`).join('')}</tr>
<tr><th scope="row"><b>Base</b>rough, ${HU}</th>${R.map(r => `<td class="${r.probs.cloud ? 't1' : 'tn'}">${r.base == null || (r.low || 0) < 20 ? '–' : hn(Math.round(r.base / 50) * 50)}</td>`).join('')}</tr></table></div><p class="s">Cloud cover in percent (ICON). The darker the field, the more clouds. Local time.</p>`)}`;
}
// Stationen, die mosmix.de kennt (Stand 12/2026). Andere öffnen dort nur „Keine Station festgelegt“
const MMZ = '06210 06235 06240 06242 06250 06260 06270 06275 06279 06280 06290 06310 06330 06344 06350 06370 06375 06380 06590 06601 06604 06605 06606 06609 06610 06612 06616 06619 06620 06621 06623 06624 06625 06626 06628 06629 06630 06631 06632 06633 06635 06636 06637 06638 06639 06641 06643 06645 06646 06647 06648 06650 06651 06655 06657 06659 06660 06664 06666 06669 06670 06672 06673 06674 06675 06676 06678 06679 06680 06681 06682 06683 06685 06687 06688 06689 06690 06693 06700 06702 06704 06705 06710 06711 06712 06717 06720 06722 06724 06727 06730 06734 06735 06744 06745 06748 06750 06751 06753 06756 06759 06760 06762 06770 06771 06775 06778 06780 06782 06783 06784 06786 06787 06788 06790 06791 06792 06793 06794 06795 06796 06798 06799 06990 10015 10018 10020 10022 10026 10028 10033 10034 10035 10037 10038 10042 10044 10046 10055 10063 10091 10093 10097 10113 10122 10125 10126 10129 10130 10131 10136 10139 10142 10143 10146 10147 10150 10152 10156 10161 10162 10168 10170 10172 10177 10180 10181 10184 10193 10200 10203 10210 10215 10218 10224 10234 10235 10238 10246 10249 10253 10261 10264 10267 10268 10270 10272 10273 10277 10280 10281 10282 10289 10291 10305 10306 10308 10309 10312 10314 10315 10317 10320 10321 10324 10325 10326 10334 10335 10338 10343 10348 10356 10359 10361 10365 10368 10376 10379 10381 10382 10384 10385 10389 10393 10396 10400 10401 10403 10404 10405 10406 10410 10416 10418 10424 10426 10427 10430 10432 10433 10435 10438 10439 10441 10442 10444 10449 10452 10453 10454 10457 10458 10460 10466 10469 10471 10474 10476 10480 10487 10488 10490 10492 10493 10495 10496 10499 10500 10501 10502 10505 10506 10510 10513 10514 10515 10516 10517 10519 10520 10521 10526 10532 10534 10535 10536 10537 10540 10542 10544 10546 10548 10552 10554 10555 10557 10558 10564 10565 10567 10569 10574 10575 10577 10578 10579 10582 10591 10609 10613 10615 10616 10617 10618 10619 10628 10633 10635 10637 10640 10641 10645 10646 10648 10655 10658 10671 10675 10677 10684 10685 10686 10688 10704 10706 10708 10714 10722 10724 10727 10729 10731 10733 10735 10736 10738 10739 10742 10743 10747 10755 10756 10761 10763 10765 10771 10776 10777 10782 10788 10791 10796 10803 10805 10815 10818 10827 10828 10836 10837 10838 10840 10850 10852 10853 10856 10857 10858 10860 10863 10865 10870 10872 10875 10893 10895 10908 10929 10935 10945 10946 10947 10948 10954 10962 10963 10980 10982 11001 11008 11010 11012 11015 11018 11019 11020 11021 11022 11028 11030 11032 11034 11035 11036 11040 11053 11055 11060 11070 11075 11078 11082 11101 11105 11109 11110 11112 11116 11120 11128 11130 11132 11134 11140 11141 11143 11144 11145 11146 11148 11149 11150 11154 11156 11157 11165 11170 11172 11174 11176 11182 11190 11192 11194 11201 11204 11210 11212 11213 11231 11240 11245 11270 11292 11295 11308 11312 11314 11322 11350 11354 11355 11357 11380', MMP = '0004 0006 0009 0012 0013 0016 0017 0018 0019 0020 0021 0022 0023 0025 0026 0027 0028 0029 0030 0031 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0050 0051 0053 0054 0055 0056 0057 0058 0059 0060 0061 0062 0063 0065 0066 0067 0068 0069 0091 0092 0101 0102 0103 0104 0105 0106 0107 0108 0109 0110 0111 0112 0113 0114 0119 0120 0121 0122 0123 0124 0125 0126 0127 0128 0129 0130 0131 0132 0133 0134 0135 0136 0137 0138 0139 0140 0141 0142 0143 0144 0145 0146 0147 0148 0149 0150 0151 0152 0157 0158 0159 0160 0161 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0186 0187 0188 0189 0190 0191 0192 0193 0194 0195 0196 0197 0198 0199 0200 0201 0202 0203 0204 0205 0206 0207 0208 0209 0210 0211 0212 0213 0214 0215 0216 0217 0218 0219 0220 0221 0222 0223 0224 0225 0226 0227 0228 0229 0230 0231 0232 0233 0234 0247 0248 0249 0250 0251 0252 0253 0254 0255 0256 0257 0258 0259 0260 0261 0262 0263 0264 0265 0266 0267 0268 0269 0273 0274 0275 0276 0277 0278 0279 0280 0281 0282 0283 0284 0285 0286 0288 0289 0290 0291 0292 0293 0295 0297 0298 0299 0300 0301 0302 0303 0304 0305 0306 0307 0308 0309 0310 0311 0312 0314 0326 0327 0328 0329 0330 0331 0332 0346 0347 0348 0349 0350 0351 0352 0353 0354 0355 0356 0357 0358 0359 0360 0361 0362 0363 0364 0365 0366 0385 0386 0387 0388 0389 0390 0391 0392 0393 0394 0395 0402 0403 0409 0410 0411 0412 0413 0414 0415 0416 0430 0431 0432 0433 0434 0435 0441 0442 0443 0444 0445 0446 0476 0477 0481 0482 0483 0484 0488 0489 0490 0491 0494 0495 0496 0497 0498 0499 0500 0501 0502 0503 0504 0505 0506 0507 0508 0509 0510 0511 0512 0513 0514 0515 0516 0532 0533 0534 0559 0560 0561 0576 0577 0578 0600 0601 0602 0603 0604 0605 0606 0607 0608 0609 0610 0616 0617 0618 0619 0620 0621 0622 0624 0625 0626 0627 0628 0629 0630 0631 0632 0633 0634 0635 0636 0637 0638 0639 0640';
const mmHas = id => /^\d{5}$/.test(id) ? MMZ.includes(id) : /^P\d{4}$/.test(id) ? MMP.split(' ').includes(id.slice(1)) : /^[KN]\d{4}$/.test(id) && !/^N96(08|09|10)$/.test(id);
function mosmix(d) { // Punktprognose neben ICON
  const R = d.rows, m = raw.mos; if (!R.length) return '';
  if (!m || !R.some(r => r.mos)) { // Karte bleibt sichtbar und sagt, warum Werte fehlen
    const w = raw.mosErr ? ["Not loaded right now", "The service didn't respond. The app will try again by itself."] : m ? ["No values for this day", "The nearest station has nothing for this day."] : ["No station nearby", "There is no suitable station at a similar elevation within 30 km."];
    return fold('mos', 'flag', "MOSMIX on site", w[0], 'mos', `<p class="s">${w[1]}</p>${raw.mosErr ? "<button class=\"btn g mb\" data-mr>Try again</button>" : ''}`);
  }
  const lv = (v, k) => v == null ? 'tn' : v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2';
  const V = R.filter(r => r.mos && r.mos.gu != null), df = V.length ? V.reduce((a, r) => a + r.mos.gu - r.gui, 0) / V.length : 0;
  const say = !V.length ? "No gust data" : Math.abs(df) < 3 ? "Gusts about the same as ICON" : `Gusts ${wv(Math.abs(df))} km/h ${df > 0 ? "stronger" : "weaker"} than ICON`;
  const row = (n, s, f) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(f).join('')}</tr>`, two = (n, k, l) => row(n, 'MOSMIX', r => `<td class="${lv(r.mos && r.mos[k], l)}">${wv(r.mos && r.mos[k])}</td>`) + `<tr class="vs"><th scope="row">ICON</th>${R.map(r => `<td>${wv(r[k + 'i'])}</td>`).join('')}</tr>`;
  return `${fold('mos', 'flag', "MOSMIX on site", say, 'mos', `<p class="s ld">Nearest weather station, ${m.km < 1 ? "less than 1" : r0(m.km)} km away</p><div class="sc"><table class="m sky2"><tr><th>Time</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
${two("Ground", 'g', 'ground')}${V.length ? two("Gusts", 'gu', 'gust') : ''}${row("Rain", "percent", r => `<td class="tn">${r0(r.mos && r.mos.pp)}</td>`)}${row("Visibility", 'km', r => { const v = r.mos && r.mos.vis; return `<td class="${v == null ? 'tn' : v < 1500 ? 't2' : v < 3000 ? 't1' : 'tn'}">${v == null ? '–' : v >= 10000 ? '>10' : de(v / 1000)}</td>`; })}
</table></div>${mmHas(m.id) ? `<button class="btn g mb" data-m="${esc(m.id)}">Chart on mosmix.de</button>` : ''}`)}`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const u = 'https://mosmix.de/online.html#/' + encodeURIComponent(b.dataset.m) + '/start'; native ? native.open(u) : window.open(u, '_blank', 'noopener'); });
const THN = ["Calm", "Light", "Moderate", "Strong"];
function calm(d) { // ein Satz: wann ist die Luft ruhig?
  const R = d.rows.filter(r => r.th != null); if (!R.length) return '';
  const hi = R.filter(r => thL(r.th) >= 1); if (!hi.length) return R.some(r => r.gu > LIM.gust[0] || r.gu - r.g > LIM.spread[0]) ? "Hardly any thermals, but bumpy due to gusts" : "Hardly any thermals, the air stays calm";
  const m = Math.max(...hi.map(r => thL(r.th)));
  return `${['', "Light", "Moderate", "Strong"][m]} thermals, bumpy around ${spans(hi.map(r => r.T))}`;
}
function thermik(d) {
  const R = d.rows; if (!R.some(r => r.th != null)) return '';
  const max = Math.max(3, ...R.map(r => r.th || 0));
  return `${fold('therm', 'therm', "Thermals", calm(d), 'therm', `<div class="sc"><div class="th">${R.map(r => { const l = r.th == null ? 'x' : thL(r.th); return `<div><b>${r.th == null ? '–' : de(r.th)}</b><span><i class="h${l}" style="height:${((r.th || 0) / max * 100).toFixed(0)}%"></i></span><em>${hr(r.T)}</em><small>${r.th == null || l === 0 ? '–' : hn(Math.round(r.top / 100) * 100)}</small></div>`; }).join('')}</div></div>
<div class="lg">${THN.map((n, i) => `<span><i class="h${i}"></i>${n}${i ? ` from ${de(TH[i - 1])}` : ''}</span>`).join('')}</div><p class="s">Top: typical climb in m/s (GFS). Bottom: time and roughly how high the thermals reach, in ${HU} above ground.</p>`)}`;
}
function compare(d) {
  const ms = Object.keys(MODELS).map(m => ({ ...(d.models.find(x => x.m === m) || { m, v: '?' }), n: MODELS[m].name, by: MODELS[m].by }));
  const sw = (m, n) => `<label class="us"><span>${USE.includes(m) ? "counts" : "off"}</span><input type="checkbox" role="switch" data-u="${m}" aria-label="Count ${n}"${USE.includes(m) ? ' checked' : ''}></label>`;
  const top = Math.max(LIM.alt[1] * 1.4, ...ms.filter(x => x.alt).map(x => x.alt[1])), pc = v => Math.min(100, v / top * 100);
  return `${fold('cmp', 'layers', "Model comparison", votes(d) || "What each model says about the wind", 'cmp', `<p class="s ld">Wind only, ${d.k === 0 && d.v !== 'VORBEI' ? "rest of the day" : "whole day"}. Bars: wind at ${refT()} above ground</p>
${ms.map(x => `<div class="mo${USE.includes(x.m) ? '' : ' off'}"><div class="mt"><b>${x.n}</b><small>${x.by}</small>${x.v && x.v !== '?' ? `<em class="${x.v}">${VT[x.v]}</em>` : ''}${sw(x.m, x.n)}</div>${x.alt ? `<div class="tk">${LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v).toFixed(1)}%"></u>`).join('')}<i class="f${altL(x.alt[1])}" style="left:${Math.min(97, pc(x.alt[0])).toFixed(1)}%;width:${Math.max(3, pc(x.alt[1]) - pc(x.alt[0])).toFixed(1)}%"></i></div>
<div class="mv">${x.g ? `<span>Ground <b>${wrange(x.g)}</b></span><span>Gusts <b>${wrange(x.gu)}</b></span>` : ''}<span>Aloft <b>${wrange(x.alt)}</b></span></div>` : "<div class=\"mv\">no data for this day</div>"}</div>`).join('')}
${raw.mos ? `<div class="mo${USE.includes('mos') ? '' : ' off'}"><div class="mt"><b>MOSMIX</b><small>DWD station</small>${sw('mos', 'MOSMIX')}</div><div class="mv">Only counts for ground and gusts, often stricter</div></div>` : ''}
<p class="s" id="um" role="status">All in km/h. Use the switches to choose what counts for Yes or No. The marks in the bar are your limits (${wl(LIM.alt[0])} and ${wl(LIM.alt[1])}).</p>`)}`;
}
function sunArc(d) {
  const n = nowL(), f = (n - d.rise) / (d.sset - d.rise), on = d.k === 0 && f >= 0 && f <= 1, a = Math.PI * (1 - f), x = 160 + 130 * Math.cos(a), y = 104 - 88 * Math.sin(a);
  return `<div class="sun"><svg viewBox="0 0 320 112" role="img" aria-label="Sun from ${hm(d.rise)} to ${hm(d.sset)}"><path d="M30 104A130 88 0 0 1 290 104z" fill="#fff" opacity=".35"/><path d="M30 104A130 88 0 0 1 290 104" fill="none" stroke="#b56a00" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/><path d="M8 104H312" stroke="#8a5200" stroke-width="2" stroke-linecap="round"/>${on ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#f08a00" stroke="#fff" stroke-width="3"/>` : ''}<text x="160" y="80" text-anchor="middle" font-size="26" font-weight="700" fill="#2f1c00">${Math.floor((d.sset - d.rise) / H)} h ${Math.round((d.sset - d.rise) % H / MIN)} min</text><text x="160" y="97" text-anchor="middle" font-size="13" fill="#5a3600">Daylight</text></svg>
<div class="st"><div>Sunrise<b>${hm(d.rise)}</b></div><div>Sunset<b>${hm(d.sset)}</b></div><div>+30 min<b>${hm(d.end)}</b></div><div>Dusk<b>${hm(d.civil)}</b></div></div></div>`;
}
function more(d) {
  const v = d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : d.rows, R = v.length ? v : d.rows, g = k => { const a = R.map(r => r[k]).filter(x => x != null); return a.length ? [Math.min(...a), Math.max(...a)] : null; };
  const t = g('t2'), b = g('base'), rows = [];
  const add = (i, n, s, x) => rows.push(`<div>${ico(i)}<span>${n}</span><b>${x}</b>${s ? `<small>${s}</small>` : ''}</div>`);
  if (t) { add('temp', "Temperature", '', range(t) + ' °C'); if (t[0] <= 10) { const c = 13.12 + .6215 * t[0] + (.3965 * t[0] - 11.37) * VA ** .16; add('wind', "Feels like in flight", `with ${wv(VA)} km/h airflow near the ground`, r0(c) + ' °C'); } }
  const s = R.map(r => r.t2 != null && r.td != null ? r.t2 - r.td : null).filter(x => x != null); if (s.length) add('drop', "Dew point spread", "below 2 °C the risk of fog rises", de(Math.min(...s)) + ' °C');
  if (g('cloud')) add('cloud', "Clouds", "low clouds: " + range(g('low')) + ' %', range(g('cloud')) + ' %');
  if (b) add('base', "Cloud base", "rough estimate, inaccurate with low stratus", `~${hgt(Math.round(b[0] / 50) * 50)}`);
  if (g('qnh')) add('gauge', 'QNH', 'hPa', range(g('qnh'))); if (g('frz')) add('snow', "Freezing level", "above sea level", hgt(Math.round(g('frz')[0] / 50) * 50));
  if (g('cape')) add('storm', 'CAPE', "Thunderstorm energy, caution from 200", r0(g('cape')[1]) + ' J/kg');
  return `${fold('sun', 'sun', "Sun", d.sset - d.rise > 23.9 * H ? "Midnight sun, it does not set" : `Sunrise ${hm(d.rise)}, sunset ${hm(d.sset)}`, 'sun', `<p class="s ld">Flying windows end 30 min after sunset at the latest</p>${sunArc(d)}`)}${fold('luft', 'temp', "Air and clouds", [t && range(t) + ' °C', g('qnh') && 'QNH ' + range(g('qnh'))].filter(Boolean).join(', ') || "Temperature, clouds, pressure", 'luft', `<p class="s ld">${d.wins.length ? "For the flying window" : "For the hours shown"}</p><div class="gr">${rows.join('')}</div>`)}`;
}
const LINKS = () => [["Wind map", 'Windy, ICON-D2', `https://www.windy.com/${LAT}/${LON}?iconD2,${LAT},${LON},10`], ["Rain radar", 'Windy', `https://www.windy.com/-Weather-radar-radar?radar,${LAT},${LON},9`]];
const LI = ['map', 'radar'];
// Einmal bestätigen, danach steht der Hinweis dauerhaft bei „Vor dem Start prüfen“
const duty = () => store.get('ok') ? '' : `<section class="ask duty" id="duty"><h2>Please read first</h2><p>This app is only an aid. <b>You must check the weather yourself before every flight</b>, even with “Yes”.</p><p>Forecasts and calculations can be wrong, outdated or incomplete. All information is without guarantee. Whether you take off is your own decision.</p><button class="btn" data-ok>Got it</button></section>`;
document.addEventListener('click', e => { if (e.target.closest('[data-ok]')) { store.set('ok', 1); $('#duty').remove(); scrollTo(0, 0); } });
const links = () => `<section class="links">${head('check', "Check before take-off", '', 'links')}<p class="dy"><b>Always check the weather yourself.</b> All information in this app is without guarantee.</p><div>${LINKS().map((l, i) => `<button data-l="${i}">${ico(LI[i])}<b>${l[0]}</b><small>${l[1]}</small></button>`).join('')}</div></section>`;

function render(err) {
  $('#fq').innerHTML = ul(refSel()); $('#eh').innerHTML = seg();
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = "No place yet"; $('#app').innerHTML = "<section class=\"ask\"><h2>Where do you fly?</h2><p>Choose your take-off site. The app calculates the flying weather for it.</p><button class=\"btn\" data-w>Choose place</button></section>"; return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (lost) msg += "<div class=\"warn\">Your browser does not save the place, it will be gone next time. On the iPhone: Settings, Safari, switch off “Block All Cookies”.</div>";
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? "No data" : "Loading …"; return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? "Your site is so high that there is no wind data up to your flying height. Choose a lower place or reset everything at your wing in the settings." : days && days.slice(1, 4).every(dark) ? "At the moment daylight at your place is too short for a flying window." : "The saved data is too old or incomplete. Please reload."}</div>`; $('#app').innerHTML = ''; $('#st').textContent = "No current data"; return; }
  if (old) msg += `<div class="warn old">Caution: data is ${Math.round(age)} hours old. Do not decide based on it, reload first.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">Not loaded: ${esc(miss.join(', '))}. The result is based on the other sources.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `As of ${hm(L)}` : `As of ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = ul(duty() + alerts() + hero(d, days, old) + measured(d) + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Today"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: "Yes", VIELLEICHT: "Maybe", NEIN: "No", VORBEI: "Over", '?': '?' }[x.v]}</span></button>`).join('')}</div>` + `<div class="mfr"><button id="mf"${d.wins.length && !old ? '' : ' disabled'}>${ico('team')}<span>Who's flying?</span></button>${ib('wer', "Who's flying?")}</div>` + ask() + myPlaces()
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
const ask = () => app && !cfg ? `<section class="ask"><h2>Shall I let you know when it's flyable?</h2><p>At 18:00 in the evening, if you can fly the next day. Otherwise your phone stays quiet.</p><button class="btn" data-n="yes">Yes, please</button><button class="btn g" data-n="no">No</button></section>` : '';
function setNote(c) { cfg = { ...conf(), ...c }; store.set('note', cfg); showNote(); if (last) tell(last); }
function showNote(msg) {
  if (!app) return; $('#note').hidden = false; const c = conf(), ok = native.canNotify();
  $('#no').checked = c.on; $('#nm').checked = c.maybe; $('#nh').value = c.hour; $('#nd').hidden = !c.on;
  $('#nw').hidden = !c.on || ok; $('#ns').textContent = msg || '';
}
window.onNotify = ok => showNote(ok ? '' : "Notifications are blocked in your phone settings.");
document.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; setNote({ on: b.dataset.n === 'yes' }); if (cfg.on) native.askNotify(); render(''); });
$('#no').onchange = e => { setNote({ on: e.target.checked }); if (cfg.on) native.askNotify(); render(''); };
$('#nm').onchange = e => setNote({ maybe: e.target.checked }); $('#nh').onchange = e => setNote({ hour: +e.target.value });
$('#nt').onclick = () => showNote(native.notify("Test: this is how Flugwetter notifies you", "If you can read this, notifications reach your phone.") ? "Test notification sent." : "Notifications are blocked in your phone settings.");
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
  $('#wh').textContent = many ? "Tap the wing you are flying. It applies at all places." : "Tap the wing to change its speed and wind limits.";
  $('#ws').innerHTML = W.map(x => { const on = x.id === act, open = x === w, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${WINGI}<span><b>${esc(x.name)}</b><small>${wv(x.va)}${x.vs ? '–' + wv(x.vs) : ''} ${WUS[WU][0].replace('/', '&#47;')}</small>${many && on ? "<em>Selected</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-wa="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-wk="${x.id}" aria-expanded="${open}" aria-label="Edit ${esc(x.name)}"><span>Edit</span>${cv}</button></div>` : `<button class="wa" data-wk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  $('#wc').hidden = W.length >= 6;
  if (!w) return; $('.wk.on').append(f); $('#wn').value = w.name; $('#wd').hidden = !w.id; $('#wd').textContent = "Delete wing"; const LIM = w.lim;
  put($('#va'), w.va); put($('#vs'), w.vs);
  $('#lim').innerHTML = "<span></span><small>green up to</small><small>yellow up to</small>" + [['ground', "Ground wind"], ['gust', "Gusts"], ['spread', "Gust spread"], ['alt', "Wind aloft"]].map(([k, n]) => `<span>${n}</span>` + [0, 1].map(i => `<input inputmode="decimal" aria-label="${n} ${i ? "yellow" : "green"} up to" data-k="${k}" data-i="${i}" ${field(LIM[k][i])}>`).join('')).join('');
}
$('#sv').onclick = () => {
  const say = t => { $('#le').textContent = ul(t); }, va = num($('#va')); if (!(va >= 19.9 && va <= 80.1)) return say(`Please enter an airspeed between ${wl(20)} and ${wl(80)} km/h.`);
  const vs = $('#vs').value.trim() ? num($('#vs')) : 0; if (vs !== 0 && !(vs >= va && vs <= 90.1)) return say(`Speed with trims out must be at least as high as with trims in, at most ${wl(90)} km/h.`);
  const n = { ground: [], gust: [], spread: [], alt: [] }; document.querySelectorAll('#lim input').forEach(i => { n[i.dataset.k][+i.dataset.i] = num(i); });
  if (Object.values(n).some(([a, b]) => !(a > 0 && b >= a && b <= 100.1))) return say("Please enter numbers, “yellow” at least as high as “green”.");
  const w = ewing(); saveWing({ id: w.id, name: $('#wn').value.trim().slice(0, 30) || w.name, lim: n, va, vs }); setWing(); limForm(); showPlace(); say("Saved."); render('');
};
$('#df').onclick = () => { const w = ewing(); if (w.id) saveWing({ ...w, lim: DEFAULT_LIM, va: 38, vs: 48 }); else for (const k of ['lim', 'va', 'vs']) store.set(k, null); setWing(); setRef(REF0); store.set('ref', null); setUse(); store.set('use', null); limForm(); $('#le').textContent = "Default values restored."; render(''); };
const seg = () => `<div class="seg" role="group" aria-label="Units"><button data-un="m" aria-pressed="${WU === 'kmh'}">km&#47;h, m</button><button data-un="air" aria-pressed="${WU === 'kn'}">kn, ft</button></div>`;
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
  $('#moth').textContent = !A.length ? "The app uses this to work out your range." : many ? "Tap the engine you are flying with." : "Tap the engine to change fuel and consumption.";
  $('#ml').innerHTML = A.map(x => { const on = x.id === act.id, open = x === m, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${MOTI}<span><b>${esc(x.name)}</b><small>${lit(x.tank)} litres, lasts about ${dur(fuelH(x))}</small>${many && on ? "<em>Selected</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-ma="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-mk="${x.id}" aria-expanded="${open}" aria-label="Edit ${esc(x.name)}"><span>Edit</span>${cv}</button></div>` : `<button class="wa" data-mk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  if (m) $('#ml .on').append(f); $('#mc').hidden = neu || A.length >= 6; $('#mm').textContent = f.hidden ? msg : ''; $('#motl').textContent = f.hidden ? '' : msg;
  const v = m || {}; let nr = A.length + 1; while (A.some(x => x.name === `Engine ${nr}`)) nr++;
  $('#motn').value = v.name || (A.length ? `Engine ${nr}` : "My engine"); $('#motv').value = v.tank ? lit(v.tank) : ''; $('#motu').value = v.use ? lit(v.use) : ''; $('#moto').value = v.useO ? lit(v.useO) : ''; $('#motr').value = v.res ?? 30;
  $('#motx').hidden = !A.length; $('#motx').textContent = neu ? "Cancel" : "Delete";
}
$('#mots').onclick = () => {
  const n = i => parseFloat($(i).value.replace(',', '.')), tank = n('#motv'), use = n('#motu'), o = $('#moto').value.trim() ? n('#moto') : 0, say = t => { $('#motl').textContent = t; };
  if (!(tank >= 1 && tank <= 40)) return say("Please enter 1 to 40 litres of fuel.");
  if (!(use >= 1 && use <= 20)) return say("Please enter a consumption of 1 to 20 litres per hour.");
  if (o !== 0 && !(o >= use && o <= 30)) return say("With trims out the consumption is at least as high as with trims in.");
  const A = motorsAll(), id = em || Math.max(0, ...A.map(x => x.id)) + 1, first = !A.length; store.set('motors', A.filter(x => x.id !== id).concat({ id, name: $('#motn').value.trim().slice(0, 30) || (first ? "My engine" : `Engine ${id}`), tank, use, useO: o, res: +$('#motr').value }).sort((a, b) => a.id - b.id));
  if (first) store.set('mot', id); em = id; motForm("Saved."); render('');
};
$('#motx').onclick = e => { // neuer Motor: abbrechen; sonst zweimal tippen. War er ausgewählt, gilt wieder der erste
  if (!em) { em = null; motForm(); return; } if (e.target.textContent === "Delete") { e.target.textContent = "Really delete?"; return; }
  store.set('motors', motorsAll().filter(x => x.id !== em)); em = undefined; motForm(); (motorsAll().length ? $('#mm') : $('#motl')).textContent = "Engine deleted."; render('');
};
$('#mc').onclick = () => { em = 0; motForm("Enter the values of your other engine."); $('#motn').focus(); $('#motn').select(); };
$('#ml').onclick = e => {
  const a = e.target.closest('[data-ma]'), b = e.target.closest('[data-mk]'), q = a || b; if (!q) return; const k = a ? 'ma' : 'mk', id = +q.dataset[k], y = q.getBoundingClientRect().top;
  if (a) { store.set('mot', id); if (em === 0) em = null; } else em = em === id ? null : id; motForm(); if (a) render('');
  const n = $(`[data-${k}="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
};
motForm();
$('#ws').onclick = e => { const a = e.target.closest('[data-wa]'); if (a) { store.set('wing', +a.dataset.wa); $('#le').textContent = $('#wm').textContent = ''; setWing(); limForm(); showPlace(); render(''); $(`[data-wa="${a.dataset.wa}"]`).focus({ preventScroll: true }); return; } const b = e.target.closest('[data-wk]'); if (!b) return; const id = +b.dataset.wk, y = b.getBoundingClientRect().top; ew = ew === id ? null : id; $('#le').textContent = $('#wm').textContent = ''; limForm(); const n = $(`[data-wk="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y); };
$('#wc').onclick = () => { // weiterer Schirm: startet mit den Werten des jetzigen
  const W = wingsAll(); let nr = W.length + 1; while (W.some(w => w.name === `Wing ${nr}`)) nr++; // kein Name doppelt
  const id = Math.max(...W.map(w => w.id)) + 1; saveWing({ ...wingNow(), id, name: `Wing ${nr}` }); ew = id; limForm(); showPlace(); render(''); $('#wm').textContent = '';
  $('#le').textContent = "New wing added. Give it a name and adjust the values."; $('#wn').focus(); $('#wn').select();
};
$('#wd').onclick = e => { // zweimal tippen; war er ausgewählt, gilt wieder der erste
  if (!ew) return; if (e.target.textContent === "Delete wing") { e.target.textContent = "Really delete?"; return; }
  const id = ew; store.set('wings', (store.get('wings') || []).filter(w => w.id !== id));
  if (store.get('wing') === id) store.set('wing', 0); ew = undefined; setWing(); limForm(); showPlace(); render(''); $('#wm').textContent = "Wing deleted.";
};
window.onAppResume = () => { showNote(); if (takeShared() || fresh) return; if (!raw || Date.now() - raw.at > 20 * MIN) { sel = null; load(); } render(''); };

// ---- Ort wählen
const f5 = v => String(Math.round(v * 1e5) / 1e5), fmt = p => `${de(p.lat, 4)} / ${de(p.lon, 4)}`;
let map = null, pin = null, draft = null;
function showPlace() { $('#pn').textContent = fresh ? "No place" : place.name; $('#pc').textContent = fresh ? "For all of Europe, most accurate in Germany and its neighbours" : fmt(place) + (wingsAll().length > 1 ? ', ' + wingNow().name : ''); $('#pb em').textContent = fresh ? "Choose place" : "Change place"; }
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
    const d = ovDays(p), cur = samePlace(p, place), em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Yes", VIELLEICHT: "Maybe", NEIN: "No", VORBEI: "Over" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const w = (d || []).slice(0, 2).filter(x => x.wins.length).map(x => `${x.k ? "Tomorrow" : "Today"} ${when(x)}`);
    return `<button data-op="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${w.map(x => `<small>${x}</small>`).join('')}</b>${em(0)}${em(1)}</button>`; }).join('');
}
function ovDraw() { const o = $('#op'); if (o) o.innerHTML = ovRows(); }
function myPlaces() { // Übersicht auf der Hauptseite, ab zwei Plätzen
  const n = (store.get('places') || []).length; if (n < 2) return '';
  return fold('orte', 'map', "My sites", `${n} places, today and tomorrow compared`, 'orte', `<div class="ol"><div class="plh"><span></span><span>Today</span><span>Tomorrow</span></div><div id="op">${ovRows()}</div></div>`);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (!b) return; const p = (store.get('places') || [])[b.dataset.op]; if (p && !samePlace(p, place)) { usePlace(p); scrollTo(0, 0); } });
let edit = false, gone = null; // Orte löschen: Modus und zuletzt gelöschter Ort {p, i}
function places(ps = store.get('places') || []) {
  const show = ps.length > 1 || (ps.length === 1 && (fresh || !samePlace(ps[0], place))) || !!gone; $('#pl').hidden = !show; if (!show) return;
  const miss = new Set();
  $('#pl').innerHTML = `<div class="plh"><h3>My sites</h3>${edit ? '' : "<span>Today</span><span>Tomorrow</span>"}</div>` + ps.map((p, i) => {
    const d = ovDays(p), cur = !fresh && samePlace(p, place), src = cur ? raw : OV.get(pk(p)); if (d && src) src.failed.filter(m => USE.includes(m)).forEach(m => miss.add(MODELS[m].name));
    const em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Yes", VIELLEICHT: "Maybe", NEIN: "No", VORBEI: "Over" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const wd = d ? ["today", "tomorrow"].filter((_, k) => d[k] && d[k].v !== 'VORBEI' && misfit(d[k], p.dirs)) : [], sm = [cur && "currently selected", wd.length && `check wind direction ${wd.join(" and ")}`].filter(Boolean).join(', ');
    if (edit) return `<div class="pe"><b>${esc(p.name)}${cur ? "<small>currently selected</small>" : ''}</b>${cur ? '' : `<button data-x="${i}" aria-label="Delete ${esc(p.name)}">Delete</button>`}</div>`;
    return `<button data-p="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${sm ? `<small>${sm}</small>` : ''}</b>${em(0)}${em(1)}</button>`; }).join('')
    + (edit ? '' : !ovJob && ps.some(p => !(!fresh && samePlace(p, place)) && !ovDays(p)) ? "<p class=\"s\">A dash means: no data right now.</p>" : miss.size ? `<p class="s">Not loaded: ${esc([...miss].join(', '))}.</p>` : '');
  if (gone) $('#pl').innerHTML += `<div class="pe" role="status"><span>“${esc(gone.p.name)}” deleted</span><button id="un">Undo</button></div>`;
  $('#pl').innerHTML += `<button id="ed">${edit ? "Done" : "Delete places"}</button>`;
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
      try { const j = JSON.parse(await net(withPlace(all, null, () => modelUrl(m, 2)))), a = Array.isArray(j) ? j : [j]; if (a.length !== todo.length || a.some(x => !x.hourly || !x.hourly.time)) throw Error("no data"); a.forEach((x, i) => { got[i].models[m] = { elevation: x.elevation, hourly: x.hourly }; got[i].tz = got[i].tz || x.timezone; }); }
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
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], web: webLink(p.web ?? (known && known.web)) || '', name: (p.name || '').trim().slice(0, 40) || "My marker" };
  const all = [place, ...(store.get('places') || []).filter(x => !samePlace(x, place))].slice(0, 6);
  store.set('place', place); store.set('places', all); lost = !store.get('place'); setWing(); limForm(); showPlace();
  if (!first && raw && samePlace(raw.loc || HOME, place)) { render(''); return; }
  if (raw && raw.loc) OV.set(pk(raw.loc), { ...raw, mosDone: !raw.mosErr }); // für die Übersicht aufheben
  setPlace(place.lat, place.lon); raw = null; sel = null; hour = null; $('#app').innerHTML = ''; busy = false; last = null; tell(null); render(''); load();
}
async function nameOf(p) { // Ortsname zur Markierung
  try { const j = JSON.parse(await net(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=${LANG}&lat=${f5(p.lat)}&lon=${f5(p.lon)}`)), a = j.address || {}; return a.village || a.hamlet || a.town || a.suburb || a.city || a.municipality || j.name || ''; } catch { return ''; }
}
const webMsg = bad => { $('#wl').textContent = bad ? "That is not a valid link. Copy the station's address from the browser." : "Know a private station nearby? You then open the link under “Measured just now”."; $('#wl').className = bad ? 't2' : ''; };
$('#wu').oninput = () => webMsg();
let ddirs = []; // Windrichtungen in der Ortsauswahl
function showDirs() { $('#dw').innerHTML = DIRS.map(x => `<button type="button" data-w8="${x}" aria-pressed="${ddirs.includes(x)}">${DIRT[DIRS.indexOf(x)]}</button>`).join(''); $('#dh').textContent = ddirs.length ? "The app warns you about any other wind." : "Nothing selected means: any direction is fine."; }
$('#dw').onclick = e => { const b = e.target.closest('[data-w8]'); if (!b) return; const x = b.dataset.w8; ddirs = ddirs.includes(x) ? ddirs.filter(y => y !== x) : DIRS.filter(y => y === x || ddirs.includes(y)); showDirs(); $(`[data-w8="${x}"]`).focus({ preventScroll: true }); };
function setDraft(p, name, move) {
  const k = (store.get('places') || []).find(x => samePlace(x, p)), near = draft && Math.hypot(draft.lat - p.lat, (draft.lon - p.lon) * .65) < .02; // Markierung nur zurechtgeschoben: Richtungen behalten
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); $('#wu').value = p.web ?? (k ? k.web || '' : near ? $('#wu').value : ''); webMsg(); showDirs(); $('#pu').textContent = !fresh && samePlace(p, place) ? "Save" : "Use this place";
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').setAttribute('aria-disabled', 'false');
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = "Looking up name …"; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = "My marker"; if (!$('#dn').value) $('#dn').value = n; }); }
}
function openPick(msg) {
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: "Zoom in", zoomOutTitle: "Zoom out" }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© OpenStreetMap contributors" }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: "Marker", icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else map.setView([place.lat, place.lon], 12); }
  draft = null; ddirs = []; $('#wu').value = ''; webMsg(); showDirs();
  if (fresh) { $('#pu').textContent = "Use this place"; $('#dn').value = ''; $('#dn').placeholder = "Name of the place"; $('#dc').textContent = "none yet"; $('#pu').setAttribute('aria-disabled', 'true'); $('#pm').textContent = msg || ''; $('#ps').hidden = false; } else { $('#ps').hidden = true; setDraft(place, place.name); }
  edit = false; gone = null; overview(); places(); $('#pick').scrollTop = 0;
}
let seek = null; // laufende Standortsuche: die Markierung zu Beginn
function seeking(on) { $('#lo').disabled = on; $('#lo span').textContent = on ? "Finding location …" : "Use current location"; }
window.onLocate = (lat, lon, acc, err) => {
  const s = seek; seek = null; seeking(false); if (!s || !$('#pick').open || draft !== s.draft) return; // inzwischen anders entschieden
  if (err) { $('#pm').textContent = { nein: "The app may not see your location. You can allow it in your phone settings: Apps, Flugwetter, Permissions, Location.", aus: "Location is switched off on your phone. Switch it on and tap again." }[err] || "No location found. Try again outdoors or tap the map."; return; }
  setDraft({ lat, lon }, '', true); $('#sr').innerHTML = ''; if (acc > 500) $('#pm').textContent = `Only found approximately (to about ${acc < 1000 ? acc + ' m' : de(acc / 1000) + ' km'}). Adjust the marker if needed.`;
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
    const kurz = q.replace(PLATZ, ' ').trim(); if (!a.length && kurz) { a = await om(kurz); if (a.length && kurz !== q) $('#pm').textContent = "Airfield not found. Choose the town and move the marker to your field."; }
    if (!a.length && off) throw Error('OpenStreetMap');
    $('#sr').innerHTML = a.map((x, i) => `<button data-s="${i}"><b>${esc(x.name)}</b><small>${esc([x.admin3 || x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('');
    $('#sr').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; const x = a[b.dataset.s]; $('#sr').innerHTML = ''; $('#sq').blur(); setDraft({ lat: x.latitude, lon: x.longitude }, x.name, true); };
    if (!a.length) $('#pm').textContent = "No place found. Tap the map instead.";
  } catch (e) { $('#pm').textContent = "The search did not work (" + e.message + ').'; }
}
async function fromLink(text) { // geteilter Text aus Google Maps
  const url = (/https?:\/\/\S+/.exec(text) || [])[0], first = text.split('\n')[0].replace(/https?:\/\/\S+/, '').trim();
  let c = parseCoords(url || text) || parseCoords(first);
  if (!c && url && native) { const id = ++seq; try { c = parseCoords(await new Promise((a, b) => { pend[id] = [a, b]; native.resolve(id, url); })); } catch { } }
  if (c) { const n = /^(abgelegte|gesetzte|dropped|markierung)/i.test(first) || parseCoords(first) ? '' : first; if ($('#pick').open) { setDraft(c, n, true); return; } usePlace({ ...c, name: n || await nameOf(c) }); return; }
  if (!$('#pick').open) openPick(); $('#pm').textContent = "The shared link contained no coordinates. Search for the place above or tap the map."; if (first) $('#sq').value = first;
}
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
// Nicht mit disabled gesperrt und zusätzlich per touchend: ältere iPhones verschlucken sonst den Klick, etwa wenn gerade die Tastatur zugeht
function take() {
  if (!$('#pick').open) return; if (!draft) { $('#pm').textContent = "First search for a place or tap the map."; $('#pick').scrollTop = 0; return; }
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
