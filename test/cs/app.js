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
const WD = ["Ne", "Po", "Út", "St", "Čt", "Pá", "So"], WDL = ["Neděle", "Pondělí", "Úterý", "Středa", "Čtvrtek", "Pátek", "Sobota"];
const nowL = () => toLocal(window.__now || Date.now());
const r0 = v => v == null ? '–' : Math.round(v), DC = LANG === 'en' ? '.' : ',', de = (v, n = 1) => v.toFixed(n).replace('.', DC);
const arrow = d => d == null ? '' : `<svg class="ar" viewBox="0 0 16 16" role="img" aria-label="z ${dirN(d)}" style="transform:rotate(${Math.round(d + 180)}deg)"><path d="M8 1l4 6H9.2v8H6.8V7H4z" fill="currentColor"/></svg>`;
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
  return `<b>Nová data se nepodařilo načíst.</b> ${off ? "Právě nemáš připojení k internetu." : lim ? "Služba Open-Meteo dnes z tvého připojení nepřijímá další dotazy, denní limit je vyčerpán. Přepni mezi Wi-Fi a mobilními daty nebo to zkus zítra." : "Služba Open-Meteo je právě nedostupná. S tvým místem to nesouvisí. Aplikace to sama zkouší dál. Pokud to trvá déle, přepni mezi Wi-Fi a mobilními daty a na chvíli vypni VPN nebo blokování reklam."}<button class="btn" data-r>Zkusit znovu</button><small>Technicky: ${esc(String(m).slice(0, 120))}</small>`;
}
// Schirme: Nr. 0 liegt wie früher in lim/va/vs, weitere in wings. wing: Nr. des Schirms, mit dem gerade geflogen wird; er gilt an allen Plätzen
const wingsAll = () => { const va = store.get('va') || 38; return [{ id: 0, name: store.get('wname') || "Moje křídlo", lim: store.get('lim') || DEFAULT_LIM, va, vs: store.get('vs') ?? Math.min(va + 10, 90) }, ...(store.get('wings') || [])]; };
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
  catch { if (raw !== r) return; if (n < 2) mosLater(n + 1); const b = $('[data-mr]'); if (b) { b.disabled = false; b.textContent = "Zkusit znovu"; } }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-mr]'); if (!b) return; b.disabled = true; b.textContent = "Načítá se …"; mosMore(0); });
async function load() {
  if (fresh) { if (native && native.done) native.done(false); else if (!$('#pick').open) openPick(); return; }
  if (busy) return; busy = true; $('#rl').classList.add('busy');
  const t0 = window.__now || Date.now(), g = ++gen, loc = place, ids = Object.keys(MODELS), models = {}, failed = []; let tz = null;
  let mos = null, mosErr = false;
  const jobs = ids.map(async m => {
    try { const j = JSON.parse(await pull(modelUrl(m))); if (!j.hourly || !j.hourly.time) throw Error(j.reason || "žádná data"); models[m] = { elevation: j.elevation, hourly: j.hourly }; tz = tz || j.timezone; }
    catch (e) { failed.push([m, e.message]); }
  });
  const point = (async () => { // MOSMIX ist Zugabe: höchstens 20 s darauf warten
    mos = await mosGet(async () => { await jobs[ids.indexOf('icon_seamless')]; return models.icon_seamless && models.icon_seamless.elevation; }, t0, pull);
  })().catch(() => { mosErr = true; });
  // Messung und Warnungen nur bei offener App; undefined: nicht abgefragt
  let cur, curErr = false, warn, warnErr = false; const wait = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(Error("příliš pomalu")), ms))]), none = e => /404/.test(e.message);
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
  } else if (native && native.done) native.done(false); else render(trouble((failed.find(f => f[0] === 'icon_seamless') || [])[1] || "Chyba"));
}

const NAMES = { alt: "Ve výšce", gust: "Nárazy", spread: "Nárazovitost (nárazy minus vítr)", ground: "Vítr u země", rain: "Déšť", storm: "Bouřky/silná termika", therm: "Silná termika", vis: "Mlha/špatná dohlednost", cloud: "Oblačnost možná velmi nízko", norain: "Déšť neznámý, chybí data", nostorm: "Bouřky neznámé, chybí data", gdis: "Modely se neshodnou na nárazech" };
function reasons(d) {
  const out = [];
  for (const k in NAMES) {
    const hit = d.rows.filter(r => r.probs[k]); if (!hit.length) continue;
    const L = Math.max(...hit.map(r => r.probs[k][0])), vs = hit.map(r => r.probs[k][1]).filter(v => v != null), mx = Math.max(...vs), mn = Math.min(...vs);
    const val = /^(storm|norain|nostorm)$/.test(k) ? '' : k === 'gdis' ? `, jiné až ${wv(mx)} km/h` : k === 'therm' ? ` do ${de(mx)} m/s` : k === 'rain' ? ` do ${r0(mx)} %` : k === 'vis' ? (vs.length ? ` od ${de(mn / 1000)} km` : '') : k === 'cloud' ? ` (základna cca ${hgt(Math.round(mn / 50) * 50)})` : ` do ${wv(mx)} km/h${k === 'alt' && WU === 'kmh' ? ` (${Math.round(mx / 1.852)}&nbsp;kn)` : ''}`;
    out.push({ L, k, t: NAMES[k] + val, h: spans(hit.map(r => r.T)) });
  }
  return out.sort((a, b) => b.L - a.L);
}
const when = d => d.wins.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(" a ") + " h";
const dname = d => d.k === 0 ? "dnes" : d.k === 1 ? "zítra" : "" + WDL[new Date(d.day).getUTCDay()];
const dark = d => d.sset - d.rise < 5.2 * H; // hoher Norden im Winter
const VT = { JA: "Ano", VIELLEICHT: "Možná", NEIN: "Ne", VORBEI: "Už ne", '?': "Žádná data" };

const LAND = '<svg class="land" viewBox="0 0 400 78" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C60 14 110 20 170 38S300 52 400 16V78H0z" fill="var(--l1)"/><path d="M0 62C80 40 150 46 220 60S340 70 400 50V78H0z" fill="var(--l2)"/></svg>';
const WING = '<svg class="wing" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 34M27 21l24 42M77 21L53 63M98 29L54 63" stroke-width="1.3"/><circle cx="52" cy="61" r="4" fill="currentColor" stroke="none"/><path d="M52 65v8l7 6" stroke-width="4" stroke-linecap="round"/><circle cx="43" cy="69" r="8" stroke-width="2"/></svg>';
function timeline(d) {
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? "Zbývající hodiny" : "Průběh dne"}${d.rows.length > 4 ? " (místní čas)" : ''}</span>${ib('tl', "Průběh dne")}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.show}" role="img" aria-label="${TL[r.show]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} h`}</div>`).join('')}</div>` : '';
}
document.addEventListener('change', e => { // Modelle wählen
  const m = e.target.dataset.u; if (!m) return;
  const n = e.target.checked ? [...USE, m] : USE.filter(x => x !== m);
  if (!n.some(x => MODELS[x])) { e.target.checked = true; $('#um').textContent = "Alespoň jeden model počasí musí zůstat zapnutý."; return; }
  setUse(n); store.set('use', USE); const y = scrollY; render(''); scrollTo(0, y); const b = $(`[data-u="${m}"]`); if (b) b.focus({ preventScroll: true });
});
const refT = () => hgt(REF === REF0 ? 470 : REF);
const feet = m => (Math.round(m * 3.28084 / 50) * 50).toLocaleString(LANG);
function heights() { // Platz und Flughöhe über dem Meer (MSL) und über Grund (AGL)
  const e = raw && raw.models.icon_seamless ? raw.models.icon_seamless.elevation : null; if (e == null) return '';
  const up = REF === REF0 ? 470 : REF, top = Math.round(e) + up, c = (n, v, u) => `<div><span>${n}</span><b>${hgt(v)}</b><small>${u}</small><small>${HU === 'm' ? feet(v) + ' ft' : v + ' m'}</small></div>`;
  return `<div class="hh">${c("Tvoje místo", r0(e), "MSL, nad mořem")}${c("Letová výška", up, "AGL, nad zemí")}${c("Letová výška", top, "MSL, nad mořem")}</div><div class="hi"><span>Výšky na zvoleném místě</span>${ib('hoehe', "MSL a AGL")}</div>`;
}
const refSel = () => `<div class="fhc"><label class="fh"><span><b>Moje letová výška</b><small>Vítr ve výšce se počítá až sem, nad zemí</small></span><select id="fh">${REFS.map(v => `<option value="${v}"${v === REF ? ' selected' : ''}>${hgt(v === REF0 ? 470 : v)}</option>`).join('')}</select></label>${heights()}</div>`;
document.addEventListener('change', e => { if (e.target.id !== 'fh') return; setRef(+e.target.value); store.set('ref', REF); render(''); $('#fh').focus({ preventScroll: true }); });
const shown = d => d.wins.length ? inWin(d) : d.rows;
const worst = J => J.slice().sort((a, b) => (b.sh.v - b.gi) - (a.sh.v - a.gi))[0];
function danger(W) { // Scherwind und CAPE immer zeigen, auch wenn nichts anliegt
  const J = W.filter(r => r.sh), C = W.map(r => r.cap).filter(v => v != null), c = C.length ? Math.max(...C) : null, l = c == null ? 'n' : c > 500 ? 2 : c > 200 ? 1 : 0;
  return `<div class="kx"><div><span>Střih větru</span><b>${J.length ? spans(J.map(r => r.T)) : "Žádný"}</b>${J.length ? `<small>${shearT(worst(J).sh)}</small>` : ''}<em class="t${J.length ? 1 : 0}">${J.length ? "Opatrně" : "Dobré"}</em></div><div><span>CAPE</span><b>${c == null ? '–' : r0(c)}</b><em class="t${l}">${c == null ? "žádná data" : ["Klid", "Opatrně", "Příliš"][l]}</em></div></div><p class="s kn"><span>Turbulence do ${hgt(300)} a energie bouřek</span>${ib('scher', "Střih větru a CAPE")}</p>`;
}
function kpis(d) { // Höchstwerte im Flugfenster, sonst der angezeigten Stunden
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, W = shown(d);
  return `<div class="kpi">${[['g', "Zem", 'ground'], ['gu', "Nárazy", 'gust'], ['alt', "Ve výšce", 'alt']].map(([f, n, k]) => { const v = Math.max(...W.map(r => r[f])), l = lv(v, k); return `<div><span>${n}</span><b>${wv(v)}</b><em class="t${l}">${["Dobré", "Hranice", "Příliš"][l]}</em></div>`; }).join('')}</div><p class="s">Nejvyšší hodnoty v km/h ${d.wins.length ? "v letovém okně" : "v zobrazených hodinách"}${ib('kpi', "Zem, nárazy, vítr ve výšce")}</p>${danger(W)}`;
}
const votes = d => { const a = d.models.filter(m => m.v !== '?' && USE.includes(m.m)); return ['JA', 'VIELLEICHT', 'NEIN'].map(v => [a.filter(m => m.v === v).length, VT[v]]).filter(x => x[0]).map(x => `${x[0]}× ${x[1]}`).join(', '); };
function hero(d, days, old) {
  const best = d.rows.filter(r => r.tier === 'best'), re = reasons(d); let w = '', p = [];
  if (d.wins.length) {
    w = when(d);
    p.push(best.length ? `<b>Nejlépe ${spans(best.map(r => r.T))}</b>` : "Jen hraniční hodiny");
    const b = best[0] || d.rows.find(r => r.tier === 'mid' || r.tier === 'marg');
    if (b && b.dir != null) p.push(b.g < 4 ? `Směr startu: téměř bezvětří (${wv(b.g)} km/h z ${dirN(b.dir)})` : `Start proti ${dirN(b.dir)} (${r0(b.dir)}°), zem ${wv(b.g)} km/h`);
    const x = misfit(d, place.dirs); if (x) p.push(`<b>Pozor: vítr z ${x.from} se na tvoje místo nehodí${x.when && `, ${x.when}`}</b>`);
    if (calm(d)) p.push(calm(d));
    const M = d.rows.filter(r => r.mos && ['best', 'mid', 'marg'].includes(r.tier)), mx = k => Math.max(...M.map(r => r.mos[k] ?? 0));
    if (!USE.includes('mos') && M.length && (mx('g') > LIM.ground[1] || mx('gu') > LIM.gust[1])) p.push(`<b>Pozor: MOSMIX čeká víc větru, u země do ${wv(mx('g'))}${mx('gu') ? `, nárazy do ${wv(mx('gu'))}` : ''} km/h</b>`);
    const J = inWin(d).filter(r => r.sh), top = J.length && worst(J); if (top) p.push(`<b>Pozor, střih větru ${spans(J.map(r => r.T))}: u země ${wv(top.gi)} km/h, ${shearT(top.sh)}</b>`);
    const F = inWin(d), miss = [['norain', "Déšť"], ['nostorm', "Bouřka"]].filter(([k]) => F.some(r => r.probs[k])).map(x => x[1]); if (F.length && F.some(r => r.vis == null && !r.probs.vis)) miss.push("Dohlednost");
    if (miss.length) p.push(`<b>Chybí data: ${miss.join(', ')}. Ověř si to</b>`);
    if (F.some(r => r.probs.gdis)) p.push(`<b>Pozor: jiné modely hlásí nárazy až ${wv(Math.max(...F.map(r => (r.probs.gdis || [0, 0])[1])))} km/h</b>`);
    if (d.unsure) p.push("Modely se ve větru ve výšce neshodují, ověř znovu těsně před letem");
  } else if (d.v === 'NEIN') w = re.length && re[0].L === 2 ? re[0].t : "Žádné klidné okno od 2 hodin";
  else if (d.v === 'VORBEI') w = "Na dnešek je pozdě";
  else if (d.v === '?' && dark(d)) w = "Příliš málo denního světla pro letové okno";
  else if (d.v === '?') w = "Meteoslužba pro tento den dodává málo hodnot";
  const core = d.models.filter(m => m.v !== '?' && USE.includes(m.m)), yes = core.filter(m => m.v === 'JA').length, no = core.filter(m => m.v === 'NEIN').length;
  if (d.v === 'JA' && no >= core.length / 2) p.push(`<b>Pozor: ${no} z ${core.length} modelů říká u větru Ne</b>`);
  else if (d.v !== 'VORBEI' && core.length) { p.push("Modely větru: " + votes(d)); };
  if (d.sure) p.push(`Zbývá dní: ${d.k}, je to jen ${d.sure}`);
  const nx = days.find(x => x.k > d.k && x.v === 'JA') || days.find(x => x.k > d.k && x.v === 'VIELLEICHT');
  if (!d.wins.length) p.push(nx ? `Další okno: <b>${dname(nx)}, ${when(nx)}</b>${nx.v === 'VIELLEICHT' ? " (možná)" : ''}` : "Potom ve výhledu žádné okno");
  return `<div id="hero" class="${old || d.v === '?' ? 'x' : d.v}">${LAND}${WING}<div class="q">Letové ${dname(d)}, ${new Date(d.day).getUTCDate()}. ${new Date(d.day).getUTCMonth() + 1}.?</div><div class="v${VT[d.v].length > 6 ? ' l' : ''}">${VT[d.v]}</div><div class="w">${w}</div>${p.map(x => `<p>${x}</p>`).join('')}${timeline(d)}</div>`;
}
const dt = ms => { const t = toLocal(ms), k = Math.round((dayStart(t) - dayStart(nowL())) / 864e5); return `${k === 0 ? "dnes" : k === 1 ? "zítra" : k === -1 ? "včera" : WD[new Date(t).getUTCDay()]} ${hm(t)}`; };
const amt = s => esc(s).replace(/km\/h/g, 'km&#47;h'); // amtlicher Text: Einheit nicht umrechnen
const cap = s => s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function alerts() { // Amtliche Warnungen, abgelaufene fallen weg
  const n = window.__now || Date.now(), W = (raw.warn || []).filter(a => !a.b || a.b > n);
  if (raw.warnErr) return `<div class="warn">Úřední výstrahy se nepodařilo ověřit. Před startem se podívej na ${ext('https://www.dwd.de/warnungen', 'dwd.de/warnungen')}.</div>`;
  if (!W.length) return '';
  return `<section class="dw s${W[0].s}"><div class="dh">${ico('note')}<b>${W.length > 1 ? "Úřední výstrahy" : "Úřední výstraha"} (DWD)</b>${ib('dwd', "Úřední výstrahy")}</div>${W.slice(0, 5).map(a => `<div><b>${amt(cap(a.e))}</b><span>${a.a > n ? "od " + dt(a.a) : "platí nyní"}${a.b ? `, do ${dt(a.b)} h` : a.a > n ? " h" : ''}</span><p>${amt(a.t)}</p></div>`).join('')}${W.length > 5 ? `<p>a ${W.length - 5} dalších</p>` : ''}</section>`;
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
  const n = window.__now || Date.now(), m = raw.cur, box = (t, x = '') => `<section class="ms">${head('gauge', "Právě naměřeno", t, 'jetzt')}${x}${place.web ? `<button class="btn g mb" data-ow><span>Moje meteostanice</span><small>${esc(siteOf(place.web))}</small></button>` : "<button class=\"lk\" data-aw>+ Moje meteostanice</button>"}</section>`;
  if (raw.curErr) return box("Měření se nepodařilo načíst");
  if (m === undefined) return '';
  if (!m) return box("Žádná vhodná stanice s měřením větru v okruhu 30 km");
  if (n - m.at > 75 * MIN) return box("Žádné aktuální měření, obnov data");
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, c = nowCheck(m, raw, n), far = Math.abs(m.dz) > 150;
  const txt = far ? `Stanice leží o ${hgt(Math.abs(m.dz))} ${m.dz > 0 ? "výš" : "níž"} než tvoje místo, vítr tam může být úplně jiný.` : !c ? '' : `${c.c > 0 ? "<b class=\"t2\">Fouká silněji než v předpovědi</b>" : c.c < 0 ? "Fouká slaběji než v předpovědi" : "Odpovídá předpovědi"} (${wv(c.g)}, nárazy ${wv(c.gu)} km/h)`;
  return box(`${esc(m.name)}, ${r0(m.km)} km daleko, ${hm(toLocal(m.at))}`, `<div class="mw"><div><span>Vítr</span><b>${wv(m.g)}</b><em class="t${far ? 'n' : lv(m.g, 'ground')}">km/h</em></div><div><span>Nárazy</span><b>${wv(m.gu)}</b>${m.gu == null ? "<em class=\"tn\">chybí</em>" : `<em class="t${far ? 'n' : lv(m.gu, 'gust')}">km/h</em>`}</div><div><span>Směr</span><b>${dirN(m.d) || '–'}</b>${arrow(m.d)}</div></div>${txt ? `<p class="s">${txt}</p>` : ''}`);
}
const shearT = s => s.from != null ? `vítr se do ${hgt(s.z)} stáčí z ${dirN(s.from)} na ${dirN(s.to)}` : `v ${hgt(s.z)} už ${wv(s.v)} km/h`;
const TL = { best: "Nejlépe", mid: "Dobré", marg: "Hraniční", no: "Neletové", short: "Okno příliš krátké" };
function hours(d) {
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2', R = d.rows;
  const line = (n, f) => `<tr><th scope="row">${n}</th>${R.map(f).join('')}</tr>`;
  return `<section>${head('gauge', "Hodinu po hodině", "km/h. Vítr ve výšce: nejsilnější vítr do " + refT() + " nad zemí. Místní čas", 'hours')}<div class="sc"><table class="m">
<tr><th>Čas</th>${R.map(r => `<td class="${r.show}" title="${TL[r.show]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line("Směr", r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line("Zem", r => `<td class="${lv(r.g, 'ground')}">${wv(r.g)}</td>`)}${line("Nárazy", r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${wv(r.gu)}</td>`)}
${line("Ve výšce", r => `<td class="${lv(r.alt, 'alt')}">${wv(r.alt)}</td>`)}${line("Déšť %", r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line("Dohled km", r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line("Tepl. °C", r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.show === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  uhr: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.5V12l3 2',
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6', range: 'M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Vysvětlení: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = (store.get('open') || []).filter(x => x !== 'weit'); // aufgeklappte Karten, bleibt gespeichert
let WO = store.get('weit') === true; // Reichweite auf der Seite Flug, unabhängig von „Alle Karten“
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${(f === 'weit' ? WO : OPEN.includes(f)) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (f === 'weit') { if (WO !== e.target.open) { WO = e.target.open; store.set('weit', WO); } reachMap(true); return; } if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); if (f === 'orte' && e.target.open) { overview(); ovDraw(); } }, true);
const FOLDS = ['orte', 'mos', 'therm', 'wolken', 'air', 'tprof', 'tempo', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? "Sbalit všechny karty" : "Rozbalit všechny karty";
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
$('#vn').textContent = `Verze ${NEU}: co je nového?`; $('#vn').onclick = () => info('neu'); $('#si').onclick = () => info('si'); $('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  si: () => ["Je aplikace bezpečná?", li(["<b>Kdo za ní stojí?</b> Pilot motorového paraglidingu. Aplikace je koníček, naprogramovaná s pomocí AI (Claude). Je zdarma a bez reklam.",
    "<b>Jaká data?</b> Žádný účet, žádné sledování, žádný vlastní server. Místa a nastavení zůstávají v telefonu. Jen souřadnice a hledané výrazy jdou ke službám počasí a map. Více v „Soukromí“.",
    native ? "<b>Jaká oprávnění?</b> Internet, oznámení a poloha. Poloha jen když klepneš na „Použít aktuální polohu“. Žádný přístup ke kontaktům, fotkám, zprávám ani mikrofonu." : "<b>Jaká oprávnění?</b> Jen poloha, a to pouze když klepneš na „Použít aktuální polohu“ a povolíš ji. Nic se neinstaluje, aplikace běží v prohlížeči.",
    "<b>Kde je uložená?</b> Na GitHubu. Každý si ji tam může stáhnout, měnit ji může jen vývojář.",
    ...(native ? ["<b>Proč Android při instalaci varuje?</b> Protože aplikace není z Obchodu Play. Tak je to u každé takové aplikace. Stahuj ji jen z oficiální stránky. Android přijme jen aktualizace podepsané stejným klíčem.", "<b>Ověř si to:</b> instalační soubor můžeš nechat zkontrolovat mnoha antiviry na virustotal.com. Nebo použij verzi v prohlížeči, pak se nic neinstaluje."] : [])])],
  ds: () => ["Soukromí", `<p>Aplikace nemá účet, reklamy ani sledování tvého chování. Vývojář od tebe nedostává žádná data, pokud mu sám nenapíšeš e-mail.</p>${li(["<b>V telefonu</b> zůstávají tvoje místa, trasy, nastavení a poslední data o počasí." + (native ? " Při odinstalaci se smažou." : " Když smažeš aplikaci z plochy nebo data webů v Safari, budou pryč."), "<b>Poloha:</b> jen když klepneš na „Použít aktuální polohu“, nikdy na pozadí. Místo můžeš zvolit i ručně.", "<b>Souřadnice</b> uložených míst a cílů se šifrovaně posílají do Open-Meteo a Bright Sky, aby dodaly počasí." + (native ? " S widgetem nebo oznámeními se to děje i na pozadí." : ''), "<b>Mapy a názvy míst</b> pocházejí z OpenStreetMap, i mapa doletu. Hledání míst je z Open-Meteo a OpenStreetMap.", "<b>Tlačítka na jiné stránky</b> (Windy, mosmix.de, Google Maps, tvoje meteostanice) se otevírají mimo aplikaci." + (native ? " Když sdílíš krátký odkaz z Google Maps, aplikace ho načte u Googlu." : ''), ...(native ? ["<b>Nové verze:</b> při otevření se aplikace zeptá GitHubu, zda je aktualizace. Žádná místa se přitom neposílají."] : []), native ? "Všechny tyto služby z technických důvodů vidí tvoji <b>IP adresu</b>." : "Všechny tyto služby a poskytovatel této stránky z technických důvodů vidí tvoji <b>IP adresu</b>."])}<!--ANBIETER-->`],
  lz: () => ["Zdroje a licence", `${li([`<b>Počasí:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, s daty DWD, ECMWF, Météo-France, NOAA a UK Met Office`, `<b>MOSMIX, měření a úřední výstrahy:</b> ${ext('https://www.dwd.de/', "Německá meteorologická služba (DWD)")}, ${ext(BY, 'CC BY 4.0')}, přes ${ext('https://brightsky.dev/', 'Bright Sky')}. Hodnoty jsou pro aplikaci přepočtené a zaokrouhlené.`, `<b>Mapa a názvy míst:</b> ${ext('https://www.openstreetmap.org/copyright', "© přispěvatelé OpenStreetMap")}, ODbL`, `<b>Zobrazení mapy:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, licence BSD-2, © Volodymyr Agafonkin, CloudMade`])}<p>Hodnocení (Ano, Možná, Ne) počítá sama aplikace. Nepochází od meteorologických služeb.</p>`],
  lang: () => ["Jazyk", `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  orte: () => ["Moje místa", `<p>Všechna uložená místa s dneškem a zítřkem pod sebou. Hned vidíš, kde můžeš létat.</p><p>Pod tím je letové okno. Klepnutím přejdeš na místo. Nová místa přidáš přes <b>Změnit místo</b>, nejvýše 6.</p><p>Hodnotí se jen počasí na samotných místech, ne na trase mezi nimi.</p>`],
  hoehe: () => ["MSL a AGL", `${li(["<b>MSL:</b> výška nad hladinou moře (m n. m.). Takto jsou výšky na leteckých mapách.", "<b>AGL:</b> výška nad zemí, zde vždy od tvého místa. Samotné místo je tedy na 0 m AGL."])}<p>Výpočet: výška tvého místa plus letová výška nad zemí dává výšku nad mořem.</p><p>Výška místa pochází z modelu terénu s mřížkou asi 90 m. Ve strmém terénu se může výrazně lišit. Letíš-li nad nižším nebo vyšším terénem, mění se tvoje vzdálenost od země.</p><p>Hodnoty jsou zaokrouhlené a nejsou určené pro hranice vzdušného prostoru. K tomu slouží výškoměr a aktuální mapa.</p>`],
  app: () => ["Jak číst aplikaci", `<p><b>Pro piloty motorového paraglidingu</b> v celé Evropě, nejpřesněji v Německu a sousedních zemích.</p><p><b>Počasí si vždy ověř sám.</b> Aplikace je jen pomůcka, všechny údaje jsou bez záruky.</p><p>Nahoře vidíš, zda můžeš ve zvolený den letět:</p>${li(["<b>Ano:</b> alespoň 2 hodiny v kuse je vše v zeleném (na konci dne stačí 1 hodina).", "<b>Možná:</b> okno existuje, ale některé hodnoty jsou hraniční.", "<b>Ne:</b> žádné dostatečné okno.", "<b>Už ne:</b> na dnešek je pozdě."])}<p>Karty níže ukazují to nejdůležitější v jednom řádku. Klepnutím se rozbalí a zůstanou tak, dokud je nezavřeš.</p><p>V <b>Změnit místo</b> vidíš všechna svoje místa s dneškem a zítřkem. Klepnutím místo přepneš, pomocí <b>Smazat místa</b> uklidíš. Tam také zadáš, při jakých <b>směrech větru</b> můžeš startovat. Když vítr nesedí, aplikace varuje. Ano, Možná nebo Ne to nemění.</p><p>Nahoře zvolíš den. Od 3 dnů dopředu je to jen tendence.</p><p><b>Modely větru</b> počítá, kolik modelů počasí samo o sobě říká Ano, Možná nebo Ne. Čím víc se shodují, tím spolehlivější.</p><p><b>Start proti JZ</b> znamená: vítr fouká z jihozápadu a tímto směrem startuješ.</p><p>Všechny <b>časy</b> jsou místní čas zvoleného místa, ne UTC. V NOTAM a úředním leteckém počasí je UTC: ve střední Evropě přičti v zimě 1 hodinu, v létě 2.</p><p><b>Místo</b> změníš tlačítkem hned pod názvem.</p><p>Šipkou vpravo nahoře načteš nová data. „Stav“ ukazuje, z kdy jsou.</p>`],
  jetzt: () => ["Právě naměřeno", `<p>Skutečné měření nejbližší stanice německé meteorologické služby, která měří vítr. Není to předpověď.</p>${li(["<b>Vítr:</b> průměr posledních 10 minut ve výšce 10 m.", "<b>Nárazy:</b> nejsilnější náraz za poslední hodinu.", "<b>Porovnání:</b> v závorce je, co ICON předpovídá na teď. Pokud se měření výrazně liší, předpověď právě nesedí."])}<p>Stanice nestojí na tvém místě. Čím dál a čím kopcovitější terén, tím méně hodnota platí. Na místě se vždy sám podívej na větrný rukáv.</p><p>Stanice jsou téměř jen v Německu a blízko hranic. Hodnoty bývají 15 až 45 minut staré.</p><p><b>Moje meteostanice:</b> klepni na „+ Moje meteostanice“ a vlož odkaz na stanici. Tlačítko ji otevře v prohlížeči. Její hodnoty se nepočítají do Ano nebo Ne.</p>`],
  dwd: () => ["Úřední výstrahy", `<p>Tyto výstrahy vydává německá meteorologická služba pro tvoji obec, aplikace ukazuje její anglický text beze změny.</p>${li([col('f1', "Žlutá:") + " výstraha před počasím", col('fo2', "Oranžová:") + " výrazné počasí", col('f2', "Červená:") + " nebezpečné počasí"])}<p>Ano nebo Ne nemění, protože často platí jen pro část obce nebo větší výšky. Proto si přečti text. Výstrahy jsou jen pro Německo. Ve widgetu a v oznámeních se nezobrazují.</p>`],
  tl: () => ["Průběh dne", `<p>Každé pole je jedna hodina. Číslo je čas, kdy začíná: <b>15</b> znamená 15 až 16 h.</p>${li([col('best', "Nejlépe:") + " nejklidnější hodiny", col('mid', "Dobré:") + " vše zelené, ale blíž tvým limitům", col('marg', "Hraniční:") + " alespoň jedna hodnota je žlutá", col('no', "Neletové:") + " alespoň jedna hodnota je červená", col('short', "Okno příliš krátké:") + " hodina sedí, ale je jich málo v kuse"])}<p>Pro dnešek vidíš jen zbývající hodiny. Zobrazuje se čas asi od 30 minut před východem do 30 minut po západu slunce.</p>`],
  kpi: () => ["Zem, nárazy, vítr ve výšce", `<p>Nejvyšší hodnoty v letovém okně. Pokud žádné není, platí všechny zobrazené hodiny.</p>${li([`<b>Zem:</b> průměrný vítr ve výšce 10 m. Dobré do ${wl(LIM.ground[0])}, hranice do ${wl(LIM.ground[1])} km/h.`, `<b>Nárazy:</b> krátké špičky větru u země. Dobré do ${wl(LIM.gust[0])}, hranice do ${wl(LIM.gust[1])} km/h.`, `<b>Vítr ve výšce:</b> nejsilnější vítr do tvojí letové výšky, nyní ${refT()} nad zemí. Dobré do ${wl(LIM.alt[0])}, hranice do ${wl(LIM.alt[1])} km/h.`])}<p><b>Letovou výšku</b> nastavíš v nastavení. Počítá se nad zemí, od tvého startoviště. Zvol největší výšku, do které chceš stoupat: výš obvykle fouká víc, výsledek je pak přísnější. Platí i pro widget a oznámení.</p><p>Limity můžeš změnit v nastavení.</p>`],
  neu: () => [`Novinky ve verzi ${NEU}`, li(["<b>Nová záložka Let (beta):</b> vyber cíl a uvidíš, zda doletíš tam i zpět, s počasím na obou místech, nejlepší výškou a časem startu.", "<b>Základní nebo Rozšířené:</b> v „Rozšířené“ naplánuješ až 5 mezicílů s přistáním, pauzou a tankováním.", "<b>Sdílet let:</b> pošli průběh s časy spolupilotům nebo rodině.", "<b>Moje trasy:</b> ulož až 10 tras a vyměňuj si je jako soubory, i s jinými aplikacemi (GPX, CUP, KMZ).", "<b>Dolet:</b> mapu se svým doletem teď najdeš na kartě Let v „Rozšířené“.", "<b>Přejetí prstem:</b> mezi Počasím, Letem a Nastavením můžeš přejíždět i do stran.", "<b>Teplota podle výšky:</b> nová karta na stránce Počasí, s upozorněním na inverzi.", "<b>Od verze 3.1:</b> chybí-li hodnoty deště nebo bouřek, aplikace řekne nejvýše Možná."])],
  scher: () => ["Střih větru a CAPE", `<p><b>Střih větru:</b> pokud vítr do ${hgt(150)} zesílí alespoň o ${wl(15)} km/h, do ${hgt(300)} o ${wl(20)} km/h, nebo se výrazně stočí, aplikace varuje. Mezi tím může být turbulence a nahoře hůř postupuješ proti větru. Typické je to ráno a večer. Samotné upozornění nemá na Ano nebo Ne vliv.</p><p><b>CAPE:</b> energie pro bouřky a silnou termiku. Pod 200 klid, od 200 opatrně, nad 500 neletové.</p><p>Zobrazena je nejvyšší hodnota v letovém okně. Pokud žádné není, platí všechny zobrazené hodiny. Střih větru pochází z modelu ICON, který nezná místní vlivy u kopců a okrajů lesa.</p>`],
  hours: () => ["Hodinu po hodině", `<p>Každý sloupec je jedna hodina. Přejetím doleva zobrazíš další hodiny.</p>${li(["<b>Směr:</b> písmena říkají, odkud vítr fouká: S = sever, V = východ, J = jih, Z = západ. Šipka ukazuje, kam fouká. Červená znamená: neodpovídá směrům, které jsi pro místo zadal.", `<b>Nárazy:</b> barva zohledňuje i nárazovitost, tedy nárazy minus vítr. Dobré do ${wl(LIM.spread[0])}, hranice do ${wl(LIM.spread[1])} km/h.`, "<b>Vítr ve výšce:</b> střední hodnota zvolených modelů v tvojí letové výšce. Pokud fouká níž silněji, počítá se silnější hodnota.", "<b>Déšť:</b> pravděpodobnost. Od 30 % žlutá, od 60 % nebo při předpovězeném dešti červená.", "<b>Dohlednost:</b> pod 3 km žlutá, pod 1,5 km nebo v mlze červená. Pomlčka znamená: žádná data."])}`],
  why: () => ["Proč?", `<p>Zde vidíš, které hodnoty den komplikují a v kolik hodin.</p>${li([col('f2', "Příliš:") + " v těchto hodinách neletové", col('f1', "Hranice:") + " možné, ale opatrně"])}<p><b>Nárazovitost</b> je rozdíl mezi nárazy a průměrným větrem. Velký rozdíl znamená neklidný vzduch.</p>`],
  air: () => ["Vítr ve výškách", `<p>Klepni nahoře na čas. Každý pruh ukazuje vítr v této výšce nad zemí, čím delší, tím silnější.</p>${li([`Čárkované čáry jsou tvoje limity: ${wl(LIM.alt[0])} a ${wl(LIM.alt[1])} km/h.`, `Ve výšce ${hgt(10)} platí tvoje limity větru u země: ${wl(LIM.ground[0])} a ${wl(LIM.ground[1])} km/h.`, "Šipka ukazuje, kam vítr fouká. Písmena říkají, odkud."])}<p><b>Střih větru:</b> pokud vítr do ${hgt(150)} zesílí alespoň o ${wl(15)} km/h, do ${hgt(300)} o ${wl(20)} km/h, nebo se výrazně stočí, aplikace varuje. Mezi tím může být turbulence a nahoře hůř postupuješ proti větru. Typické je to ráno a večer. Samotné upozornění nemá na Ano nebo Ne vliv.</p><p>Pro Ano nebo Ne se počítá vítr do tvojí letové výšky, nyní ${refT()} nad zemí. Vyšší hladiny jsou jen pro informaci.</p>`],
  tempo: () => ["Tvoje rychlost", `<p>Tak rychle letíš nad zemí, když letíš přesně proti větru nebo přesně po větru. Čas zvolíš u větru ve výškách.</p>${li([col('f0', `od ${wl(20)} km/h:`) + " dobře se vrátíš", col('f1', `${wl(10)} až ${wl(20)} km/h:`) + " cesta zpět trvá dlouho, počítej s palivem", col('f2', `pod ${wl(10)} km/h:`) + " postupuješ sotva nebo vůbec"])}<p>Při záporném čísle by tě to neslo dozadu.</p><p>${VS ? `<b>Trimy zavřené</b> je tvoje pomalá rychlost (${wv(VA)} km/h), <b>otevřené</b> ta rychlá, s otevřenými trimy nebo na speedu (${wv(VS)} km/h).` : `Počítáno s vlastní rychlostí ${wv(VA)} km/h.`} ${VA === 38 || VS === vsOf(null) ? "Výchozí hodnoty jsou jen odhad, každé křídlo je jiné." : ''} Pro každé nastavení trimů změř GPS jednou proti větru a jednou po větru: průměr je tvoje hodnota. Zadáš ji v nastavení.</p><p>Cestu zpět plánuj raději s pomalou rychlostí, pak máš s otevřenými trimy ještě rezervu. Jak trimovat a zrychlovat v turbulenci, je v příručce tvého křídla.</p>`],
  cmp: () => ["Porovnání modelů", `<p>Každý model počasí počítá jinak. Když jsou pruhy blízko sebe, je předpověď jistější.</p>${li(["<b>ICON (D2/EU):</b> německá meteorologická služba, první 2 dny velmi podrobný v Německu a okolí", "<b>AROME/ARPEGE:</b> Francie, ve Francii a okolí také velmi podrobný", "<b>ECMWF:</b> evropský model, dobrý na více dní dopředu", "<b>GFS:</b> USA, spíše hrubý", "<b>UKMO:</b> Velká Británie, zpočátku vypnutý", "<b>MOSMIX:</b> bodová předpověď DWD pro nejbližší stanici, zpočátku vypnutá"])}<p><b>Přepínači</b> určíš, které modely se počítají pro Ano, Možná nebo Ne:</p>${li(["Pro vítr ve výšce platí střední hodnota všech zapnutých modelů. S více modely je to jistější, protože jeden odchýlený tolik nevadí.", "Vítr u země a nárazy pocházejí z ICON. Když ICON vypneš, platí střední hodnota ostatních.", "MOSMIX se počítá jen pro zem a nárazy, a jen když tam čeká víc větru. Často je přísnější.", "Déšť, oblačnost a teplota jsou vždy z ICON, termika z GFS."])}<p>Pruh sahá od nejslabšího po nejsilnější vítr ve výšce během dne. Ano, Možná a Ne zde hodnotí jen vítr, ne déšť nebo mlhu.</p>`],
  sun: () => ["Slunce", li(["<b>Východ a západ</b> pro tvoje místo. Oranžový bod ukazuje, kde je slunce právě teď.", "<b>+30 min:</b> 30 minut po západu slunce. Déle letová okna v aplikaci netrvají.", "<b>Soumrak:</b> konec občanského soumraku, potom je opravdu tma."])],
  tprof: () => ["Teplota podle výšky", `<p>Čára ukazuje, jak je teplo v dané výšce nad zemí. Nahoře klepni na hodinu.</p>${li(["<b>Normálně</b> je nahoře chladněji, asi o 0,6 až 1 stupeň na 100 m. Vidíš tak, jak teple se obléct. K tomu přibude proudění vzduchu za letu.", "<b>Inverze:</b> tady je s výškou tepleji místo chladněji. Pod ní bývá vzduch klidný, ale často zakalený. Na hranici se vítr může náhle změnit.", "<b>Modré body:</b> tam je pod 0 stupňů. V oblacích a dešti se pak může tvořit led."])}<p>Hodnoty pocházejí z modelu ICON. Tenké vrstvy studeného vzduchu v údolích často nezachytí. Na ano nebo ne tato karta nemá vliv.</p>`],
  wolken: () => ["Oblačnost", `<p>Karta ukazuje oblohu v řezu: nahoře vysoká, dole nízká oblačnost. Číslo říká, kolik procent oblohy je zakryto.</p>${li(["<b>Nízká oblačnost</b> je pro tebe nejdůležitější. Omezuje, jak vysoko můžeš letět.", "<b>Střední a vysoká oblačnost</b> téměř nevadí, ale tlumí termiku.", "<b>Celkem</b> není součet, protože se vrstvy překrývají.", "<b>Základna:</b> hrubý odhad nad zemí z teploty a rosného bodu. Zobrazuje se od 20 % nízké oblačnosti a při nízké inverzní oblačnosti je často chybný. Žlutá znamená: možná velmi nízko."])}<p>Před startem se vždy sám podívej nahoru.</p>`],
  mos: () => ["MOSMIX na místě", `<p>MOSMIX je bodová předpověď německé meteorologické služby. Bere modely ICON a ECMWF a opravuje je podle zkušeností ze skutečných měření pro stanici v tvém okolí.</p>${li(["Barevný řádek je MOSMIX, pod ním je pro porovnání ICON šedě.", "Když oba říkají totéž, můžeš předpovědi víc věřit.", "Pokud MOSMIX čeká v letovém okně víc větru, než dovolují tvoje limity, zobrazí se nahoře varování.", "Stanice může být otevřenější nebo chráněnější než tvoje startoviště."])}<p>MOSMIX ovlivní Ano, Možná nebo Ne, jen když ho zapneš v porovnání modelů. Vítr ve výšce neposkytuje. Pro každé místo aplikace sama hledá nejbližší stanici do 30 km. Pokud žádná není, tato karta chybí.</p>`],
  therm: () => ["Termika", `<p>Slunce ohřívá zem a teplý vzduch stoupá v bublinách. Pod motorovým padákem to cítíš jako házení, stoupání a klesání.</p>${li([`${col('h0', "Klid:")} téměř nic necítíš, příjemné pro motorové létání.`, `${col('h1', "Slabá:")} od ${de(TH[0])} m/s, trochu to houpe.`, `${col('h2', "Mírná:")} od ${de(TH[1])} m/s, výrazně neklidné, méně příjemné.`, `${col('h3', "Silná:")} od ${de(TH[2])} m/s, možná silná turbulence, raději počkej na klidnější hodiny.`])}<p>Číslo je průměr. Jednotlivé stoupavé proudy mohou být asi dvakrát silnější. Vypočteno z ohřevu země a výšky promíchaného vzduchu v modelu GFS, stupně jsou moje orientační hodnoty.</p><p>Silná termika se bere jako hraniční, pak je výsledek nejvýše „Možná“. „Nejlépe“ vždy upřednostňuje klidné hodiny. Klid bývá brzy ráno a večer.</p><p>Neklidný vzduch dělá i vítr nad stromy a kopci. To najdeš u „Nárazy“, ne zde.</p>`],
  luft: () => ["Vzduch a oblačnost", li([`<b>Pocitově za letu:</b> nejchladnější hodina s náporem vzduchu, zobrazuje se do 10 °C.`, "<b>Rozdíl od rosného bodu:</b> teplota minus rosný bod. Čím menší, tím vlhčí vzduch. Pod 2 °C může vzniknout mlha.", "<b>Základna oblačnosti:</b> hrubě vypočtená z rozdílu od rosného bodu. Při nízké inverzní oblačnosti často chybná, proto se podívej nahoru.", "<b>QNH:</b> tlak na hladině moře pro nastavení výškoměru.", "<b>Nulová izoterma:</b> výška, od které mrzne.", "<b>CAPE:</b> energie pro bouřky a silnou termiku. Pod 200 klid, od 200 opatrně, nad 500 neletové."])],
  ziel: () => ["Tvůj let", `<p>Aplikace počítá přímý let z místa na místo a na přání i zpět, s počasím na každém místě ve správný čas.</p>${li(["<b>Start:</b> Každá trasa má vlastní místo startu, nezávislé na místě na stránce Počasí. Při importu je to první bod souboru. Změníš ho nahoře na stránce Let.", "<b>Nejlepší výška:</b> výš obvykle fouká víc. Proti větru je proto často lepší nízko, po větru vysoko. Počítá se s ICON.", "<b>Stoupání:</b> počítá se s 1,5 m za sekundu.", "<b>Přirážka:</b> čas a palivo obsahují 10 % na zatáčky a objížďky.", "<b>Pauza v cíli:</b> bez pauzy se nad cílem otočíš. Po pauze stoupáš znovu.", "<b>Mezicíle:</b> až 5 místa, která přeletíš nebo kde přistaneš. Šipkami změníš pořadí.", "<b>Tankování:</b> zadáš, kolik litrů na zastávce přidáš ke zbytku v nádrži. V „Palivo při startu“ nastavíš, kolik je v nádrži při startu. Rezerva vždy zůstane. Aplikace neví, zda na zastávce je palivo.", "<b>Barva čáry:</b> Zelená znamená, že let vychází. Oranžová je na hraně, červená nejde. Šedá znamená chybějící data o počasí. Barva platí pro celý let.", "<b>Šipka ↩ na mapě:</b> To je tvůj poslední bod návratu. Až tam můžeš let přerušit a vrátit se přímou čarou na místo startu, s rezervou a za světla. Potom už to nestačí. Bez šipky se můžeš vrátit buď vždy, nebo vůbec, to je pak uvedeno pod průběhem. U „Jen tam“ žádný bod návratu není.", "<b>Přistání cestou:</b> klepni na „Přistáno“ a zadej, kolik je v nádrži. Pak můžeš změnit zbytek letu nebo naplánovat cestu přímo domů.", "<b>Moje trasy:</b> až 10 tras, každá s místem startu, mezicíli a tankováním. Můžeš importovat soubory z jiných aplikací (GPX, CUP, KMZ, KML). Dlouhé trasy aplikace zkrátí na nejdůležitější body. Obsahuje-li soubor jen místa, třeba hrady, klepni na ně ve svém pořadí.", "<b>Ano nebo Ne:</b> vítr, nárazy, déšť a dohlednost musí vyhovovat na obou koncích každého úseku podle tvých limitů."])}<p><b>Minimální výška v Německu:</b> nad městy a jinými hustě osídlenými oblastmi 300 m nad nejvyšší překážkou v okruhu 600 m, jinak 150 m nad zemí nebo překážkou. Počítá se tedy i kostelní věž nebo větrník. V jiných zemích a chráněných oblastech mohou platit jiná pravidla.</p><p>Aplikace nezná vzdušné prostory, překážky ani povolení k přistání. Počasí mezi místy může být jiné.</p>`],
  hilfe: () => ["Jak funguje „Let“", `<p>Tady vidíš, jestli let do tvého cíle vychází: vzdálenost, doba letu, palivo a počasí na každém místě.</p>${li(["<b>1. Start a cíl:</b> Vyber startoviště a cíl. Klepni, kdy chceš vyletět. Zelená vyhovuje, oranžová je hraniční, červená nejde.", "<b>2. Základní nebo Rozšířené:</b> „Základní“ počítá jen ze startu do cíle. „Rozšířené“ přidá mezicíle, tankování, výšky, dolet a trasy z jiných aplikací.", "<b>3. Křídlo a motor:</b> Rychlost, nádrž a spotřebu zadáš jednou v nastavení.", "<b>4. Mapa:</b> Klepni na ni a zvětší se."])}<p><b>Beta</b> znamená: tato část je nová a zatím málo vyzkoušená. Všechny údaje jsou bez záruky. Vzdušný prostor a počasí si prosím vždy ověř.</p><p>Toto vysvětlení najdeš vždy pod „i“ vedle „Let“.</p>`],
  weit: () => ["Dolet", `<p>Tak daleko při tomto větru doletíš <b>tam i zpět</b>, s palivem na cestu zpět a rezervou.</p>${li(["<b>Nejdřív proti větru</b> je bezpečnější: cesta domů je rychlejší než cesta tam.", "<b>Nejdřív po větru</b> jsi rychle daleko. Cesta domů pak trvá mnohem déle, proto se musíš otočit brzy.", "<b>Vítr:</b> nejsilnější výškový vítr během letu, až do tvé letové výšky. Jen pro čas otočení při letu proti větru se bere nejslabší. Když vítr zeslábne, chyběl by ti cestou domů vítr do zad.", "<b>Trim:</b> s otevřeným jsi rychlejší, ale spotřebuješ víc paliva. Při slabém větru obvykle doletíš dál se zavřeným, při silném protivětru může být lepší otevřený.", "<b>Tvar:</b> při slabém větru je plocha skoro kulatá. Čím silnější vítr, tím užší je ve směru větru.", "<b>Doba letu:</b> končí s palivem nebo s letovým oknem, podle toho, co nastane dřív."])}<p>Počítá se přímý let ve stejné výšce. Stoupání, zatáčky, objížďky a přiblížení na přistání stojí palivo navíc, od toho je rezerva. Mapa nekontroluje vzdušný prostor, terén ani přistávací plochy.</p><p><b>Ve vzduchu se spoléhej na stav paliva, hodinky a GPS, ne na tuto mapu.</b></p>`],
  mot: () => ["Moje motory", `${li(["<b>Palivo:</b> kolik na let natankuješ, ne kolik se vejde.", "<b>Spotřeba:</b> litry za hodinu ve vodorovném letu. Změříš ji takto: natankuj plnou, leť hodinu normálně, dotankuj. Co se vejde, je tvoje spotřeba.", "<b>Trim otevřený:</b> rychlejší let stojí víc paliva. Když hodnotu neznáš, nech pole prázdné. Aplikace ji pak opatrně odhadne z obou rychlostí.", "<b>Rezerva:</b> zůstává v nádrži a do doletu se nepočítá."])}<p>Spotřeba závisí i na hmotnosti, křídle a trimu. Změř ji raději víckrát a použij vyšší hodnotu.</p><p><b>Více motorů:</b> přidej druhý přes „Přidat další motor“. Pak klepni na motor, se kterým letíš.</p><p>Všechny údaje o palivu, době letu a doletu jsou bez záruky.</p>`],
  links: () => ["Zkontrolovat před startem", `<p>Obě tlačítka otevřou Windy pro tvoje místo.</p>${li(["<b>Mapa větru:</b> vítr v celém regionu", "<b>Srážkový radar:</b> kde právě prší"])}<p>Aplikace nekontroluje vzdušný prostor ani NOTAM. To musíš před každým letem udělat sám.</p>`],
  set: () => ["Limity a křídlo", `<p>Zde určíš, odkdy je hodnota žlutá nebo červená. Podle toho se řídí všechny barvy i Ano nebo Ne.</p>${li(["<b>zelená do:</b> až sem je vše v pořádku", "<b>žlutá do:</b> až sem hraniční, výš červená", "<b>Nárazovitost:</b> nárazy minus průměrný vítr", "<b>Vlastní rychlost:</b> tvoje rychlost za bezvětří, jednou se zavřenými a jednou s otevřenými trimy. Jen pro „Tvoje rychlost“ a pocitovou teplotu, ne pro Ano nebo Ne"])}<p><b>Více křídel:</b> každé křídlo má vlastní limity a rychlosti. Druhé přidáš přes „Přidat další křídlo“. Pak klepni na křídlo, se kterým létáš. Platí na všech místech.</p><p>„Výchozí“ vrátí vše na počáteční hodnoty.</p>`] };
let iq0 = '', hilfZu = false; // zuletzt geöffnete Erklärung; Hilfe in dieser Sitzung schon gezeigt
function hilfe() { if (page !== 'f' || hilfZu || store.get('hilfe') || document.querySelector('dialog[open]')) return; hilfZu = true; info('hilfe'); } // beim ersten Besuch, bis „Verstanden“ getippt ist
function info(k) { const [t, b] = INFO[k](); iq0 = k; $('#ih').textContent = t; $('#ib').innerHTML = ul(b); $('#ix').textContent = k === 'routen' || k === 'oliste' ? "Hotovo" : "Rozumím"; $('#info').showModal(); $('#ib').scrollTop = 0; }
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
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? "Na co si dát pozor?" : "Proč?", '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? "Příliš" : /^(norain|nostorm|gdis)$/.test(x.k) ? "Opatrně" : "Hranice"}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? "Vítr a déšť v zeleném (dohlednost: žádná data)" : "Vítr, déšť a dohlednost v zeleném"}</div><em class="t0">Dobré</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const hrs = (n, label, body) => `<div class="hrs" style="--c:${Math.ceil(n / (n <= 7 ? 1 : n <= 14 ? 2 : 3))}" role="group" aria-label="${label}">${body}</div>`; // alle Stunden auf einen Blick, in höchstens drei Reihen
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
const TLV = [1500, 1000, 750, 500, 300, 150, 0], gr = t => `${r0(t)}`.replace('-', '−') + '°';
function tempProf(d, T, k, chips) { // Temperatur vom Boden bis 1500 m für dieselbe Stunde wie die Höhenwinde
  const h = raw.models.icon_seamless.hourly, tab = TLV.map(z => [z, d.rows.map(r => tempAt(h, r.i, d.elev, z))]).filter(x => x[1].some(t => t != null)); if (tab.length < 3) return '';
  const all = tab.flatMap(x => x[1]).filter(t => t != null), lo = Math.min(...all) - 1, hi = Math.max(...all) + 1, pc = t => ((t - lo) / (hi - lo) * 100).toFixed(1), n = tab.length, P = tab.map(([z, c], i) => [c[k], i]).filter(p => p[0] != null);
  const inv = inversion(tab.slice().reverse().map(([z, c]) => [z, c[k]])), name = z => z ? hgt(z) : "Zem", now = tab.at(-1)[1][k], up = tempAt(h, d.rows[k].i, d.elev, REF);
  return fold('tprof', 'temp', "Teplota podle výšky", now == null || up == null ? "Od země nahoru" : `U země ${gr(now)}, ve ${refT()} ${gr(up)}`, 'tprof', `<p class="s ld">ICON v °C, výška nad zemí</p>${chips}<div class="tpf"><div class="tpl"><svg viewBox="0 0 100 ${n}" preserveAspectRatio="none" aria-hidden="true">${lo < 0 && hi > 0 ? `<path class="n" d="M${pc(0)} 0V${n}"/>` : ''}<path d="M${P.map(([t, i]) => `${pc(t)} ${i + .5}`).join('L')}"/></svg>${lo < 0 && hi > 0 ? `<s style="left:${pc(0)}%">0°</s>` : ''}</div>${tab.map(([z, c]) => `<div class="tpr"><span>${name(z)}</span><div>${c[k] == null ? '' : `<i${c[k] < 0 ? ' class="f"' : ''} style="left:${pc(c[k])}%"></i>`}</div><b>${c[k] == null ? '–' : gr(c[k])}</b></div>`).join('')}</div>
${inv ? `<p class="sj"><b>Inverze v ${hr(T)} h:</b> ${inv.from ? `Od ${hgt(inv.from)} do ${hgt(inv.to)}` : `Od země do ${hgt(inv.to)}`} se otepluje místo ochlazení.</p>` : ''}<details class="tab"><summary>Všechny hodiny v tabulce</summary><div class="sc"><table class="m"><tr><th>Čas</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${name(z)}</th>${c.map(t => `<td class="tn">${t == null ? '–' : gr(t)}</td>`).join('')}</tr>`).join('')}</table></div></details>`);
}
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = hrs(d.rows.length, "Zvolit čas", d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.show}"></i>${hr(r.T)}</button>`).join(''));
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${hgt(z)}</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? wv(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${wl(v)}</s></u>`).join('');
  const full = `<details class="tab"><summary>Všechny hodiny v tabulce</summary><div class="sc"><table class="m"><tr><th>Čas</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${hgt(z)}</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${wv(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [["Trim zavřený", VA], ["Trim otevřený", VS]] : [["Rychlost", VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => wv(v).replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${hgt(z)}</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${wv(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? "Proti větru nepostupuješ" : !VS ? `Proti větru alespoň ${wv(slow[0])} km/h` : slow[0] <= 0 ? "Proti větru jen s otevřenými trimy" : `Proti větru ${wv(slow[0])} až ${wv(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', "Vítr ve výškách", `Nejvýše ${wv(Math.max(...shown(d).map(r => r.alt)))} km/h do ${refT()}`, 'air', `<p class="s ld">ICON v km/h, výška nad zemí</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>do ${wl(LIM.alt[0])}</span><span><i class="f1"></i>do ${wl(LIM.alt[1])}</span><span><i class="f2"></i>nad ${wl(LIM.alt[1])}</span><span>Pro ${hgt(10)} platí tvoje limity větru u země (${LIM.ground.map(wl).join(" a ")}).</span><span>Šipka ukazuje, kam vítr fouká.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Střih větru v ${hr(T)} h:</b> u země ${wv(d.rows[k].gi)} km/h, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}${tempProf(d, T, k, chips)}
${sp ? fold('tempo', 'speed', `Rychlost v ${hr(T)} h`, slowT, 'tempo', `<p class="s ld">km/h nad zemí, při ${wv(VA)}${VS ? " (trimy zavřené) a " + wv(VS) + " (trimy otevřené)" : ''} km/h vlastní rychlosti</p><div class="sp spk"><div><span></span><span></span><b>proti</b><em>po</em></div></div>${sp}<p class="s">Proti větru: zelená od ${wl(20)}, žlutá od ${wl(10)}, pod tím červená. Při 0 nebo méně už nepostupuješ.</p>`) : ''}</div>`;
}
// ---- Reichweite hin und zurück
const dur = h => { const m = Math.floor(h * 12 + 1e-6) * 5; return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`; };
const far = km => WU === 'kn' ? Math.floor(km / 1.852) + ' NM' : Math.floor(km) + ' km';
const motorsAll = () => { // frühere Testfassung: ein einzelner Motor in motor
  const L = store.get('motors'), o = store.get('motor'), A = Array.isArray(L) ? L : o ? [{ ...o, id: 1 }] : [];
  return A.filter(m => m && m.id > 0 && m.tank > 0 && m.use > 0 && m.res >= 0 && m.res < 100).map((m, i) => ({ ...m, name: String(m.name || (i ? `Motor ${m.id}` : "Můj motor")) }));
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
  area = null; const m = motor(), box = (sub, body) => fold('weit', 'range', `Dolet od ${hr(T)} h`, sub, 'weit', (m ? zeit : '') + body);
  if (!m) return box("Jak daleko doletím a vrátím se?", "<p class=\"s ld\">K tomu aplikace potřebuje palivo v nádrži a tvou spotřebu.</p><button class=\"btn\" data-mot>Zadat motor</button>");
  if (!d.wins.length) return box("V tento den není letové okno", "<p class=\"s ld\">Dolet se ukazuje jen pro hodiny, kdy můžeš letět.</p>");
  const p = plan(d, T); if (!p) return box("Tato hodina není letová", "<p class=\"s ld\">Dolet se ukazuje jen pro hodiny, kdy můžeš letět.</p>");
  if (p.short) return box("Málo času nebo paliva na přelet", '');
  if (p.back < 10) return box("Příliš silný vítr na přelet", `<p class="s ld"><b class="t2">Proti větru ti zbývá jen ${wv(Math.max(0, p.back))} km/h.</b> Zůstaň u plochy, cesta domů není jistá.</p>`);
  const note = [...(motorsAll().length > 1 ? [esc(p.m.name)] : []), ...(p.est ? ["odhad"] : [])];
  area = p; const c = (n, v, e, l) => `<div><span>${n}</span><small>Otočit se po</small><b>${v}</b><em class="t${l}">${e}</em></div>`;
  return box(`Tam i zpět do vzdálenosti ${far(p.x.r(0))}`, `<div class="kx kr">${c("Nejdřív proti větru", dur(p.x.head), "Lepší", 0)}${c("Nejdřív po větru", dur(p.x.tail), p.back < 20 ? "Dlouhý návrat" : "Otočit se brzy", 1)}</div><p class="s">Otoč se, jakmile uplyne čas <b>nebo</b> dosáhneš vzdálenosti, podle toho, co nastane dřív.</p>
<div id="rk"><div id="rm" role="img" aria-label="Mapa s doletem"></div>${GK('r')}${p.W >= 1 && p.dir != null ? `<div class="rw">${arrow(p.dir)}<span>${dirN(p.dir)} ${wv(p.W)} km/h</span></div>` : ''}</div>
<div class="kv"><div><span>Nejdelší doba letu</span><b>${dur(p.t)}</b></div><div><span>Přistát nejpozději</span><b>${hm(p.start + Math.floor(p.t * 12 + 1e-6) * 5 * MIN)}</b></div><div><span>Ve směru větru</span><b>${far(p.x.r(0))}</b></div><div><span>Napříč větrem</span><b>${far(p.x.r(Math.PI / 2))}</b></div></div>
<p class="s">${p.byWin ? `Omezeno letovým oknem do ${hm(p.end)}, palivo by vydrželo déle.` : `Omezeno palivem, ${p.m.res} % rezervy zůstává v nádrži.`} Počítáno s vlastní rychlostí ${wv(p.V)} km/h (${esc(wingNow().name)}) a ${lit(p.use)} litry za hodinu${note.length ? ` (${note.join(', ')})` : ''}.</p>${p.est ? "<p class=\"s\">Změř spotřebu s otevřeným trimem a zadej ji v nastavení, dolet pak bude přesnější.</p>" : ''}<p class="s"><b>Palivo a dolet bez záruky.</b> Ve vzduchu rozhoduje stav paliva, hodinky a GPS. Vzdušný prostor, terén a přistávací plochy si ověř sám.</p>`);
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
      try { const j = JSON.parse(await net(withPlace(p, null, () => modelUrl(m)))); if (!j.hourly || !j.hourly.time) throw Error("žádná data"); got.models[m] = { elevation: j.elevation, hourly: j.hourly }; got.tz = got.tz || j.timezone; } catch { got.failed.push(m); }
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
const BAD = { gust: "příliš nárazové", spread: "příliš nárazové", ground: "příliš silný přízemní vítr", alt: "příliš silný výškový vítr", storm: "nebezpečí bouřek", rain: "Déšť", vis: "mlha nebo špatná dohlednost" };
let zEv = new Map(); // ausgewertetes Wetter je Ort, gilt nur für ein Zeichnen
function trips(d) { // alle Startzeiten eines Tages durchrechnen
  const o = trimO(), V = o ? VS : VA, m = motor(), use = m && (o ? useO(m) : m.use), hrT = t => Math.floor(t / H) * H, mem = new Map(), P = [place, ...zPts()], last1 = P.length - 1, seq = zSeq(), from = zN(), ret = !seq[seq.length - 1], simple = !stops.length && !from;
  const D = P.map((p, i) => { // je Ort: Wind, Stundenwerte und Zeitverschiebung
    const g = i ? zGet(p) : raw, [E, n] = i ? zEv.get(g) || withPlace(p, g.tz, () => [evaluate(g, nowL(), LIM), nowL()]) : [null, nowL()], A = g.models.icon_seamless; if (i) zEv.set(g, [E, n]);
    return { g, A, day: i ? E.find(x => x.day === d.day) : d, sh: Math.round((n - nowL()) / (15 * MIN)) * 15 * MIN, ix: new Map(A.hourly.time.map((t, k) => [parseT(t), k])), wo: i ? i === last1 ? "V cíli" : esc(p.name) : "Na startu", name: esc(p.name),
      k: i ? i === last1 ? zSt() ? zTk() ? 2 : 1 : 0 : p.k : 0, l: i ? i === last1 ? zTk() : p.l : 0, p: i ? i === last1 ? zSt() : p.k ? p.p : 0 : 0 };
  });
  const prof = (s, t, z) => { const T = hrT(t + D[s].sh), q = Math.round(z / 25) * 25 || 10, k = `${s}|${T}|${q}`; if (!mem.has(k)) { const i = D[s].ix.get(T); mem.set(k, i == null ? null : profile(D[s].A.hourly, i, D[s].A.elevation ?? 140, q)); } return mem.get(k); };
  const row = (s, t) => D[s].day && D[s].day.rows.find(r => r.T === hrT(t + D[s].sh)), G = seq.slice(1).map((b, i) => ({ a: seq[i], b, km: distKm(P[seq[i]], P[b]), crs: course(P[seq[i]], P[b]), end: i === seq.length - 2 }));
  const bad = (r, wo) => { const k = r && Object.keys(BAD).find(k => r.probs[k] && r.probs[k][0] === 2); return k && `${wo}: ${BAD[k]}`; }, part = D.some(({ g }, i) => (i || own) && (g.mosErr || g.failed.some(k => USE.includes(k))));
  return d.rows.map(r0w => {
    const start = Math.max(r0w.T, d.k === 0 ? nowL() : 0), at = h => start + h * H;
    const O = { V, lo: zLo(), hi: Math.max(zHi(), zLo()), lim: LIM.alt, legs: G.map(g => ({ km: g.km, crs: g.crs, land: !g.end && D[g.b].k > 0, stop: D[g.b].p, wind: (f, h, z) => mixW(prof(g.a, at(h), z), prof(g.b, at(h), z), f) })) }, x = route(O);
    const R = { T: r0w.T, start, x, V, use, m, simple, ret, from, G, D, fill: [], lvl: [] }, say = (l, t, s = '') => Object.assign(R, { l, t, s }); if (!x) return say(3, "Žádná data pro tento čas");
    R.arr = x.legs.map((l, i) => l.best && { t: at(l.t1), row: row(G[i].b, at(l.t1)) });
    if (m) { // Tankinhalt von Abschnitt zu Abschnitt, die Reserve bleibt immer drin
      const res = m.tank * m.res / 100, add = (v, l) => l === VOLL ? m.tank - v : Math.min(l, m.tank - v); let v = from ? Math.min(m.tank, +zab.r || 0) : Math.min(m.tank, zT0()); if (from) v += add(v, zab.l);
      for (const [i, l] of x.legs.entries()) {
        if (!l.best) break; const b = D[G[i].b], v0 = v; v -= l.best.t * use; R.lvl.push({ v0, v1: v }); if (v < res) { R.short = `Do ${b.name} chybí asi ${up1(res - v)} litru. Rezerva je už odečtená.`; break; }
        if (b.k === 2 && !G[i].end) { const l = add(v, b.l); v += l; R.fill.push({ i, l, v, cap: b.l !== VOLL && l < b.l }); }
      }
      if (x.bad == null) { if (!R.short) R.rest = v;
        R.turn = () => { const P2 = (i, f) => { const a = P[G[i].a], b = P[G[i].b]; return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }; }, u = turnBack({ ...O, x, use, res, fuel: G.map((_, i) => (R.lvl[i] || { v0: 0 }).v0), end: (d.end - start) / H, hw: (h, z) => prof(0, at(h), z), pos: (i, f) => { const p = P2(i, f); return { km: distKm(p, place), crs: course(p, place) }; } }); return u && (u.t == null ? u : { ...u, ...P2(u.i, u.f), T: at(u.t) }); };
      }
    }
    if (x.bad == null) { R.home = at(x.all); R.fuel = m ? x.air * use : null; } // auch für rote Flüge, die Übersicht zeigt beides
    if (!from && r0w.L === 2) return say(2, bad(r0w, "Na startu") || "Při startu nelze letět");
    if (x.bad != null) return say(2, "Příliš větru na tuto trasu", !simple ? `Do ${D[G[x.bad].b].name} to nejde v žádné povolené výšce.` : x.bad ? "Cesta zpět nejde v žádné povolené výšce." : "Cesta tam nejde v žádné povolené výšce.");
    const E = D[G[G.length - 1].b]; if (!E.day) return say(3, `${E.wo}: chybí data o počasí`, "Bez těchto hodnot není Ano.");
    const end = E.day.end - E.sh; if (!(R.home <= end)) return ret ? say(2, "Návrat příliš pozdě", `Návrat až v ${hm(volle(R.home))}, dost světla je jen do ${hm(end)}.`) : say(2, "Příliš pozdě v cíli", `Přílet až v ${hm(volle(R.home))}, dost světla je jen do ${hm(end)}.`);
    let lv = 0; const hint = new Set();
    for (const [i, l] of x.legs.entries()) for (let t = hrT(at(l.t0)); t < at(l.off); t += H) for (const s of t < at(l.t1) ? [G[i].b, G[i].a] : [G[i].b]) { // beide Orte während des Flugs, bei einer Pause nur dieser Ort
      const r = row(s, t), wo = D[s].wo; if (!r) return say(3, `${wo}: chybí data o počasí`, "Bez těchto hodnot není Ano.");
      if (r.L === 2) return say(2, bad(r, wo) || "Cestou nelze letět", `V ${hr(t)} h, když jsi na cestě.`); lv = Math.max(lv, r.L);
    }
    if (R.short) return say(2, "Palivo nestačí", R.short);
    if (lv) hint.add("Některé hodnoty jsou hraniční."); if (Math.max(...x.legs.map(l => l.best.mx)) > LIM.alt[0]) { lv = 1; hint.add("Výškový vítr na tvém limitu."); }
    if (!from && wrongDir(r0w, place.dirs)) { lv = 1; hint.add("Vítr nevyhovuje tvému místu startu."); } if (part) { lv = 1; hint.add("Cestou chybí část modelů počasí."); }
    return say(lv, lv ? "Možná" : !m ? "Počasí a vítr vyhovují" : ret && !from ? "Tam i zpět to vyjde" : "Let vyjde", [ret ? `Start ${hm(volle(start))}, zpět v ${hm(volle(R.home))}.` : `Start ${hm(volle(start))}, přílet v ${hm(volle(R.home))}.`, ...hint].join(' '));
  });
}
const dn1 = v => de(Math.floor(v * 10 + 1e-6) / 10), litN = v => v === VOLL ? "plná" : `${v} litru`, litD = v => v === VOLL ? "plná nádrž" : `přidat ${v} l`; // Rest immer abrunden
const zBest = X => X && X.filter(y => y.l < 2).sort((a, b) => a.l - b.l || a.x.all - b.x.all)[0], durN = v => v ? v < 1 ? `${v * 60} min` : `${v} h` : "žádná";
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
  zline = null; const box = (sub, b) => `<section id="zi">${head('flag', ziel ? "Tvůj let" : "Start a cíl", sub, 'ziel')}${b}</section>`, near = (store.get('places') || []).map((p, i) => [p, i]).filter(([p]) => !samePlace(p, place) && !(ziel && samePlace(p, ziel)));
  const pickB = `<div class="zg">${near.slice(0, 4).map(([p, i]) => `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('')}</div>`;
  if (!ziel) return box("Doletím tam a zase zpět?", `${zalt ? "<div class=\"nrb\" role=\"status\"><span>Stará trasa je smazaná.</span><button data-zy>Zpět</button></div>" : ''}${SR}<button class="btn mb" data-zw>Vybrat cíl</button>${near.length ? pickB : ''}${RX()}`);
  const opt = (id, A, v, f, l) => `<select id="${id}"${l ? ` aria-label="${l}"` : ''}>${A.map(a => `<option value="${a}"${a === v ? ' selected' : ''}>${f(a)}</option>`).join('')}</select>`, tab = (k, t, c = '') => `<details class="tab${c}" data-zd="${k}"${zopen[k] || (k === 'p' && (zFar() || zNear())) ? ' open' : ''}><summary>${t}</summary>`;
  const sel = (id, t, s, A, v, f) => `<label class="sw"><span><b>${t}</b><small>${s}</small></span>${opt(id, A, v, f)}</label>`, n = zN(), Zp = zZ(), M = motor(), heim = zHeim();
  const ort = n ? `<div class="zj"><b>Jsi v: ${esc(zP(zFull()[n]).name)}</b><p class="s">Plán teď platí odtud.</p>${M ? sel('zr', "Zbytek v nádrži", "odečteno po přistání", [...new Set([...Array(Math.floor(M.tank * 2) + 1).keys()].map(i => i / 2).concat(zab.r))].sort((a, b) => a - b), zab.r, v => `${lit(v)} litru`) + sel('zg', "Dotankováno", "tolik bylo doplněno", [0, ...ZLI, VOLL], zab.l, v => v ? litD(v) : 'nichts') : ''}<div class="zg">${zFull().length - n > 2 || zFull()[zFull().length - 1] ? `<button class="btn g" data-zh>${heim ? "Přece jen dál do cíle" : "Přímo domů"}</button>` : ''}<button class="btn g" data-zj>Plánovat od začátku</button></div></div>` : '';
  const add = n < Zp && !heim && stops.length < ZMAX ? "<button class=\"btn g\" data-za>Přidat mezicíl</button>" : '';
  const rows = !stops.length || heim ? '' : `${stops.map((p, i) => i < n ? `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b><small>hotovo</small></div>` : `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b>${i > n ? `<button class="ib" data-zu="${i}" aria-label="Letět tam dříve">${UP}</button>` : ''}<button class="ib" data-zn="${i}" aria-label="Odebrat mezicíl">${XX}</button><div>${opt('zk' + i, [0, 1, 2], p.k, k => ["jen přeletět", "přistát", "přistát a tankovat"][k], "Co tam uděláš?")}${p.k === 2 ? opt('zl' + i, [...ZLI, VOLL], p.l, litD, "Kolik natankovat?") : ''}${p.k ? opt('zq' + i, ZST.slice(1), p.p, v => `${durN(v)} pauza`, "Pauza") : ''}</div></div>`).join('')}<p class="s">Zda tam smíš přistát a dostaneš palivo, si ověř.</p>`, way = rows && `${tab('p', "Mezicíle")}${rows}</details>`;
  const km = distKm(place, ziel), sub = stops.length || n ? `${esc(ziel.name)}, celkem ${kmT(zKm().reduce((a, b) => a + b, 0))}` : `${esc(ziel.name)}, ${kmT(km)} ${dirN(course(place, ziel))}`, btns = ort + (XP() ? way : '') + (XP() && km >= 1 && km <= 200 ? add : '') + RX();
  if (km < 1) return box(sub, `<p class="s ld">Cíl je hned u tvého místa startu. Vyber jiný.</p>${btns}`); if (km > 200) return box(sub, `<p class="s ld">Cíl je příliš daleko. Vyber nějaký v okruhu 200 km.</p>${btns}`);
  if (zFar()) return box(sub, `<p class="s ld">Mezicíl je příliš daleko. Vyber nějaký v okruhu 200 km.</p>${btns}`); if (zNear()) return box(sub, `<p class="s ld">Dva body po sobě jsou téměř na stejném místě. Změň pořadí nebo odeber mezicíl.</p>${btns}`);
  if (zErr() && !zjob) return box(sub, `<p class="s ld">Počasí pro ${esc(zErr().name)} se nepodařilo načíst.</p><button class="btn" data-zr>Zkusit znovu</button>${btns}`);
  if (!X) return box(sub, `<p class="s ld">Načítá se počasí na cestě …</p>${btns}`);
  const r = X.find(x => x.T === T) || X[0], x = r.x, m = r.m; zline = r;
  const kv = (n, z, v) => `<div><span><b>${n}</b> ${z}</span><b>${v}</b></div>`, lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2;
  const nm = i => r.simple ? i ? "Zpět" : "Tam" : `do ${r.D[r.G[i].b].name}`, done = x && x.bad == null, seen = new Set(), wind = x ? x.legs.map((l, i) => { const b = r.G[i].b, a = r.arr && r.arr[i]; if (!b || seen.has(b) || !a || !a.row) return ''; seen.add(b); const q = a.row;
    return `<div class="zk">${b === zPts().length ? `V cíli v ${hm(volle(a.t))}` : `${b + 1}. ${r.D[b].name}, ${hm(volle(a.t))}`}</div><div class="kpi">${[['g', "Zem", 'ground'], ['gu', "Nárazy", 'gust'], ['alt', "Ve výšce", 'alt']].map(([f, n, k]) => `<div><span>${n}</span><b>${wv(q[f])}</b><em class="t${lv(q[f], k)}">${["Dobré", "Hranice", "Příliš"][lv(q[f], k)]}</em></div>`).join('')}</div>`; }).join('') : '';
  const kp = wind ? `<h3>${r.simple ? "Vítr v cíli" : "Vítr na místech"}</h3><p class="s ld">V km/h. Výškový vítr je zde nejsilnější vítr od země do ${refT()}, ne ten v tvé nejlepší výšce. Ten najdeš pod „Nejlepší výška“.</p>${wind}` : '';
  const zeile = (t, i, n, ...a) => `<div><b>${t}</b><span data-n="${i + 1}"><b>${n}</b>${a.filter(Boolean).map(b => `<small>${b}</small>`).join('')}</span></div>`; // Ablauf mit Zwischenzielen: Uhrzeit, Ort, was dort passiert
  const fz = i => { const f = r.fill.find(f => f.i === i); return f ? `dotankovat ${de(Math.floor(f.l * 10 + 1e-6) / 10)} litru, potom ${dn1(f.v)} v nádrži${f.cap ? ". Víc se nevejde" : ''}` : ''; };
  const an = i => i < 0 ? volle(r.start) : volle(r.arr[i].t), pz = i => i < 0 || r.G[i].end || !r.D[r.G[i].b].k ? 0 : r.D[r.G[i].b].p * H; // angezeigte Minuten, damit jede Zeile aufgeht
  const plan = done && !r.simple ? `<div class="zr">${zeile(hm(an(-1)), r.G[0].a, r.D[r.G[0].a].name, 'Start')}${x.legs.map((l, i) => { const D = r.D[r.G[i].b], p = !r.G[i].end && D.k ? durN(D.p) : ''; return zeile(hm(an(i)), r.G[i].b, D.name, r.G[i].b === Zp && "Cíl", `${kmT(r.G[i].km)} ve ${hgt(l.best.z)}, doba letu ${mins((an(i) - an(i - 1) - pz(i - 1)) / H)}`, p && `${p} pauza`, fz(i) || (D.k === 2 && !r.G[i].end && !m ? "Tankování" : '')); }).join('')}</div>` : '';
  const u = XP() && done && r.turn && (zRw() !== 2 || zHeim()) ? r.turn() : null, /* nur hin: kein Umkehrpunkt */ um = !u ? '' : u.all ? kv("Návrat", "s tvou rezervou", "vždy možný") : u.t > 0 ? kv("Bod návratu", `nejpozději ${hm(volle(u.T))}`, `po ${kmT(u.km)}`) : kv("Návrat", u.why === 'dark' ? "před setměním" : u.why === 'wind' ? "při tomto větru" : "s tvou rezervou", "není možné"); r.u = u;
  const nx = XP() && d.k === 0 ? r.G.findIndex(g => !g.end && r.D[g.b].k > 0) : -1, nb = nx >= 0 && r.D[r.G[nx].b], land = nb ? `<button class="btn g mb" data-ga="${n + nx + 1}" data-gr="${m && r.lvl[nx] ? Math.max(0, Math.floor(r.lvl[nx].v1 * 2) / 2) : 0}" data-gl="${nb.k === 2 ? nb.l : 0}">Přistáno: ${nb.name}</button>` : '';
  const legs = done ? `${plan}<div class="kv">${r.simple ? x.legs.map((l, i) => kv(nm(i), `ve ${hgt(l.best.z)}`, mins(l.best.t))).join('') : ''}${m && XP() ? kv("Palivo", `při ${lit(r.use)} litru za hodinu`, `${up1(r.fuel)} litru`) : ''}${r.simple && fz(0) ? `<div><span><b>V cíli</b> ${fz(0)}</span></div>` : ''}${m && r.rest != null ? kv("Zbytek v nádrži", "po přistání", `${dn1(r.rest)} litru`) : ''}${um}</div>${m ? '' : "<p class=\"s\">Pro palivo aplikace potřebuje tvůj motor.</p><button class=\"btn g mb\" data-mot>Zadat motor</button>"}` : '';
  const anders = XP() ? [] : [zLo() !== 300 && `Ne níž než ${hgt(zLo())}`, zHi() !== 1000 && `Ne výš než ${hgt(zHi())}`, r.simple && r.ret && zSt() && `${durN(zSt())} pauza v cíli`].filter(Boolean); // unter Erweitert verstellt, gilt auch bei Einfach
  const t0 = m && !n ? sel('zt0', "Palivo při startu", "tolik je v nádrži", [...ZLI.filter(v => v < m.tank), VOLL], zT0() < m.tank ? zT0() : VOLL, litN) : '';
  const hoch = (n, w) => { const mx = Math.max(...w.list.map(l => l.t || 0)); return `<div class="zt"><b>${n}</b><span>${w.best ? `nejlépe ${hgt(w.best.z)}` : "není možné"}</span></div>${w.list.slice().reverse().map(l => `<div class="zh${l === w.best ? ' on' : ''}"><span>${hgt(l.z)}</span><div class="tk"><i style="width:${l.t ? Math.max(4, l.t / mx * 100).toFixed(0) : 0}%"></i><em>až ${wv(l.mx)} km/h</em></div><span>${l.t ? mins(l.t) : "příliš"}</span></div>`).join('')}`; };
  const H2 = x ? `<h3>Nejlepší výška</h3>${x.save != null && x.save * 60 >= 2 ? `<p class="s ld">${mins(x.save)} rychleji než vše ve ${hgt(zLo())}.</p>` : ''}${x.legs.map((l, i) => hoch(nm(i), l)).join('')}<p class="s">Krátký pruh znamená rychle. V pruhu je nejsilnější vítr na cestě včetně stoupání.</p>` : '';
  const g = zBest(X), bar = (n, f) => `<div class="zk">${n}</div><div class="tl">${d.rows.map((w, i) => `<div><i class="${f(w, i)}"></i>${hr(w.T)}</div>`).join('')}</div>`;
  const Z = `<h3>Nejlepší čas startu</h3><p class="s ld">${g ? `Nejlépe start v ${hr(g.T)} h, na cestě ${mins(g.x.all)}.` : "V tento den nevyhovuje žádný čas startu."}</p>${bar(r.simple && r.ret ? "Tam i zpět" : "Tvůj let", (w, i) => ZC[X[i].l])}${bar("Jen tvé místo", w => w.show)}<p class="s">Zelená vyhovuje, oranžová je hraniční, červená nejde. Šedá znamená příliš krátké letové okno nebo chybějící data.</p>`;
  const ges = done ? x.legs.reduce((a, l, i) => a + (r.simple ? Math.round(l.best.t * 60) / 60 : (an(i) - an(i - 1) - pz(i - 1)) / H), 0) : 0; // Summe der gezeigten Zeiten
  const kurz = done ? `<div class="zu4">${[[kmT(zKm().reduce((a, b) => a + b, 0)), "Trasa"], [mins(ges), "Doba letu"], m && [`${up1(r.fuel)} litru`, "Palivo"], [hm(volle(r.home)), r.ret ? "Zpět" : "Přílet"]].filter(Boolean).map(([v, t]) => `<div><b>${v}</b><small>${t}</small></div>`).join('')}</div>` : '';
  return box(done && !r.simple ? esc(ziel.name) : sub, `${ort}<div class="zv t${r.l === 3 ? 1 : r.l}"><b>${r.t}</b>${r.s}${d.sure ? ` Zbývá dní: ${d.k}, je to jen ${d.sure}.` : ''}</div>${g && r.l === 2 && g !== r ? `<button class="btn mb" data-rh="${g.T}">Lepší: start v ${hr(g.T)} h</button>` : ''}${kurz}<div class="gw"><div id="zm" role="img" aria-label="Mapa se startem a cílem"></div>${GK('z')}</div>${u && u.t > 0 ? `<p class="s zl"><b>↩</b> <span>Nejpozději tady to otoč a leť rovnou domů.</span> <span>${u.why === 'dark' ? "Potom už bude příliš tma." : u.why === 'wind' ? "Potom je vítr příliš silný." : "Potom nebude stačit palivo."}</span></p>` : ''}${legs}${land}${t0}${!XP() && zHat() && (zHat().s || []).length ? "<p class=\"s\"><b>Spočítáno bez tvých mezicílů.</b> V „Rozšířené“ stále jsou.</p>" : ''}${anders.length ? `<p class="s"><b>Tvoje nastavení:</b> ${anders.join(', ')}</p>` : ''}${XP() ? `${add}${way}${tab('k', "Vítr a výška", ' zs')}${Z}${kp}${H2}</details>${tab('s', "Upravit let")}${sel('zlo', "Ne níž než", "nad zemí, pro celý let", ZLO, zLo(), hgt)}${sel('zhi', "Ne výš než", "Vzdušný prostor si ověř", ZHI, zHi(), hgt)}${n > Zp || heim || !stops.length || zRw() === 2 ? '' : sel('zrw', "Cesta zpět", "z cíle na tvé místo startu", [0, 1], zRw(), v => ["přímo zpět", "přes mezicíle"][v])}${r.ret && n < Zp ? sel('zst', "Pauza v cíli", "s přistáním a novým startem", ZST, zSt(), durN) + (zSt() ? sel('ztk', "Tankování v cíli", "tolik tam doplníš", [0, ...ZLI, VOLL], zTk(), v => v ? litD(v) : "ne") : '') : ''}</details>` : ''}
<p class="s"><b>Beta, výpočet bez záruky.</b> Záložka Let je nová a zatím málo vyzkoušená. Vítr, doba letu a spotřeba mohou být jiné, než je spočítáno. Ve vzduchu platí ukazatel paliva, hodinky a GPS.</p><p class="s"><b>Nad obcemi nejméně 300 m nad nejvyšší překážkou.</b> Aplikace nezná vzdušný prostor, překážky ani povolení k přistání.</p>${(b => XP() ? RT(b) : b)(`<button class="btn g" id="zf"${r.l < 2 ? '' : ' disabled'}>Sdílet let</button>`)}`);
}
const zopen = { p: false, k: false, s: false }; document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.zd; if (k) zopen[k] = e.target.open; }, true);
function flugDraw() {
  document.querySelectorAll('[data-xp]').forEach(b => b.setAttribute('aria-pressed', XP() === (b.dataset.xp === '1')));
  const el = $('#fl'), d = view; if (ziel) zalt = null; area = null; zline = null; if (own) zload();
  const SR = `<button class="stb" data-zs><small>Start</small><b>${esc(place.name)}</b><em>Upravit</em></button>`, msg = (t, s = SR) => `<section class="ld1"><p class="s ld">${t}</p>${s}</section>`;
  if (own && (!raw || !d)) { el.innerHTML = ul(zjob ? msg(`Načítá se počasí pro ${esc(place.name)} …`) : msg(`Počasí pro ${esc(place.name)} se nepodařilo načíst.`, `<button class="btn mb" data-zr>Zkusit znovu</button>${SR}${RX()}`)); reachMap(); return; }
  if (fresh || !raw || !d) { el.innerHTML = fresh ? msg(XP() ? "Nejdřív vyber místo startu, nebo načti trasu." : "Nejdřív vyber místo startu.", `<button class="btn" data-zs>Vybrat místo startu</button>${RX()}`) : msg("Jakmile budou aktuální data, můžeš si tu naplánovat let.", SR + RX()); reachMap(); return; }
  const old = (clock() - raw.at) / H > 6, weg = page === 'f' && ziel && !zNear() && !zFar(), ok = weg && zReady(), dv = new Map(); let X = null; zEv = new Map();
  if (weg && !old) for (const x of last) { // Urteil je Tag für die ganze Route
    if (!x.rows.length || x.v === 'VORBEI') { dv.set(x, x.v); continue; }
    let Y = null; if (ok) try { view = x; Y = trips(x); } catch (e) { zGet(ziel).err = true; } finally { view = d; } if (x === d) X = Y;
    dv.set(x, !Y ? zErr() ? '?' : '…' : Y.some(y => !y.l) ? 'JA' : Y.some(y => y.l === 1) ? 'VIELLEICHT' : Y.every(y => y.l === 3) ? '?' : 'NEIN');
  }
  const V = x => dv.has(x) ? dv.get(x) : x.v, days = `<div class="days">${last.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Dnes"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${/[?…]/.test(V(x)) ? 'x' : V(x)}">${{ JA: "Ano", VIELLEICHT: "Možná", NEIN: "Ne", VORBEI: "Už ne", '?': '?', '…': '…' }[V(x)]}</span></button>`).join('')}</div><p class="s dz">${weg ? "Ano či ne zde platí pro celou tvou trasu." : "Ano či ne zde platí pro tvé startoviště."}</p>`;
  if (old) { el.innerHTML = days + "<div class=\"warn old\">Data o počasí jsou na plánování letu příliš stará. Načti je znovu.</div>"; reachMap(); return; }
  if (!d.rows.length || d.v === 'VORBEI') { el.innerHTML = days + msg("Pro tento den nejsou žádné hodiny k plánování. Vyber jiný den."); reachMap(); return; }
  const g = zBest(X), T = d.rows.some(r => r.T === hour) ? hour : zN() ? d.rows[0].T : g ? g.T : bestHour(d);
  const chips = hrs(d.rows.length, "Zvolit čas startu", d.rows.map((r, i) => `<button data-rh="${r.T}" aria-pressed="${r.T === T}"><i class="${X ? ZC[X[i].l] : r.show}"></i>${hr(r.T)}</button>`).join(''));
  const tr = VS ? `<div class="seg" role="group" aria-label="Trim">${[['0', "Trim zavřený", VA], ['1', "Trimy otevřené", VS]].map(([k, n, v]) => `<button data-trim="${k}" aria-pressed="${trimO() === (k === '1')}"><span>${n}</span><small>${wv(v)} km/h</small></button>`).join('')}</div>` : '';
  const ZR = ziel && zN() <= zZ() ? `<button class="stb" data-zw><small>Cíl</small><b>${esc(ziel.name)}</b><em>Upravit</em></button>` : '', wo = `${zN() ? '' : SR}${ZR}${ZR && !zHeim() ? `<div class="seg" role="group" aria-label="Tam i zpět, nebo jen tam?">${[[0, "Tam i zpět"], [2, "Jen tam"]].map(([v, t]) => `<button data-rw="${v}" aria-pressed="${(zRw() === 2) === (v === 2)}"><span>${t}</span></button>`).join('')}</div>` : ''}<button class="btn g" data-zx>Nová trasa</button>`, zeit = chips + tr;
  el.innerHTML = ul(`${days}${ziel ? `<section class="suz">${wo}</section><section>${head('uhr', "Kdy chceš letět?", zN() ? `Z: ${esc(zP(zSeq()[0]).name)}` : '')}${zeit}</section>` : ''}${zielCard(d, X, T, SR)}${XP() ? range2(d, T, ziel ? '' : zeit) : "<button class=\"xm\" data-xp=\"1\"><b>Více v „Rozšířené“:</b> mezicíle, tankování, import tras, dolet</button>"}`); reachMap(); if (ziel && !X) zload();
}
document.addEventListener('change', e => { const k = e.target.id, v = +e.target.value, q = /^z([kql])(\d)$/.exec(k); if (q && stops[q[2]]) { stops[q[2]][{ k: 'k', q: 'p', l: 'l' }[q[1]]] = v; store.set('zstops', stops); } else if (zab && (k === 'zr' || k === 'zg')) { zab[k === 'zr' ? 'r' : 'l'] = v; store.set('zab', zab); } else if (['zlo', 'zhi', 'zst', 'ztk', 'zrw', 'zt0'].includes(k)) store.set(k, v); else return;
  flugDraw(); const n = $('#' + k); if (n) n.focus({ preventScroll: true }); });
const zp0 = p => okZ(p && { lat: +f5(p.lat), lon: +f5(p.lon), name: String(p.name || '').trim().slice(0, 40) || "Moje značka" });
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
const GK = k => `<button class="gk" data-gk="${k}" aria-label="Zvětšit mapu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg></button>`;
const still = el => { const m = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomAnimation: false, fadeAnimation: false, zoomSnap: .25 }); m.attributionControl.setPrefix(''); return m; };
const tiles = m => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© přispěvatelé OpenStreetMap" }).addTo(m);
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
  if (!window.L || (k === 'z' ? !zline : !area) || $('#big').open) return; $('#bh').textContent = k === 'z' ? "Tvoje trasa" : "Dolet"; $('#bt').hidden = !(k === 'z' && zline.u && zline.u.t > 0); if (!$('#bt').hidden) $('#bt').innerHTML = $('#zi .zl').innerHTML; $('#big').showModal();
  if (bmap) bmap.remove(); bmap = L.map('bm', { zoomControl: false, zoomSnap: .25 }); bmap.attributionControl.setPrefix(''); L.control.zoom({ position: 'topright', zoomInTitle: "Přiblížit", zoomOutTitle: "Oddálit" }).addTo(bmap);
  if (k === 'z') zielIn(bmap, [56, 56], true); else weitIn(bmap, [24, 24]);
}
$('#big').addEventListener('close', () => { if (bmap && !$('#big').open) { bmap.remove(); bmap = null; } }); /* das Ereignis kommt verzögert, vielleicht ist die Karte schon wieder offen */ $('#bx').onclick = () => $('#big').close();
// ---- Wer fliegt mit? Fertige Nachricht zum Teilen
INFO.mit = () => {
  const d = view, W = inWin(d), mx = k => wv(Math.max(...W.map(r => r[k]))), best = d.rows.filter(r => r.tier === 'best'), b = best[0] || W[0], D = new Date(d.day), day = dname(d);
  const T = ["🪂 Kdo letí se mnou?", `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}., ${place.name}`, '', d.v === 'JA' ? `Letové: ${when(d)}` : `Možná letové: ${when(d)}`, ...(best.length ? [`Nejlepší: ${spans(best.map(r => r.T))}`] : []), `Země do ${mx('g')}, nárazy do ${mx('gu')}, výškový vítr do ${mx('alt')} km/h${b.dir == null ? '' : `, vítr z ${dirN(b.dir)}`}`, ...(d.sure ? [`Zbývá dní: ${d.k}, je to jen ${d.sure}`] : []), '', "Bez záruky, ověřte si prosím počasí sami.", "Aplikace Flugwetter: https://mariusxyz-blip.github.io/flugwetter/"];
  return ["Kdo letí se mnou?", `<p>Text můžeš před sdílením upravit, třeba doplnit místo setkání.</p><textarea id="mx" rows="11" aria-label="Zpráva">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Sdílet</button></p>`];
};
// ---- Meine Routen: speichern, laden, als Datei teilen und einlesen (GPX, CUP, KMZ)
const RMAX = 10, RS = (d, t, a) => `<button class="btn g" ${a}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19h14M12 ${d ? '15V4M7 9l5-5 5 5' : '4v11M7 10l5 5 5-5'}"/></svg>${t}</button>`;
const RI2 = a => `${RS(0, "Importovat", a)}${rNow() ? RS(1, "Exportovat", 'data-ex') : ''}`, RT = (c = '') => `<div class="zg ri">${c}<button class="btn g" data-rt>Moje trasy</button>${RI2('data-im')}</div>`; 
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
  Q.forEach((p, i) => { if (!p.name) p.name = i ? `Bod ${i + 1}` : 'Start'; }); const z = Q[Q.length - 1];
  const r = okR({ n: g.name || kurzN || z.name, s: Q[0], z, p: Q.slice(1, -1), w, t: z.k ? z.p : 0, l: z.k === 2 ? z.l : 0 }); return r && { r, n: kurz ? n : 0 };
}
const FMT = { gpx: ["GPX (navigační aplikace)", 'application/gpx+xml', gpx], cup: ['CUP (SeeYou, XCSoar)', 'application/octet-stream', cup], kmz: ['KMZ (Google Earth)', 'application/vnd.google-earth.kmz', r => zip('doc.kml', new TextEncoder().encode(kml(r)))] }, rFmt = () => FMT[store.get('rfm')] ? store.get('rfm') : 'gpx';
const rFile = r => (r.n.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || "Trasa") + '.' + rFmt(), rByt = r => { const x = FMT[rFmt()][2](r); return typeof x === 'string' ? new TextEncoder().encode(x) : x; }, rF = r => new File([rByt(r)], rFile(r), { type: FMT[rFmt()][1] }), rTeil = () => native ? !!native.file : !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.' + rFmt(), { type: FMT[rFmt()][1] })] }));
const rNat = (r, s) => native.file(rFile(r), btoa(Array.from(rByt(r), b => String.fromCharCode(b)).join('')), s);
INFO.routen = () => {
  const A = rAll(), c = rNow(), neu = c && !A.some(r => rKey(r) === rKey(c)), form = i => `<label class="rn"><small>Formát souboru</small><select id="rfo">${Object.keys(FMT).map(k => `<option value="${k}"${k === rFmt() ? ' selected' : ''}>${FMT[k][0]}</option>`).join('')}</select></label><div class="rz">${rTeil() ? `<button class="btn g" data-re="${i}">Sdílet</button>` : ''}<button class="btn g" data-rd="${i}">Jako soubor</button>${i === 'c' ? '' : `<button class="btn g" data-rx="${i}">Smazat</button>`}</div>`;
  return ["Moje trasy", `${rtxt ? `<p class="rt" role="status">${rtxt}</p>` : ''}${rweg ? `<div class="pe" role="status"><span>„${esc(rweg.r.n)}“ smazáno</span><button id="ru">Zpět</button></div>` : ''}${rauf === -2 && c ? `<div class="rc"><b>Exportovat „${esc(c.n)}“</b>${form('c')}</div>` : ''}${!neu ? '' : A.length < RMAX ? `<label class="rn"><small>Název aktuální trasy</small><input id="rn" maxlength="40" value="${esc(c.n)}"></label><button class="btn" id="rs" autofocus>Uložit aktuální trasu</button>` : `<p class="s">Všech ${RMAX} míst je obsazeno. Smaž trasu, abys uložil aktuální.</p>`}<div class="zg ri">${RI2('id="ri"')}</div><p class="s rh">Funguje s GPX, CUP, KMZ a KML.</p>`
    + (A.length ? `<div class="rl">${A.map((r, i) => `<div class="rr"><button data-ro="${i}"><b>${esc(r.n)}</b><small>Z: ${esc(r.s.name)}, ${kmT(rPts(r).reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0))}${r.p.length ? `, mezicíle: ${r.p.length}` : ''}</small></button><button class="ib" data-rm="${i}" aria-expanded="${rauf === i}" aria-label="${esc(r.n)}: exportovat, smazat">⋯</button></div>${rauf === i ? form(i) : ''}`).join('')}</div><p class="s">Klepnutím na trasu ji načteš. Přes ⋯ ji můžeš exportovat nebo smazat.</p>` : "<p class=\"s\">Zatím žádná uložená trasa.</p>")
    + `${okO() && !fresh ? `<button class="btn g" id="ro">Místa ze souboru (${okO().P.length})</button>` : ''}<input type="file" id="rf" hidden>`];
};
function rDraw(f) { const y = $('#ib').scrollTop; $('#ib').innerHTML = ul(INFO.routen()[1]); $('#ib').scrollTop = y; const e = f && $(f); if (e) e.focus({ preventScroll: true }); }
// Ortsliste aus einer Datei: Orte in der Reihenfolge antippen, daraus wird eine Route
let owahl = []; const okO = () => { const o = store.get('olist'); return o && Array.isArray(o.P) && o.P.length ? o : null; }, oP = i => { const [name, lat, lon] = okO().P[i]; return zp0({ name, lat, lon }); };
function oRow() {
  const q = ($('#oq') ? $('#oq').value : '').trim().toLowerCase(), A = okO().P.map(([n], i) => ({ n, i, km: distKm(place, oP(i)) })).filter(x => !q || String(x.n).toLowerCase().includes(q)).sort((a, b) => a.km - b.km);
  return A.slice(0, 60).map(x => { const k = owahl.indexOf(x.i); return `<button data-oi="${x.i}" aria-pressed="${k >= 0}"><i>${k >= 0 ? k + 1 : ''}</i><span><b>${esc(oP(x.i).name)}</b><small>${kmT(x.km)} ${dirN(course(place, oP(x.i)))}</small></span></button>`; }).join('') + (A.length > 60 ? "<p class=\"s\">Další místa najdeš vyhledáváním.</p>" : A.length ? '' : "<p class=\"s\">Žádné místo nenalezeno.</p>");
}
const oKm = () => [place, ...owahl.map(oP), place].reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0), oBtn = () => owahl.length ? `Naplánovat trasu, ${kmT(oKm())}` : "Naplánovat trasu";
INFO.oliste = () => { const o = okO(); return ["Místa ze souboru", !o ? "<p>Zatím žádný importovaný seznam. V „Moje trasy“ můžeš načíst soubor s místy.</p>" : `<p><b>${esc(o.n)}</b><br>Klepni až na ${ZMAX + 1} místa v pořadí letu. Poslední je tvůj cíl, potom se vracíš na start.</p>${o.P.length > 12 ? "<input id=\"oq\" type=\"search\" autocomplete=\"off\" placeholder=\"Hledat místo\" aria-label=\"Hledat místo\">" : ''}<div class="ow" id="ow">${oRow()}</div><button class="btn" id="og"${owahl.length ? '' : ' disabled'}>${oBtn()}</button><button class="btn g" id="ox">Odebrat seznam</button>`]; };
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
    store.set('olist', { n: (g.name || "Místa").slice(0, 60), P: g.ort.map(p => [distKm(place, p), p]).sort((a, b) => a[0] - b[0]).slice(0, 500).map(([, p], i) => [(p.name || `Bod ${i + 1}`).slice(0, 40), +f5(p.lat), +f5(p.lon)]) });
    if (fresh) rtxt = "Místa jsou načtena. Nejdřív vyber místo startu."; else { oOpen(); return; }
  } else
  if (!g) rtxt = "V souboru nebyla nalezena žádná trasa. Vyber soubor GPX, CUP, KMZ nebo KML s alespoň dvěma body."; else if (A.some(r => rKey(r) === rKey(g.r))) rtxt = `Tuto trasu už máš uloženou.`; else if (A.length >= RMAX) rtxt = `Všech ${RMAX} míst je obsazeno. Nejdřív smaž nějakou trasu.`;
  else { store.set('routen', [g.r, ...A]); rtxt = `„${esc(g.r.n)}“: importováno.${g.n ? `  Soubor má ${g.n} bodů, převzaty jsou ty nejdůležitější.` : ''}`; }
  if ($('#info').open) rDraw('[data-ro]'); else info('routen');
}
function rLoad(r) {
  $('#info').close(); sSet(r.s, 0);
  zab = null; stops = r.p; ziel = r.z; hour = null; for (const [k, v] of [['zab', null], ['zstops', stops], ['ziel', ziel], ['zrw', r.w], ['zst', r.t], ['ztk', r.l]]) store.set(k, v);
  if (page !== 'f') go('f'); flugDraw(); const z = $('#zi'); if (z) z.scrollIntoView();
}
window.onFile = ok => { rtxt = ok ? "Soubor uložen." : "Bohužel se to nepovedlo."; if ($('#rf')) rDraw(); };
document.addEventListener('click', e => imFlug(() => { const q = s => e.target.closest(s), A = () => rAll(), at = k => { const v = q(`[data-${k}]`).dataset[k]; return v === 'c' ? rNow() : A()[v]; }; let r;
  if (q('[data-rt]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); }
  else if (q('[data-im]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); $('#rf').click(); }
  else if (q('[data-ex]')) { rtxt = ''; rweg = null; rauf = -2; if (q('#ib')) { rDraw('#rfo'); $('#ib').scrollTop = 0; } else info('routen'); } else if (!q('#ib')) return;
  else if (q('#rs')) { const c = rNow(); if (c && A().length < RMAX) { c.n = $('#rn').value.trim() || c.n; store.set('routen', [c, ...A()]); rtxt = `„${esc(c.n)}“: uloženo.`; rweg = null; rauf = -1; } rDraw('[data-ro]'); }
  else if (q('[data-ro]')) { if ((r = at('ro'))) rLoad(r); } else if (q('[data-rm]')) { const i = +q('[data-rm]').dataset.rm; rauf = rauf === i ? -1 : i; rDraw(`[data-rm="${i}"]`); }
  else if (q('[data-rx]')) { const i = +q('[data-rx]').dataset.rx; rweg = { r: A()[i], i }; rauf = -1; rtxt = ''; store.set('routen', A().filter((_, k) => k !== i)); rDraw('#ru'); }
  else if (q('#ru')) { const B = A(); if (rweg && B.length < RMAX) { B.splice(rweg.i, 0, rweg.r); store.set('routen', B); } rweg = null; rDraw('[data-ro]'); }
  else if (q('#ri')) $('#rf').click();
  else if (q('[data-re]')) { r = at('re'); if (native) rNat(r, true); else navigator.share({ files: [rF(r)] }).catch(x => { if (x.name !== 'AbortError') onFile(false); }); }
  else if (q('[data-rd]')) { r = at('rd'); if (native) { if (native.file) rNat(r, false); else onFile(false); return; } const a = document.createElement('a'), u = URL.createObjectURL(rF(r)); a.href = u; a.download = rFile(r); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4); } }));
document.addEventListener('change', e => { if (e.target.id === 'rfo') { store.set('rfm', e.target.value); rDraw("#rfo"); return; } if (e.target.id !== 'rf') return; const f = e.target.files[0]; if (!f) return; if (f.size > 5e6) { rImport(''); return; } const R = new FileReader(); R.onload = () => rImport(new Uint8Array(R.result), f.name); R.onerror = () => rImport(''); R.readAsArrayBuffer(f); });
INFO.flug = () => { // Ablauf des geplanten Flugs verschicken
  const r = zline, d = view, sag = "<p>Pošli průběh spolupilotům nebo rodině. Text můžeš předtím ještě změnit.</p>"; if (!r || !r.x || r.x.bad != null) return ["Sdílet let", sag];
  const D = new Date(d.day), day = dname(d), T = ["🪂 Můj plánovaný let", `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}.`, '', `${hm(volle(r.start))} Start: ${zP(r.G[0].a).name}`, ...r.x.legs.map((l, i) => { const g = r.G[i], p = !g.end && r.D[g.b].k ? durN(r.D[g.b].p) : '', t = hm(volle(r.arr[i].t)), n = zP(g.b).name; return p ? `${t} ${n}, ${p} pauza` : `${t} ${n}`; }), '', `Trasa ${kmT(r.G.reduce((a, g) => a + g.km, 0))}, doba letu ${mins(r.x.air)}`, "Plánované časy, bez záruky.", "Aplikace Flugwetter: https://mariusxyz-blip.github.io/flugwetter/"];
  return ["Sdílet let", `${sag}<textarea id="mx" rows="12" aria-label="Zpráva">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Sdílet</button></p>`];
};
INFO.wer = () => ["Kdo letí se mnou?", `<p>Tlačítko udělá z počasí vybraného dne hotovou zprávu. Můžeš ji ještě upravit a pak poslat do své skupiny, třeba přes WhatsApp.</p><p><b>Tlačítko je šedé:</b> ten den počasí nevyhovuje nebo jsou data o počasí zastaralá. Zvol jiný den nebo načti znovu.</p>`];
INFO.emp = () => { // Nachricht an Freunde
  const T = ["Ahoj! 🪂", '', "Mám skvělou aplikaci pro nás, piloty motorového paraglidingu, a hned si vzpomínám na tebe: Flugwetter ti na první pohled ukáže, jestli a kdy můžeš letět.", '', "Je zdarma, bez reklam a bez registrace, pro Android, iPhone i prohlížeč.", '', "Mrkni na ni:", 'https://mariusxyz-blip.github.io/flugwetter/', '', "Třeba si brzy zase zalétáme spolu. Ať se přistání vždy daří! 😊"];
  return ["Doporučit přátelům", `<p>Díky, že aplikaci doporučuješ! Text můžeš před sdílením ještě upravit.</p><textarea id="mx" rows="13" aria-label="Zpráva">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Sdílet</button></p>`];
};
document.addEventListener('click', e => { // Trimmer umschalten
  const b = e.target.closest('[data-trim]'); if (!b || !view) return; store.set('trim', +b.dataset.trim); again2($('#pf .hrs'), `[data-trim="${b.dataset.trim}"]`, b);
});
document.addEventListener('click', e => {
  if (e.target.closest('#ef')) { info('emp'); return; }
  if (e.target.closest('#mf') && view) { info("po"); return; }
  if (e.target.closest('[data-mot]')) { if (!motorsAll().length) { em = 0; motForm(); } go('e'); $('#mot').scrollIntoView(); $('#motv').focus({ preventScroll: true }); return; }
  if (e.target.id !== 'mg') return; const t = $('#mx').value, copy = () => { $('#mx').select(); $('#mg').textContent = document.execCommand('copy') ? "Zkopírováno, teď vlož do zprávy" : "Podrž prst na textu"; };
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
const wx = r => { const c = r.code; return c === 45 || c === 48 ? ['fog', "Mlha"] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', "Sníh"] : c >= 95 ? ['rain', "Bouřka"] : c >= 51 ? ['rain', "Déšť"] : r.cloud == null ? ['cloud', "bez údaje"] : r.cloud < 25 ? ['sun', "slunečno"] : r.cloud < 75 ? ['part', "částečně oblačno"] : ['cloud', "zataženo"]; };
const GRAY = [['#d3ebfa', '#14384d'], ['#b9d3e2', '#14384d'], ['#9db5c3', '#0f2a3a'], ['#5d7584', '#fff'], ['#435866', '#fff']];
function clouds(d) { // Himmel als Schnittbild: oben hohe, unten tiefe Wolken
  if (!d.rows.length || d.rows.every(r => r.cloud == null)) return '';
  const R = d.rows, mean = R.reduce((a, r) => a + (r.cloud || 0), 0) / R.length, low = Math.max(...R.map(r => r.low || 0));
  const word = mean < 15 ? "Většinou jasná obloha" : mean < 40 ? "Většinou slunečno" : mean < 70 ? "Proměnlivá oblačnost" : mean < 90 ? "Většinou oblačno" : "Téměř stále zataženo";
  const cell = v => {
    if (v == null) return '<td class="tn">–</td>';
    const [b, f] = GRAY[v < 15 ? 0 : v < 40 ? 1 : v < 65 ? 2 : v < 88 ? 3 : 4], k = v < 5 ? 0 : .5 + v * .006; // Wolke wächst mit der Bedeckung
    return `<td style="background:${b};color:${f}"><svg class="cl" viewBox="0 0 34 20" aria-hidden="true">${k ? `<path transform="translate(${(17 - 16.2 * k).toFixed(1)} ${(10 - 11 * k).toFixed(1)}) scale(${k.toFixed(2)})" d="${CL}" fill="#fff"/>` : ''}</svg>${r0(v)}</td>`;
  };
  const row = (n, s, k) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(r => cell(r[k])).join('')}</tr>`;
  return `${fold('wolken', 'cloud', "Oblačnost", `${word}, nízká do ${r0(low)} %`, 'wolken', `<div class="sc"><table class="m sky2"><tr><th>Čas</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
<tr><th scope="row"><b>Počasí</b></th>${R.map(r => { const [k, n] = wx(r); return `<td class="wx"><svg viewBox="0 0 32 32" fill="none" role="img" aria-label="${n}">${WX[k]}</svg></td>`; }).join('')}</tr>
${row("Vysoká", "od 8 km", 'high')}${row("Střední", '3–8 km', 'mid')}${row("Nízká", "do 3 km", 'low')}
<tr><th scope="row"><b>Celkem</b></th>${R.map(r => `<td class="tn"><b>${r0(r.cloud)}</b></td>`).join('')}</tr>
<tr><th scope="row"><b>Základna</b>cca, ${HU}</th>${R.map(r => `<td class="${r.probs.cloud ? 't1' : 'tn'}">${r.base == null || (r.low || 0) < 20 ? '–' : hn(Math.round(r.base / 50) * 50)}</td>`).join('')}</tr></table></div><p class="s">Pokrytí v procentech (ICON). Čím tmavší pole, tím víc oblačnosti. Místní čas.</p>`)}`;
}
// Stationen, die mosmix.de kennt (Stand 12/2026). Andere öffnen dort nur „Keine Station festgelegt“
const MMZ = '06210 06235 06240 06242 06250 06260 06270 06275 06279 06280 06290 06310 06330 06344 06350 06370 06375 06380 06590 06601 06604 06605 06606 06609 06610 06612 06616 06619 06620 06621 06623 06624 06625 06626 06628 06629 06630 06631 06632 06633 06635 06636 06637 06638 06639 06641 06643 06645 06646 06647 06648 06650 06651 06655 06657 06659 06660 06664 06666 06669 06670 06672 06673 06674 06675 06676 06678 06679 06680 06681 06682 06683 06685 06687 06688 06689 06690 06693 06700 06702 06704 06705 06710 06711 06712 06717 06720 06722 06724 06727 06730 06734 06735 06744 06745 06748 06750 06751 06753 06756 06759 06760 06762 06770 06771 06775 06778 06780 06782 06783 06784 06786 06787 06788 06790 06791 06792 06793 06794 06795 06796 06798 06799 06990 10015 10018 10020 10022 10026 10028 10033 10034 10035 10037 10038 10042 10044 10046 10055 10063 10091 10093 10097 10113 10122 10125 10126 10129 10130 10131 10136 10139 10142 10143 10146 10147 10150 10152 10156 10161 10162 10168 10170 10172 10177 10180 10181 10184 10193 10200 10203 10210 10215 10218 10224 10234 10235 10238 10246 10249 10253 10261 10264 10267 10268 10270 10272 10273 10277 10280 10281 10282 10289 10291 10305 10306 10308 10309 10312 10314 10315 10317 10320 10321 10324 10325 10326 10334 10335 10338 10343 10348 10356 10359 10361 10365 10368 10376 10379 10381 10382 10384 10385 10389 10393 10396 10400 10401 10403 10404 10405 10406 10410 10416 10418 10424 10426 10427 10430 10432 10433 10435 10438 10439 10441 10442 10444 10449 10452 10453 10454 10457 10458 10460 10466 10469 10471 10474 10476 10480 10487 10488 10490 10492 10493 10495 10496 10499 10500 10501 10502 10505 10506 10510 10513 10514 10515 10516 10517 10519 10520 10521 10526 10532 10534 10535 10536 10537 10540 10542 10544 10546 10548 10552 10554 10555 10557 10558 10564 10565 10567 10569 10574 10575 10577 10578 10579 10582 10591 10609 10613 10615 10616 10617 10618 10619 10628 10633 10635 10637 10640 10641 10645 10646 10648 10655 10658 10671 10675 10677 10684 10685 10686 10688 10704 10706 10708 10714 10722 10724 10727 10729 10731 10733 10735 10736 10738 10739 10742 10743 10747 10755 10756 10761 10763 10765 10771 10776 10777 10782 10788 10791 10796 10803 10805 10815 10818 10827 10828 10836 10837 10838 10840 10850 10852 10853 10856 10857 10858 10860 10863 10865 10870 10872 10875 10893 10895 10908 10929 10935 10945 10946 10947 10948 10954 10962 10963 10980 10982 11001 11008 11010 11012 11015 11018 11019 11020 11021 11022 11028 11030 11032 11034 11035 11036 11040 11053 11055 11060 11070 11075 11078 11082 11101 11105 11109 11110 11112 11116 11120 11128 11130 11132 11134 11140 11141 11143 11144 11145 11146 11148 11149 11150 11154 11156 11157 11165 11170 11172 11174 11176 11182 11190 11192 11194 11201 11204 11210 11212 11213 11231 11240 11245 11270 11292 11295 11308 11312 11314 11322 11350 11354 11355 11357 11380', MMP = '0004 0006 0009 0012 0013 0016 0017 0018 0019 0020 0021 0022 0023 0025 0026 0027 0028 0029 0030 0031 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0050 0051 0053 0054 0055 0056 0057 0058 0059 0060 0061 0062 0063 0065 0066 0067 0068 0069 0091 0092 0101 0102 0103 0104 0105 0106 0107 0108 0109 0110 0111 0112 0113 0114 0119 0120 0121 0122 0123 0124 0125 0126 0127 0128 0129 0130 0131 0132 0133 0134 0135 0136 0137 0138 0139 0140 0141 0142 0143 0144 0145 0146 0147 0148 0149 0150 0151 0152 0157 0158 0159 0160 0161 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0186 0187 0188 0189 0190 0191 0192 0193 0194 0195 0196 0197 0198 0199 0200 0201 0202 0203 0204 0205 0206 0207 0208 0209 0210 0211 0212 0213 0214 0215 0216 0217 0218 0219 0220 0221 0222 0223 0224 0225 0226 0227 0228 0229 0230 0231 0232 0233 0234 0247 0248 0249 0250 0251 0252 0253 0254 0255 0256 0257 0258 0259 0260 0261 0262 0263 0264 0265 0266 0267 0268 0269 0273 0274 0275 0276 0277 0278 0279 0280 0281 0282 0283 0284 0285 0286 0288 0289 0290 0291 0292 0293 0295 0297 0298 0299 0300 0301 0302 0303 0304 0305 0306 0307 0308 0309 0310 0311 0312 0314 0326 0327 0328 0329 0330 0331 0332 0346 0347 0348 0349 0350 0351 0352 0353 0354 0355 0356 0357 0358 0359 0360 0361 0362 0363 0364 0365 0366 0385 0386 0387 0388 0389 0390 0391 0392 0393 0394 0395 0402 0403 0409 0410 0411 0412 0413 0414 0415 0416 0430 0431 0432 0433 0434 0435 0441 0442 0443 0444 0445 0446 0476 0477 0481 0482 0483 0484 0488 0489 0490 0491 0494 0495 0496 0497 0498 0499 0500 0501 0502 0503 0504 0505 0506 0507 0508 0509 0510 0511 0512 0513 0514 0515 0516 0532 0533 0534 0559 0560 0561 0576 0577 0578 0600 0601 0602 0603 0604 0605 0606 0607 0608 0609 0610 0616 0617 0618 0619 0620 0621 0622 0624 0625 0626 0627 0628 0629 0630 0631 0632 0633 0634 0635 0636 0637 0638 0639 0640';
const mmHas = id => /^\d{5}$/.test(id) ? MMZ.includes(id) : /^P\d{4}$/.test(id) ? MMP.split(' ').includes(id.slice(1)) : /^[KN]\d{4}$/.test(id) && !/^N96(08|09|10)$/.test(id);
function mosmix(d) { // Punktprognose neben ICON
  const R = d.rows, m = raw.mos; if (!R.length) return '';
  if (!m || !R.some(r => r.mos)) { // Karte bleibt sichtbar und sagt, warum Werte fehlen
    const w = raw.mosErr ? ["Právě nenačteno", "Služba neodpověděla. Aplikace to zkusí sama znovu."] : m ? ["Žádné hodnoty pro tento den", "Nejbližší stanice pro tento den nic nedodává."] : ["Žádná stanice poblízku", "V okruhu 30 km není vhodná stanice v podobné výšce."];
    return fold('mos', 'flag', "MOSMIX na místě", w[0], 'mos', `<p class="s">${w[1]}</p>${raw.mosErr ? "<button class=\"btn g mb\" data-mr>Zkusit znovu</button>" : ''}`);
  }
  const lv = (v, k) => v == null ? 'tn' : v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2';
  const V = R.filter(r => r.mos && r.mos.gu != null), df = V.length ? V.reduce((a, r) => a + r.mos.gu - r.gui, 0) / V.length : 0;
  const say = !V.length ? "Nárazy neudává" : Math.abs(df) < 3 ? "Nárazy zhruba jako ICON" : `Nárazy o ${wv(Math.abs(df))} km/h ${df > 0 ? "silnější" : "slabší"} než ICON`;
  const row = (n, s, f) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(f).join('')}</tr>`, two = (n, k, l) => row(n, 'MOSMIX', r => `<td class="${lv(r.mos && r.mos[k], l)}">${wv(r.mos && r.mos[k])}</td>`) + `<tr class="vs"><th scope="row">ICON</th>${R.map(r => `<td>${wv(r[k + 'i'])}</td>`).join('')}</tr>`;
  return `${fold('mos', 'flag', "MOSMIX na místě", say, 'mos', `<p class="s ld">Nejbližší meteostanice, vzdálená ${m.km < 1 ? "méně než 1" : r0(m.km)} km</p><div class="sc"><table class="m sky2"><tr><th>Čas</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
${two("Zem", 'g', 'ground')}${V.length ? two("Nárazy", 'gu', 'gust') : ''}${row("Déšť", "procent", r => `<td class="tn">${r0(r.mos && r.mos.pp)}</td>`)}${row("Dohlednost", 'km', r => { const v = r.mos && r.mos.vis; return `<td class="${v == null ? 'tn' : v < 1500 ? 't2' : v < 3000 ? 't1' : 'tn'}">${v == null ? '–' : v >= 10000 ? '>10' : de(v / 1000)}</td>`; })}
</table></div>${mmHas(m.id) ? `<button class="btn g mb" data-m="${esc(m.id)}">Graf na mosmix.de</button>` : ''}`)}`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const u = 'https://mosmix.de/online.html#/' + encodeURIComponent(b.dataset.m) + '/start'; native ? native.open(u) : window.open(u, '_blank', 'noopener'); });
const THN = ["Klid", "Slabá", "Mírná", "Silná"];
function calm(d) { // ein Satz: wann ist die Luft ruhig?
  const R = d.rows.filter(r => r.th != null); if (!R.length) return '';
  const hi = R.filter(r => thL(r.th) >= 1); if (!hi.length) return R.some(r => r.gu > LIM.gust[0] || r.gu - r.g > LIM.spread[0]) ? "Téměř žádná termika, ale neklidné kvůli nárazům" : "Téměř žádná termika, vzduch zůstává klidný";
  const m = Math.max(...hi.map(r => thL(r.th)));
  return `Termika ${['', "slabá", "mírná", "silná"][m]}, neklid asi ${spans(hi.map(r => r.T))}`;
}
function thermik(d) {
  const R = d.rows; if (!R.some(r => r.th != null)) return '';
  const max = Math.max(3, ...R.map(r => r.th || 0));
  return `${fold('therm', 'therm', "Termika", calm(d), 'therm', `<div class="sc"><div class="th">${R.map(r => { const l = r.th == null ? 'x' : thL(r.th); return `<div><b>${r.th == null ? '–' : de(r.th)}</b><span><i class="h${l}" style="height:${((r.th || 0) / max * 100).toFixed(0)}%"></i></span><em>${hr(r.T)}</em><small>${r.th == null || l === 0 ? '–' : hn(Math.round(r.top / 100) * 100)}</small></div>`; }).join('')}</div></div>
<div class="lg">${THN.map((n, i) => `<span><i class="h${i}"></i>${n}${i ? ` od ${de(TH[i - 1])}` : ''}</span>`).join('')}</div><p class="s">Nahoře: typické stoupání v m/s (GFS). Dole: čas a jak vysoko termika zhruba sahá, v ${HU} nad zemí.</p>`)}`;
}
function compare(d) {
  const ms = Object.keys(MODELS).map(m => ({ ...(d.models.find(x => x.m === m) || { m, v: '?' }), n: MODELS[m].name, by: MODELS[m].by }));
  const sw = (m, n) => `<label class="us"><span>${USE.includes(m) ? "počítá se" : "nepočítá se"}</span><input type="checkbox" role="switch" data-u="${m}" aria-label="Započítat ${n}"${USE.includes(m) ? ' checked' : ''}></label>`;
  const top = Math.max(LIM.alt[1] * 1.4, ...ms.filter(x => x.alt).map(x => x.alt[1])), pc = v => Math.min(100, v / top * 100);
  return `${fold('cmp', 'layers', "Porovnání modelů", votes(d) || "Co každý model říká o větru", 'cmp', `<p class="s ld">Jen vítr, ${d.k === 0 && d.v !== 'VORBEI' ? "zbytek dne" : "celý den"}. Pruhy: vítr v ${refT()} nad zemí</p>
${ms.map(x => `<div class="mo${USE.includes(x.m) ? '' : ' off'}"><div class="mt"><b>${x.n}</b><small>${x.by}</small>${x.v && x.v !== '?' ? `<em class="${x.v}">${VT[x.v]}</em>` : ''}${sw(x.m, x.n)}</div>${x.alt ? `<div class="tk">${LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v).toFixed(1)}%"></u>`).join('')}<i class="f${altL(x.alt[1])}" style="left:${Math.min(97, pc(x.alt[0])).toFixed(1)}%;width:${Math.max(3, pc(x.alt[1]) - pc(x.alt[0])).toFixed(1)}%"></i></div>
<div class="mv">${x.g ? `<span>Zem <b>${wrange(x.g)}</b></span><span>Nárazy <b>${wrange(x.gu)}</b></span>` : ''}<span>Výška <b>${wrange(x.alt)}</b></span></div>` : "<div class=\"mv\">žádná data pro tento den</div>"}</div>`).join('')}
${raw.mos ? `<div class="mo${USE.includes('mos') ? '' : ' off'}"><div class="mt"><b>MOSMIX</b><small>Stanice DWD</small>${sw('mos', 'MOSMIX')}</div><div class="mv">Počítá se jen pro zem a nárazy, často přísnější</div></div>` : ''}
<p class="s" id="um" role="status">Vše v km/h. Přepínači volíš, co se počítá pro Ano nebo Ne. Čárky v pruhu jsou tvoje limity (${wl(LIM.alt[0])} a ${wl(LIM.alt[1])}).</p>`)}`;
}
function sunArc(d) {
  const n = nowL(), f = (n - d.rise) / (d.sset - d.rise), on = d.k === 0 && f >= 0 && f <= 1, a = Math.PI * (1 - f), x = 160 + 130 * Math.cos(a), y = 104 - 88 * Math.sin(a);
  return `<div class="sun"><svg viewBox="0 0 320 112" role="img" aria-label="Slunce od ${hm(d.rise)} do ${hm(d.sset)}"><path d="M30 104A130 88 0 0 1 290 104z" fill="#fff" opacity=".35"/><path d="M30 104A130 88 0 0 1 290 104" fill="none" stroke="#b56a00" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/><path d="M8 104H312" stroke="#8a5200" stroke-width="2" stroke-linecap="round"/>${on ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#f08a00" stroke="#fff" stroke-width="3"/>` : ''}<text x="160" y="80" text-anchor="middle" font-size="26" font-weight="700" fill="#2f1c00">${Math.floor((d.sset - d.rise) / H)} h ${Math.round((d.sset - d.rise) % H / MIN)} min</text><text x="160" y="97" text-anchor="middle" font-size="13" fill="#5a3600">Denní světlo</text></svg>
<div class="st"><div>Východ<b>${hm(d.rise)}</b></div><div>Západ<b>${hm(d.sset)}</b></div><div>+30 min<b>${hm(d.end)}</b></div><div>Soumrak<b>${hm(d.civil)}</b></div></div></div>`;
}
function more(d) {
  const v = d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : d.rows, R = v.length ? v : d.rows, g = k => { const a = R.map(r => r[k]).filter(x => x != null); return a.length ? [Math.min(...a), Math.max(...a)] : null; };
  const t = g('t2'), b = g('base'), rows = [];
  const add = (i, n, s, x) => rows.push(`<div>${ico(i)}<span>${n}</span><b>${x}</b>${s ? `<small>${s}</small>` : ''}</div>`);
  if (t) { add('temp', "Teplota", '', range(t) + ' °C'); if (t[0] <= 10) { const c = 13.12 + .6215 * t[0] + (.3965 * t[0] - 11.37) * VA ** .16; add('wind', "Pocitově za letu", `při náporu vzduchu ${wv(VA)} km/h blízko země`, r0(c) + ' °C'); } }
  const s = R.map(r => r.t2 != null && r.td != null ? r.t2 - r.td : null).filter(x => x != null); if (s.length) add('drop', "Rozdíl od rosného bodu", "pod 2 °C roste riziko mlhy", de(Math.min(...s)) + ' °C');
  if (g('cloud')) add('cloud', "Oblačnost", "nízká oblačnost: " + range(g('low')) + ' %', range(g('cloud')) + ' %');
  if (b) add('base', "Základna oblačnosti", "hrubý odhad, nepřesný při nízké inverzní oblačnosti", `~${hgt(Math.round(b[0] / 50) * 50)}`);
  if (g('qnh')) add('gauge', 'QNH', 'hPa', range(g('qnh'))); if (g('frz')) add('snow', "Nulová izoterma", "nad mořem", hgt(Math.round(g('frz')[0] / 50) * 50));
  if (g('cape')) add('storm', 'CAPE', "Energie bouřek, od 200 opatrně", r0(g('cape')[1]) + ' J/kg');
  return `${fold('sun', 'sun', "Slunce", d.sset - d.rise > 23.9 * H ? "Půlnoční slunce, nezapadá" : `Východ ${hm(d.rise)}, západ ${hm(d.sset)}`, 'sun', `<p class="s ld">Letová okna končí nejpozději 30 min po západu slunce</p>${sunArc(d)}`)}${fold('luft', 'temp', "Vzduch a oblačnost", [t && range(t) + ' °C', g('qnh') && 'QNH ' + range(g('qnh'))].filter(Boolean).join(', ') || "Teplota, oblačnost, tlak", 'luft', `<p class="s ld">${d.wins.length ? "Pro letové okno" : "Pro zobrazené hodiny"}</p><div class="gr">${rows.join('')}</div>`)}`;
}
const LINKS = () => [["Mapa větru", 'Windy, ICON-D2', `https://www.windy.com/${LAT}/${LON}?iconD2,${LAT},${LON},10`], ["Srážkový radar", 'Windy', `https://www.windy.com/-Weather-radar-radar?radar,${LAT},${LON},9`]];
const LI = ['map', 'radar'];
// Einmal bestätigen, danach steht der Hinweis dauerhaft bei „Vor dem Start prüfen“
const duty = () => store.get('ok') ? '' : `<section class="ask duty" id="duty"><h2>Nejdřív si přečti</h2><p>Tato aplikace je jen pomůcka. <b>Před každým letem si musíš počasí ověřit sám</b>, i při „Ano“.</p><p>Předpovědi a výpočty mohou být chybné, zastaralé nebo neúplné. Všechny údaje jsou bez záruky. O startu rozhoduješ sám.</p><button class="btn" data-ok>Rozumím</button></section>`;
document.addEventListener('click', e => { if (e.target.closest('[data-ok]')) { store.set('ok', 1); $('#duty').remove(); scrollTo(0, 0); } });
const links = () => `<section class="links">${head('check', "Zkontrolovat před startem", '', 'links')}<p class="dy"><b>Počasí si vždy ověř sám.</b> Všechny údaje v aplikaci jsou bez záruky.</p><div>${LINKS().map((l, i) => `<button data-l="${i}">${ico(LI[i])}<b>${l[0]}</b><small>${l[1]}</small></button>`).join('')}</div></section>`;

function render(err) {
  $('#fq').innerHTML = ul(refSel()); $('#eh').innerHTML = seg();
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = "Chybí místo"; $('#app').innerHTML = "<section class=\"ask\"><h2>Kde létáš?</h2><p>Zvol svoje startoviště. Pro něj aplikace vypočítá letové počasí.</p><button class=\"btn\" data-w>Zvolit místo</button></section>"; flugDraw(); return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (lost) msg += "<div class=\"warn\">Tvůj prohlížeč místo neukládá, při dalším otevření zmizí. Na iPhonu: Nastavení, Safari, vypni „Blokovat všechny cookies“.</div>";
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? "Žádná data" : "Načítání …"; view = null; flugDraw(); return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? "Tvoje místo leží tak vysoko, že do tvojí letové výšky nejsou data o větru. Zvol níže položené místo nebo v nastavení u křídla obnov výchozí hodnoty." : days && days.slice(1, 4).every(dark) ? "Den je na tvém místě teď příliš krátký pro letové okno." : "Uložená data jsou příliš stará nebo neúplná. Obnov je."}</div>`; $('#app').innerHTML = ''; $('#st').textContent = "Žádná aktuální data"; view = null; flugDraw(); return; }
  if (old) msg += `<div class="warn old">Pozor: data jsou ${Math.round(age)} h stará. Nerozhoduj se podle nich, nejdřív je obnov.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">Nenačteno: ${esc(miss.join(', '))}. Výsledek vychází z ostatních zdrojů.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `Stav ${hm(L)}` : `Stav ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = ul(duty() + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Dnes"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: "Ano", VIELLEICHT: "Možná", NEIN: "Ne", VORBEI: "Už ne", '?': '?' }[x.v]}</span></button>`).join('')}</div>` + alerts() + hero(d, days, old) + measured(d) + `<div class="mfr"><button id="mf"${d.wins.length && !old ? '' : ' disabled'}>${ico('team')}<span>Kdo letí se mnou?</span></button>${ib('wer', "Kdo letí se mnou?")}</div>` + ask() + myPlaces()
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
const ask = () => app && !cfg ? `<section class="ask"><h2>Mám dát vědět, když bude letové počasí?</h2><p>Večer v 18:00, pokud můžeš druhý den letět. Jinak telefon mlčí.</p><button class="btn" data-n="yes">Ano, prosím</button><button class="btn g" data-n="no">Ne</button></section>` : '';
function setNote(c) { cfg = { ...conf(), ...c }; store.set('note', cfg); showNote(); if (last) tell(last); }
function showNote(msg) {
  if (!app) return; $('#note').hidden = false; const c = conf(), ok = native.canNotify();
  $('#no').checked = c.on; $('#nm').checked = c.maybe; $('#nh').value = c.hour; $('#nd').hidden = !c.on;
  $('#nw').hidden = !c.on || ok; $('#ns').textContent = msg || '';
}
window.onNotify = ok => showNote(ok ? '' : "Oznámení jsou v nastavení telefonu zablokovaná.");
document.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; setNote({ on: b.dataset.n === 'yes' }); if (cfg.on) native.askNotify(); render(''); });
$('#no').onchange = e => { setNote({ on: e.target.checked }); if (cfg.on) native.askNotify(); render(''); };
$('#nm').onchange = e => setNote({ maybe: e.target.checked }); $('#nh').onchange = e => setNote({ hour: +e.target.value });
$('#nt').onclick = () => showNote(native.notify("Test: takto Flugwetter upozorňuje", "Pokud tohle čteš, oznámení na tvůj telefon chodí.") ? "Zkušební oznámení odesláno." : "Oznámení jsou v nastavení telefonu zablokovaná.");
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
  $('#wh').textContent = many ? "Klepni na křídlo, se kterým létáš. Platí na všech místech." : "Klepni na křídlo a změň rychlost a limity větru.";
  $('#ws').innerHTML = W.map(x => { const on = x.id === act, open = x === w, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${WINGI}<span><b>${esc(x.name)}</b><small>${wv(x.va)}${x.vs ? '–' + wv(x.vs) : ''} ${WUS[WU][0].replace('/', '&#47;')}</small>${many && on ? "<em>Vybráno</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-wa="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-wk="${x.id}" aria-expanded="${open}" aria-label="Upravit ${esc(x.name)}"><span>Upravit</span>${cv}</button></div>` : `<button class="wa" data-wk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  $('#wc').hidden = W.length >= 6;
  if (!w) return; $('.wk.on').append(f); $('#wn').value = w.name; $('#wd').hidden = !w.id; $('#wd').textContent = "Smazat křídlo"; const LIM = w.lim;
  put($('#va'), w.va); put($('#vs'), w.vs);
  $('#lim').innerHTML = "<span></span><small>zelená do</small><small>žlutá do</small>" + [['ground', "Vítr u země"], ['gust', "Nárazy"], ['spread', "Nárazovitost"], ['alt', "Ve výšce"]].map(([k, n]) => `<span>${n}</span>` + [0, 1].map(i => `<input inputmode="decimal" aria-label="${n} ${i ? "žlutá" : "zelená"} do" data-k="${k}" data-i="${i}" ${field(LIM[k][i])}>`).join('')).join('');
}
$('#sv').onclick = () => {
  const say = t => { $('#le').textContent = ul(t); }, va = num($('#va')); if (!(va >= 19.9 && va <= 80.1)) return say(`Zadej vlastní rychlost mezi ${wl(20)} a ${wl(80)} km/h.`);
  const vs = $('#vs').value.trim() ? num($('#vs')) : 0; if (vs !== 0 && !(vs >= va && vs <= 90.1)) return say(`Rychlost s otevřenými trimy musí být alespoň taková jako se zavřenými, nejvýše ${wl(90)} km/h.`);
  const n = { ground: [], gust: [], spread: [], alt: [] }; document.querySelectorAll('#lim input').forEach(i => { n[i.dataset.k][+i.dataset.i] = num(i); });
  if (Object.values(n).some(([a, b]) => !(a > 0 && b >= a && b <= 100.1))) return say("Zadej čísla, „žlutá“ alespoň tak vysoká jako „zelená“.");
  const w = ewing(); saveWing({ id: w.id, name: $('#wn').value.trim().slice(0, 30) || w.name, lim: n, va, vs }); setWing(); limForm(); showPlace(); say("Uloženo."); render('');
};
$('#df').onclick = () => { const w = ewing(); if (w.id) saveWing({ ...w, lim: DEFAULT_LIM, va: 38, vs: 48 }); else for (const k of ['lim', 'va', 'vs']) store.set(k, null); setWing(); setRef(REF0); store.set('ref', null); setUse(); store.set('use', null); limForm(); $('#le').textContent = "Výchozí hodnoty obnoveny."; render(''); };
const seg = () => `<div class="seg" role="group" aria-label="Jednotky"><button data-un="m" aria-pressed="${WU === 'kmh'}">km&#47;h, m</button><button data-un="air" aria-pressed="${WU === 'kn'}">kn, ft</button></div>`;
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
  $('#moth').textContent = !A.length ? "Z toho aplikace spočítá tvůj dolet." : many ? "Klepni na motor, se kterým letíš." : "Klepni na motor a změň palivo a spotřebu.";
  $('#ml').innerHTML = A.map(x => { const on = x.id === act.id, open = x === m, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${MOTI}<span><b>${esc(x.name)}</b><small>${lit(x.tank)} l, vystačí asi ${dur(fuelH(x))}</small>${many && on ? "<em>Vybraný</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-ma="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-mk="${x.id}" aria-expanded="${open}" aria-label="Upravit ${esc(x.name)}"><span>Upravit</span>${cv}</button></div>` : `<button class="wa" data-mk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  if (m) $('#ml .on').append(f); $('#mc').hidden = neu || A.length >= 6; $('#mc').textContent = A.length ? "+ Přidat další motor" : "Zadat motor"; $('#mm').textContent = f.hidden ? msg : ''; $('#motl').textContent = f.hidden ? '' : msg;
  const v = m || {}; let nr = A.length + 1; while (A.some(x => x.name === `Motor ${nr}`)) nr++;
  $('#motn').value = v.name || (A.length ? `Motor ${nr}` : "Můj motor"); $('#motv').value = v.tank ? lit(v.tank) : ''; $('#motu').value = v.use ? lit(v.use) : ''; $('#moto').value = v.useO ? lit(v.useO) : ''; $('#motr').value = v.res ?? 30;
  $('#motx').hidden = false; $('#motx').textContent = neu ? "Zrušit" : "Smazat";
}
$('#mots').onclick = () => {
  const n = i => parseFloat($(i).value.replace(',', '.')), tank = n('#motv'), use = n('#motu'), o = $('#moto').value.trim() ? n('#moto') : 0, say = t => { $('#motl').textContent = t; };
  if (!(tank >= 1 && tank <= 40)) return say("Zadej 1 až 40 litrů paliva.");
  if (!(use >= 1 && use <= 20)) return say("Zadej spotřebu 1 až 20 litrů za hodinu.");
  if (o !== 0 && !(o >= use && o <= 30)) return say("S otevřeným trimem je spotřeba nejméně taková jako se zavřeným.");
  const A = motorsAll(), id = em || Math.max(0, ...A.map(x => x.id)) + 1, first = !A.length; store.set('motors', A.filter(x => x.id !== id).concat({ id, name: $('#motn').value.trim().slice(0, 30) || (first ? "Můj motor" : `Motor ${id}`), tank, use, useO: o, res: +$('#motr').value }).sort((a, b) => a.id - b.id));
  if (first) store.set('mot', id); em = id; motForm("Uloženo."); render('');
};
$('#motx').onclick = e => { // neuer Motor: abbrechen; sonst zweimal tippen. War er ausgewählt, gilt wieder der erste
  if (!em) { em = null; motForm(); return; } if (e.target.textContent === "Smazat") { e.target.textContent = "Opravdu smazat?"; return; }
  store.set('motors', motorsAll().filter(x => x.id !== em)); em = undefined; motForm(); $('#mm').textContent = "Motor smazán."; render('');
};
$('#mc').onclick = () => { em = 0; motForm(motorsAll().length ? "Zadej hodnoty dalšího motoru." : ''); $('#motn').focus(); $('#motn').select(); };
$('#ml').onclick = e => {
  const a = e.target.closest('[data-ma]'), b = e.target.closest('[data-mk]'), q = a || b; if (!q) return; const k = a ? 'ma' : 'mk', id = +q.dataset[k], y = q.getBoundingClientRect().top;
  if (a) { store.set('mot', id); if (em === 0) em = null; } else em = em === id ? null : id; motForm(); if (a) render('');
  const n = $(`[data-${k}="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
};
motForm();
$('#ws').onclick = e => { const a = e.target.closest('[data-wa]'); if (a) { store.set('wing', +a.dataset.wa); $('#le').textContent = $('#wm').textContent = ''; setWing(); limForm(); showPlace(); render(''); $(`[data-wa="${a.dataset.wa}"]`).focus({ preventScroll: true }); return; } const b = e.target.closest('[data-wk]'); if (!b) return; const id = +b.dataset.wk, y = b.getBoundingClientRect().top; ew = ew === id ? null : id; $('#le').textContent = $('#wm').textContent = ''; limForm(); const n = $(`[data-wk="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y); };
$('#wc').onclick = () => { // weiterer Schirm: startet mit den Werten des jetzigen
  const W = wingsAll(); let nr = W.length + 1; while (W.some(w => w.name === `Křídlo ${nr}`)) nr++; // kein Name doppelt
  const id = Math.max(...W.map(w => w.id)) + 1; saveWing({ ...wingNow(), id, name: `Křídlo ${nr}` }); ew = id; limForm(); showPlace(); render(''); $('#wm').textContent = '';
  $('#le').textContent = "Nové křídlo přidáno. Pojmenuj ho a uprav hodnoty."; $('#wn').focus(); $('#wn').select();
};
$('#wd').onclick = e => { // zweimal tippen; war er ausgewählt, gilt wieder der erste
  if (!ew) return; if (e.target.textContent === "Smazat křídlo") { e.target.textContent = "Opravdu smazat?"; return; }
  const id = ew; store.set('wings', (store.get('wings') || []).filter(w => w.id !== id));
  if (store.get('wing') === id) store.set('wing', 0); ew = undefined; setWing(); limForm(); showPlace(); render(''); $('#wm').textContent = "Křídlo smazáno.";
};
window.onAppResume = () => { showNote(); if (takeShared() || fresh) return; if (!raw || Date.now() - raw.at > 20 * MIN) { sel = null; load(); } render(''); };

// ---- Ort wählen
const f5 = v => String(Math.round(v * 1e5) / 1e5), fmt = p => `${de(p.lat, 4)} / ${de(p.lon, 4)}`;
let map = null, pin = null, draft = null;
function showPlace() { $('#pn').textContent = fresh ? "Žádné místo" : place.name; $('#pc').textContent = fresh ? "Pro celou Evropu, nejpřesněji v Německu a sousedních zemích" : fmt(place) + (wingsAll().length > 1 ? ', ' + wingNow().name : ''); $('#pb em').textContent = fresh ? "Zvolit místo" : "Změnit místo"; }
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
    const d = ovDays(p), cur = samePlace(p, place), em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Ano", VIELLEICHT: "Možná", NEIN: "Ne", VORBEI: "Už ne" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const w = (d || []).slice(0, 2).filter(x => x.wins.length).map(x => `${x.k ? "Zítra" : "Dnes"} ${when(x)}`);
    return `<button data-op="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${w.map(x => `<small>${x}</small>`).join('')}</b>${em(0)}${em(1)}</button>`; }).join('');
}
function ovDraw() { const o = $('#op'); if (o) o.innerHTML = ovRows(); }
function myPlaces() { // Übersicht auf der Hauptseite, ab zwei Plätzen
  const n = (store.get('places') || []).length; if (n < 2) return '';
  return fold('orte', 'map', "Moje místa", `Místa: ${n}, srovnání dneška a zítřka`, 'orte', `<div class="ol"><div class="plh"><span></span><span>Dnes</span><span>Zítra</span></div><div id="op">${ovRows()}</div></div>`);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (!b) return; const p = (store.get('places') || [])[b.dataset.op]; if (p && !samePlace(p, place)) { usePlace(p); scrollTo(0, 0); } });
let edit = false, gone = null; // Orte löschen: Modus und zuletzt gelöschter Ort {p, i}
function places(ps = store.get('places') || []) {
  const show = ps.length > 1 || (ps.length === 1 && (fresh || !samePlace(ps[0], place))) || !!gone; $('#pl').hidden = !show; if (!show) return;
  const miss = new Set();
  $('#pl').innerHTML = `<div class="plh"><h3>Moje místa</h3>${edit ? '' : "<span>Dnes</span><span>Zítra</span>"}</div>` + ps.map((p, i) => {
    const d = ovDays(p), cur = !fresh && samePlace(p, place), src = cur ? raw : OV.get(pk(p)); if (d && src) src.failed.filter(m => USE.includes(m)).forEach(m => miss.add(MODELS[m].name));
    const em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Ano", VIELLEICHT: "Možná", NEIN: "Ne", VORBEI: "Už ne" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const wd = d ? ["dnes", "zítra"].filter((_, k) => d[k] && d[k].v !== 'VORBEI' && misfit(d[k], p.dirs)) : [], sm = [cur && "právě zvoleno", wd.length && `ověř směr větru ${wd.join(" a ")}`].filter(Boolean).join(', ');
    if (edit) return `<div class="pe"><b>${esc(p.name)}${cur ? "<small>právě zvoleno</small>" : ''}</b>${cur ? '' : `<button data-x="${i}" aria-label="Smazat ${esc(p.name)}">Smazat</button>`}</div>`;
    return `<button data-p="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${sm ? `<small>${sm}</small>` : ''}</b>${em(0)}${em(1)}</button>`; }).join('')
    + (edit ? '' : !ovJob && ps.some(p => !(!fresh && samePlace(p, place)) && !ovDays(p)) ? "<p class=\"s\">Pomlčka znamená: právě žádná data.</p>" : miss.size ? `<p class="s">Nenačteno: ${esc([...miss].join(', '))}.</p>` : '');
  if (gone) $('#pl').innerHTML += `<div class="pe" role="status"><span>„${esc(gone.p.name)}“ smazáno</span><button id="un">Zpět</button></div>`;
  $('#pl').innerHTML += `<button id="ed">${edit ? "Hotovo" : "Smazat místa"}</button>`;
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
      try { const j = JSON.parse(await net(withPlace(all, null, () => modelUrl(m, 2)))), a = Array.isArray(j) ? j : [j]; if (a.length !== todo.length || a.some(x => !x.hourly || !x.hourly.time)) throw Error("žádná data"); a.forEach((x, i) => { got[i].models[m] = { elevation: x.elevation, hourly: x.hourly }; got[i].tz = got[i].tz || x.timezone; }); }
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
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], web: webLink(p.web ?? (known && known.web)) || '', name: (p.name || '').trim().slice(0, 40) || "Moje značka" };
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
const webMsg = bad => { $('#wl').textContent = bad ? "Tohle není platný odkaz. Zkopíruj adresu stanice z prohlížeče." : "Znáš soukromou stanici poblízku? Odkaz pak otevřeš v „Právě naměřeno“."; $('#wl').className = bad ? 't2' : ''; };
$('#wu').oninput = () => webMsg();
let ddirs = []; // Windrichtungen in der Ortsauswahl
function showDirs() { $('#dw').innerHTML = DIRS.map(x => `<button type="button" data-w8="${x}" aria-pressed="${ddirs.includes(x)}">${DIRT[DIRS.indexOf(x)]}</button>`).join(''); $('#dh').textContent = ddirs.length ? "Při jiném větru tě aplikace varuje." : "Nic nevybráno znamená: na směru nezáleží."; }
$('#dw').onclick = e => { const b = e.target.closest('[data-w8]'); if (!b) return; const x = b.dataset.w8; ddirs = ddirs.includes(x) ? ddirs.filter(y => y !== x) : DIRS.filter(y => y === x || ddirs.includes(y)); showDirs(); $(`[data-w8="${x}"]`).focus({ preventScroll: true }); };
function setDraft(p, name, move) {
  const k = (store.get('places') || []).find(x => samePlace(x, p)), near = draft && Math.hypot(draft.lat - p.lat, (draft.lon - p.lon) * .65) < .02; // Markierung nur zurechtgeschoben: Richtungen behalten
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); $('#wu').value = p.web ?? (k ? k.web || '' : near ? $('#wu').value : ''); webMsg(); showDirs(); $('#pu').textContent = zmode === 's' ? "Použít mezicíl" : zmode === 'a' ? "Použít jako start" : zmode ? "Použít cíl" : !fresh && samePlace(p, place) ? "Uložit" : "Použít toto místo";
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').setAttribute('aria-disabled', 'false');
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = "Hledání názvu …"; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = "Moje značka"; if (!$('#dn').value) $('#dn').value = n; }); }
}
let zmode = false; // Ortsauswahl: false Wetterort, true Ziel, 's' Zwischenziel, 'a' Start der Route
let weg = null; // geplante Strecke in der Ortsauswahl, zur Orientierung
function showWeg(z) {
  if (weg) { weg.remove(); weg = null; } if (!z || fresh || !map) return;
  const P = [place, ...zPts()], A = ziel ? zFull().map(i => [P[i].lat, P[i].lon]) : []; weg = L.layerGroup().addTo(map);
  if (A.length > 1) L.polyline(A, { color: '#0b5a8a', weight: 4, opacity: .7, dashArray: '9 7', interactive: false }).addTo(weg);
  P.forEach((p, i) => { if (!p || (z === 'a' && !i) || (z === true && ziel && i === zZ())) return; // dort sitzt schon die Markierung
    const m = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'zi1', iconSize: [26, 26], html: String(i + 1) }) }).addTo(weg), t = !i ? 'Start' : i === zZ() ? "Cíl" : ''; if (t) m.bindTooltip(t, { permanent: true, direction: 'bottom', offset: [0, 10], className: 'zt1' }); });
  if ((z === 's' || z === 'a') && ziel) map.fitBounds(P.map(p => [p.lat, p.lon]), { padding: [44, 44], maxZoom: 13, animate: false });
}
function openPick(msg, z = false) {
  zmode = z; $('#pick').classList.toggle('zi', z); $('#ph').textContent = z === 's' ? "Vybrat mezicíl" : z === 'a' ? "Vybrat místo startu" : z ? "Vybrat cíl" : "Zvolit místo"; const leer = z && z !== 'a' && (z === 's' || !ziel), at = z && z !== 'a' && ziel ? ziel : place;
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: "Přiblížit", zoomOutTitle: "Oddálit" }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© přispěvatelé OpenStreetMap" }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: "Značka", icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else { map.setView([at.lat, at.lon], leer ? 10 : 12); if (leer) pin.remove(); } showWeg(z); }
  $('#zq').hidden = !z; $('#zq').innerHTML = z ? (store.get('places') || []).map((p, i) => samePlace(p, place) || zPts().some(q => q && samePlace(p, q)) ? '' : `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('') : '';
  draft = null; ddirs = []; $('#wu').value = ''; webMsg(); showDirs();
  if (fresh || leer) { $('#pu').textContent = z === 's' ? "Použít mezicíl" : z === 'a' ? "Použít jako start" : z ? "Použít cíl" : "Použít toto místo"; $('#dn').value = ''; $('#dn').placeholder = "Název místa"; $('#dc').textContent = "zatím žádné"; $('#pu').setAttribute('aria-disabled', 'true'); $('#pm').textContent = msg || ''; $('#ps').hidden = false; $('#ps').textContent = z === 's' ? "Vyhledej mezicíl nebo klepni na mapu." : z && z !== 'a' ? "Vyhledej cíl nebo klepni na mapu." : "Vyhledej svoje startoviště nebo klepni do mapy."; } else { $('#ps').hidden = true; setDraft(at, at.name); }
  edit = false; gone = null; overview(); places(); $('#pick').scrollTop = 0;
}
let seek = null; // laufende Standortsuche: die Markierung zu Beginn
function seeking(on) { $('#lo').disabled = on; $('#lo span').textContent = on ? "Hledání polohy …" : "Použít aktuální polohu"; }
window.onLocate = (lat, lon, acc, err) => {
  const s = seek; seek = null; seeking(false); if (!s || !$('#pick').open || draft !== s.draft) return; // inzwischen anders entschieden
  if (err) { $('#pm').textContent = { nein: "Aplikace nemá přístup k poloze. Povolit ji můžeš v nastavení telefonu: Aplikace, Flugwetter, Oprávnění, Poloha.", aus: "Poloha je v telefonu vypnutá. Zapni ji a zkus to znovu." }[err] || "Poloha nenalezena. Zkus to znovu venku nebo klepni do mapy."; return; }
  setDraft({ lat, lon }, '', true); $('#sr').innerHTML = ''; if (acc > 500) $('#pm').textContent = `Nalezeno jen přibližně (asi na ${acc < 1000 ? acc + ' m' : de(acc / 1000) + ' km'}). Podle potřeby posuň značku.`;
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
    const kurz = q.replace(PLATZ, ' ').trim(); if (!a.length && kurz) { a = await om(kurz); if (a.length && kurz !== q) $('#pm').textContent = "Letiště nenalezeno. Zvol obec a posuň značku na své místo."; }
    if (!a.length && off) throw Error('OpenStreetMap');
    $('#sr').innerHTML = a.map((x, i) => `<button data-s="${i}"><b>${esc(x.name)}</b><small>${esc([x.admin3 || x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('');
    $('#sr').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; const x = a[b.dataset.s]; $('#sr').innerHTML = ''; $('#sq').blur(); setDraft({ lat: x.latitude, lon: x.longitude }, x.name, true); };
    if (!a.length) $('#pm').textContent = "Místo nenalezeno. Klepni místo toho do mapy.";
  } catch (e) { $('#pm').textContent = "Hledání se nezdařilo (" + e.message + ').'; }
}
async function fromLink(text) { // geteilter Text aus Google Maps
  const url = (/https?:\/\/\S+/.exec(text) || [])[0], first = text.split('\n')[0].replace(/https?:\/\/\S+/, '').trim();
  let c = parseCoords(url || text) || parseCoords(first);
  if (!c && url && native) { const id = ++seq; try { c = parseCoords(await new Promise((a, b) => { pend[id] = [a, b]; native.resolve(id, url); })); } catch { } }
  if (c) { const n = /^(abgelegte|gesetzte|dropped|markierung)/i.test(first) || parseCoords(first) ? '' : first; if ($('#pick').open) { setDraft(c, n, true); return; } usePlace({ ...c, name: n || await nameOf(c) }); return; }
  if (!$('#pick').open) openPick(); $('#pm').textContent = "Sdílený odkaz neobsahoval souřadnice. Vyhledej místo nahoře nebo klepni do mapy."; if (first) $('#sq').value = first;
}
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; if (t.startsWith('datei:')) { const i = t.indexOf('\n'); render(''); go('f'); rImport(Uint8Array.from(atob(t.slice(i + 1)), c => c.charCodeAt(0)), t.slice(6, i)); return false; } const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
// Nicht mit disabled gesperrt und zusätzlich per touchend: ältere iPhones verschlucken sonst den Klick, etwa wenn gerade die Tastatur zugeht
function take() {
  if (!$('#pick').open) return; if (!draft) { $('#pm').textContent = "Nejdřív vyhledej místo nebo klepni do mapy."; $('#pick').scrollTop = 0; return; }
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
