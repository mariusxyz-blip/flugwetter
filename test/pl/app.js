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
const WD = ["Nd", "Pn", "Wt", "Śr", "Cz", "Pt", "So"], WDL = ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"];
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
  return `<b>Nie udało się pobrać nowych danych.</b> ${off ? "Nie masz teraz połączenia z internetem." : lim ? "Serwis pogodowy Open-Meteo nie przyjmuje dziś więcej zapytań z twojego łącza, osiągnięto dzienny limit. Przełącz między Wi-Fi a danymi mobilnymi albo spróbuj jutro." : "Serwis pogodowy Open-Meteo jest teraz niedostępny. Nie ma to związku z twoim miejscem. Aplikacja sama próbuje dalej. Jeśli to potrwa, przełącz między Wi-Fi a danymi mobilnymi i na chwilę wyłącz VPN lub blokadę reklam."}<button class="btn" data-r>Spróbuj ponownie</button><small>Technika: ${esc(String(m).slice(0, 120))}</small>`;
}
// Schirme: Nr. 0 liegt wie früher in lim/va/vs, weitere in wings. wing: Nr. des Schirms, mit dem gerade geflogen wird; er gilt an allen Plätzen
const wingsAll = () => { const va = store.get('va') || 38; return [{ id: 0, name: store.get('wname') || "Moje skrzydło", lim: store.get('lim') || DEFAULT_LIM, va, vs: store.get('vs') ?? Math.min(va + 10, 90) }, ...(store.get('wings') || [])]; };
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
  catch { if (raw !== r) return; if (n < 2) mosLater(n + 1); const b = $('[data-mr]'); if (b) { b.disabled = false; b.textContent = "Spróbuj ponownie"; } }
}
document.addEventListener('click', e => { const b = e.target.closest('[data-mr]'); if (!b) return; b.disabled = true; b.textContent = "Ładowanie …"; mosMore(0); });
async function load() {
  if (fresh) { if (native && native.done) native.done(false); else if (!$('#pick').open) openPick(); return; }
  if (busy) return; busy = true; $('#rl').classList.add('busy');
  const t0 = window.__now || Date.now(), g = ++gen, loc = place, ids = Object.keys(MODELS), models = {}, failed = []; let tz = null;
  let mos = null, mosErr = false;
  const jobs = ids.map(async m => {
    try { const j = JSON.parse(await pull(modelUrl(m))); if (!j.hourly || !j.hourly.time) throw Error(j.reason || "brak danych"); models[m] = { elevation: j.elevation, hourly: j.hourly }; tz = tz || j.timezone; }
    catch (e) { failed.push([m, e.message]); }
  });
  const point = (async () => { // MOSMIX ist Zugabe: höchstens 20 s darauf warten
    mos = await mosGet(async () => { await jobs[ids.indexOf('icon_seamless')]; return models.icon_seamless && models.icon_seamless.elevation; }, t0, pull);
  })().catch(() => { mosErr = true; });
  // Messung und Warnungen nur bei offener App; undefined: nicht abgefragt
  let cur, curErr = false, warn, warnErr = false; const wait = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(Error("za wolno")), ms))]), none = e => /404/.test(e.message);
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
  } else if (native && native.done) native.done(false); else render(trouble((failed.find(f => f[0] === 'icon_seamless') || [])[1] || "Błąd"));
}

const NAMES = { alt: "Wiatr wys.", gust: "Porywy", spread: "Porywistość (porywy minus wiatr)", ground: "Wiatr przy ziemi", rain: "Deszcz", storm: "Burze/silna termika", therm: "Silna termika", vis: "Mgła/zła widoczność", cloud: "Chmury być może bardzo nisko", norain: "Deszcz nieznany, brak danych", nostorm: "Burze nieznane, brak danych", gdis: "Modele niezgodne co do porywów" };
function reasons(d) {
  const out = [];
  for (const k in NAMES) {
    const hit = d.rows.filter(r => r.probs[k]); if (!hit.length) continue;
    const L = Math.max(...hit.map(r => r.probs[k][0])), vs = hit.map(r => r.probs[k][1]).filter(v => v != null), mx = Math.max(...vs), mn = Math.min(...vs);
    const val = /^(storm|norain|nostorm)$/.test(k) ? '' : k === 'gdis' ? `, inne do ${wv(mx)} km/h` : k === 'therm' ? ` do ${de(mx)} m/s` : k === 'rain' ? ` do ${r0(mx)} %` : k === 'vis' ? (vs.length ? ` od ${de(mn / 1000)} km` : '') : k === 'cloud' ? ` (podstawa ok. ${hgt(Math.round(mn / 50) * 50)})` : ` do ${wv(mx)} km/h${k === 'alt' && WU === 'kmh' ? ` (${Math.round(mx / 1.852)}&nbsp;kn)` : ''}`;
    out.push({ L, k, t: NAMES[k] + val, h: spans(hit.map(r => r.T)) });
  }
  return out.sort((a, b) => b.L - a.L);
}
const when = d => d.wins.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(" i ") + " h";
const dname = d => d.k === 0 ? "dzisiaj" : d.k === 1 ? "jutro" : "" + WDL[new Date(d.day).getUTCDay()];
const dark = d => d.sset - d.rise < 5.2 * H; // hoher Norden im Winter
const VT = { JA: "Tak", VIELLEICHT: "Może", NEIN: "Nie", VORBEI: "Po czasie", '?': "Brak danych" };

const LAND = '<svg class="land" viewBox="0 0 400 78" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C60 14 110 20 170 38S300 52 400 16V78H0z" fill="var(--l1)"/><path d="M0 62C80 40 150 46 220 60S340 70 400 50V78H0z" fill="var(--l2)"/></svg>';
const WING = '<svg class="wing" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 34M27 21l24 42M77 21L53 63M98 29L54 63" stroke-width="1.3"/><circle cx="52" cy="61" r="4" fill="currentColor" stroke="none"/><path d="M52 65v8l7 6" stroke-width="4" stroke-linecap="round"/><circle cx="43" cy="69" r="8" stroke-width="2"/></svg>';
function timeline(d) {
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? "Pozostałe godziny" : "Przebieg dnia"}${d.rows.length > 4 ? " (czas lokalny)" : ''}</span>${ib('tl', "Przebieg dnia")}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.show}" role="img" aria-label="${TL[r.show]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} h`}</div>`).join('')}</div>` : '';
}
document.addEventListener('change', e => { // Modelle wählen
  const m = e.target.dataset.u; if (!m) return;
  const n = e.target.checked ? [...USE, m] : USE.filter(x => x !== m);
  if (!n.some(x => MODELS[x])) { e.target.checked = true; $('#um').textContent = "Co najmniej jeden model pogody musi pozostać włączony."; return; }
  setUse(n); store.set('use', USE); const y = scrollY; render(''); scrollTo(0, y); const b = $(`[data-u="${m}"]`); if (b) b.focus({ preventScroll: true });
});
const refT = () => hgt(REF === REF0 ? 470 : REF);
const feet = m => (Math.round(m * 3.28084 / 50) * 50).toLocaleString(LANG);
function heights() { // Platz und Flughöhe über dem Meer (MSL) und über Grund (AGL)
  const e = raw && raw.models.icon_seamless ? raw.models.icon_seamless.elevation : null; if (e == null) return '';
  const up = REF === REF0 ? 470 : REF, top = Math.round(e) + up, c = (n, v, u) => `<div><span>${n}</span><b>${hgt(v)}</b><small>${u}</small><small>${HU === 'm' ? feet(v) + ' ft' : v + ' m'}</small></div>`;
  return `<div class="hh">${c("Twoje miejsce", r0(e), "MSL, nad poziomem morza")}${c("Wysokość lotu", up, "AGL, nad ziemią")}${c("Wysokość lotu", top, "MSL, nad poziomem morza")}</div><div class="hi"><span>Wysokości w wybranym miejscu</span>${ib('hoehe', "MSL i AGL")}</div>`;
}
const refSel = () => `<div class="fhc"><label class="fh"><span><b>Moja wysokość lotu</b><small>Wiatr na wysokości liczy się dotąd, nad ziemią</small></span><select id="fh">${REFS.map(v => `<option value="${v}"${v === REF ? ' selected' : ''}>${hgt(v === REF0 ? 470 : v)}</option>`).join('')}</select></label>${heights()}</div>`;
document.addEventListener('change', e => { if (e.target.id !== 'fh') return; setRef(+e.target.value); store.set('ref', REF); render(''); $('#fh').focus({ preventScroll: true }); });
const shown = d => d.wins.length ? inWin(d) : d.rows;
const worst = J => J.slice().sort((a, b) => (b.sh.v - b.gi) - (a.sh.v - a.gi))[0];
function danger(W) { // Scherwind und CAPE immer zeigen, auch wenn nichts anliegt
  const J = W.filter(r => r.sh), C = W.map(r => r.cap).filter(v => v != null), c = C.length ? Math.max(...C) : null, l = c == null ? 'n' : c > 500 ? 2 : c > 200 ? 1 : 0;
  return `<div class="kx"><div><span>Uskok wiatru</span><b>${J.length ? spans(J.map(r => r.T)) : "Brak"}</b>${J.length ? `<small>${shearT(worst(J).sh)}</small>` : ''}<em class="t${J.length ? 1 : 0}">${J.length ? "Ostrożnie" : "Dobrze"}</em></div><div><span>CAPE</span><b>${c == null ? '–' : r0(c)}</b><em class="t${l}">${c == null ? "brak danych" : ["Spokojnie", "Ostrożnie", "Za dużo"][l]}</em></div></div><p class="s kn"><span>Turbulencje do ${hgt(300)} i energia burzowa</span>${ib('scher', "Uskok wiatru i CAPE")}</p>`;
}
function kpis(d) { // Höchstwerte im Flugfenster, sonst der angezeigten Stunden
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, W = shown(d);
  return `<div class="kpi">${[['g', "Ziemia", 'ground'], ['gu', "Porywy", 'gust'], ['alt', "Wiatr wys.", 'alt']].map(([f, n, k]) => { const v = Math.max(...W.map(r => r[f])), l = lv(v, k); return `<div><span>${n}</span><b>${wv(v)}</b><em class="t${l}">${["Dobrze", "Granica", "Za dużo"][l]}</em></div>`; }).join('')}</div><p class="s">Najwyższe wartości w km/h ${d.wins.length ? "w oknie lotnym" : "w pokazanych godzinach"}${ib('kpi', "Ziemia, porywy, wiatr na wysokości")}</p>${danger(W)}`;
}
const votes = d => { const a = d.models.filter(m => m.v !== '?' && USE.includes(m.m)); return ['JA', 'VIELLEICHT', 'NEIN'].map(v => [a.filter(m => m.v === v).length, VT[v]]).filter(x => x[0]).map(x => `${x[0]}× ${x[1]}`).join(', '); };
function hero(d, days, old) {
  const best = d.rows.filter(r => r.tier === 'best'), re = reasons(d); let w = '', p = [];
  if (d.wins.length) {
    w = when(d);
    p.push(best.length ? `<b>Najlepiej ${spans(best.map(r => r.T))}</b>` : "Tylko godziny graniczne");
    const b = best[0] || d.rows.find(r => r.tier === 'mid' || r.tier === 'marg');
    if (b && b.dir != null) p.push(b.g < 4 ? `Kierunek startu: prawie bez wiatru (${wv(b.g)} km/h z ${dirN(b.dir)})` : `Start pod ${dirN(b.dir)} (${r0(b.dir)}°), ziemia ${wv(b.g)} km/h`);
    const x = misfit(d, place.dirs); if (x) p.push(`<b>Uwaga: wiatr z ${x.from} nie pasuje do twojego miejsca${x.when && `, ${x.when}`}</b>`);
    if (calm(d)) p.push(calm(d));
    const M = d.rows.filter(r => r.mos && ['best', 'mid', 'marg'].includes(r.tier)), mx = k => Math.max(...M.map(r => r.mos[k] ?? 0));
    if (!USE.includes('mos') && M.length && (mx('g') > LIM.ground[1] || mx('gu') > LIM.gust[1])) p.push(`<b>Uwaga: MOSMIX przewiduje więcej wiatru, przy ziemi do ${wv(mx('g'))}${mx('gu') ? `, porywy do ${wv(mx('gu'))}` : ''} km/h</b>`);
    const J = inWin(d).filter(r => r.sh), top = J.length && worst(J); if (top) p.push(`<b>Uwaga, uskok wiatru ${spans(J.map(r => r.T))}: przy ziemi ${wv(top.gi)} km/h, ${shearT(top.sh)}</b>`);
    const F = inWin(d), miss = [['norain', "Deszcz"], ['nostorm', "Burza"]].filter(([k]) => F.some(r => r.probs[k])).map(x => x[1]); if (F.length && F.some(r => r.vis == null && !r.probs.vis)) miss.push("Widoczność");
    if (miss.length) p.push(`<b>Brak danych: ${miss.join(', ')}. Sprawdź samodzielnie</b>`);
    if (F.some(r => r.probs.gdis)) p.push(`<b>Uwaga: inne modele pokazują porywy do ${wv(Math.max(...F.map(r => (r.probs.gdis || [0, 0])[1])))} km/h</b>`);
    if (d.unsure) p.push("Modele niezgodne co do wiatru na wysokości, sprawdź ponownie tuż przed lotem");
  } else if (d.v === 'NEIN') w = re.length && re[0].L === 2 ? re[0].t : "Brak spokojnego okna od 2 godzin";
  else if (d.v === 'VORBEI') w = "Na dziś jest już za późno";
  else if (d.v === '?' && dark(d)) w = "Za mało światła dziennego na okno lotne";
  else if (d.v === '?') w = "Serwis pogodowy podaje za mało danych na ten dzień";
  const core = d.models.filter(m => m.v !== '?' && USE.includes(m.m)), yes = core.filter(m => m.v === 'JA').length, no = core.filter(m => m.v === 'NEIN').length;
  if (d.v === 'JA' && no >= core.length / 2) p.push(`<b>Uwaga: ${no} z ${core.length} modeli mówi Nie dla wiatru</b>`);
  else if (d.v !== 'VORBEI' && core.length) { p.push("Modele wiatru: " + votes(d)); };
  if (d.sure) p.push(`Jeszcze ${d.k} dni, to tylko ${d.sure}`);
  const nx = days.find(x => x.k > d.k && x.v === 'JA') || days.find(x => x.k > d.k && x.v === 'VIELLEICHT');
  if (!d.wins.length) p.push(nx ? `Następne okno: <b>${dname(nx)}, ${when(nx)}</b>${nx.v === 'VIELLEICHT' ? " (może)" : ''}` : "Potem w prognozie nie widać okna");
  return `<div id="hero" class="${old || d.v === '?' ? 'x' : d.v}">${LAND}${WING}<div class="q">Lotnie ${dname(d)}, ${new Date(d.day).getUTCDate()}.${new Date(d.day).getUTCMonth() + 1}?</div><div class="v${VT[d.v].length > 6 ? ' l' : ''}">${VT[d.v]}</div><div class="w">${w}</div>${p.map(x => `<p>${x}</p>`).join('')}${timeline(d)}</div>`;
}
const dt = ms => { const t = toLocal(ms), k = Math.round((dayStart(t) - dayStart(nowL())) / 864e5); return `${k === 0 ? "dzisiaj" : k === 1 ? "jutro" : k === -1 ? "wczoraj" : WD[new Date(t).getUTCDay()]} ${hm(t)}`; };
const amt = s => esc(s).replace(/km\/h/g, 'km&#47;h'); // amtlicher Text: Einheit nicht umrechnen
const cap = s => s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function alerts() { // Amtliche Warnungen, abgelaufene fallen weg
  const n = window.__now || Date.now(), W = (raw.warn || []).filter(a => !a.b || a.b > n);
  if (raw.warnErr) return `<div class="warn">Nie udało się sprawdzić oficjalnych ostrzeżeń. Przed startem zajrzyj na ${ext('https://www.dwd.de/warnungen', 'dwd.de/warnungen')}.</div>`;
  if (!W.length) return '';
  return `<section class="dw s${W[0].s}"><div class="dh">${ico('note')}<b>${W.length > 1 ? "Oficjalne ostrzeżenia" : "Oficjalne ostrzeżenie"} (DWD)</b>${ib('dwd', "Oficjalne ostrzeżenia")}</div>${W.slice(0, 5).map(a => `<div><b>${amt(cap(a.e))}</b><span>${a.a > n ? "od " + dt(a.a) : "obowiązuje teraz"}${a.b ? `, do ${dt(a.b)}` : a.a > n ? " h" : ''}</span><p>${amt(a.t)}</p></div>`).join('')}${W.length > 5 ? `<p>i ${W.length - 5} więcej</p>` : ''}</section>`;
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
  const n = window.__now || Date.now(), m = raw.cur, box = (t, x = '') => `<section class="ms">${head('gauge', "Zmierzone teraz", t, 'jetzt')}${x}${place.web ? `<button class="btn g mb" data-ow><span>Moja stacja pogodowa</span><small>${esc(siteOf(place.web))}</small></button>` : "<button class=\"lk\" data-aw>+ Moja stacja pogodowa</button>"}</section>`;
  if (raw.curErr) return box("Nie udało się pobrać pomiarów");
  if (m === undefined) return '';
  if (!m) return box("Brak odpowiedniej stacji z pomiarem wiatru w promieniu 30 km");
  if (n - m.at > 75 * MIN) return box("Brak aktualnego pomiaru, odśwież");
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, c = nowCheck(m, raw, n), far = Math.abs(m.dz) > 150;
  const txt = far ? `Stacja leży ${hgt(Math.abs(m.dz))} ${m.dz > 0 ? "wyżej" : "niżej"} niż twoje miejsce, wiatr może tam być zupełnie inny.` : !c ? '' : `${c.c > 0 ? "<b class=\"t2\">Wieje mocniej niż w prognozie</b>" : c.c < 0 ? "Wieje słabiej niż w prognozie" : "Zgadza się z prognozą"} (${wv(c.g)}, porywy ${wv(c.gu)} km/h)`;
  return box(`${esc(m.name)}, ${r0(m.km)} km stąd, ${hm(toLocal(m.at))}`, `<div class="mw"><div><span>Wiatr</span><b>${wv(m.g)}</b><em class="t${far ? 'n' : lv(m.g, 'ground')}">km/h</em></div><div><span>Porywy</span><b>${wv(m.gu)}</b>${m.gu == null ? "<em class=\"tn\">brak</em>" : `<em class="t${far ? 'n' : lv(m.gu, 'gust')}">km/h</em>`}</div><div><span>Kierunek</span><b>${dirN(m.d) || '–'}</b>${arrow(m.d)}</div></div>${txt ? `<p class="s">${txt}</p>` : ''}`);
}
const shearT = s => s.from != null ? `wiatr do ${hgt(s.z)} skręca z ${dirN(s.from)} na ${dirN(s.to)}` : `na ${hgt(s.z)} już ${wv(s.v)} km/h`;
const TL = { best: "Najlepiej", mid: "Dobrze", marg: "Granicznie", no: "Nielotnie", short: "Okno za krótkie" };
function hours(d) {
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2', R = d.rows;
  const line = (n, f) => `<tr><th scope="row">${n}</th>${R.map(f).join('')}</tr>`;
  return `<section>${head('gauge', "Godzina po godzinie", "km/h. Wiatr na wysokości: najsilniejszy wiatr do " + refT() + " nad ziemią. Czas lokalny", 'hours')}<div class="sc"><table class="m">
<tr><th>Godz.</th>${R.map(r => `<td class="${r.show}" title="${TL[r.show]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line("Kierunek", r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line("Ziemia", r => `<td class="${lv(r.g, 'ground')}">${wv(r.g)}</td>`)}${line("Porywy", r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${wv(r.gu)}</td>`)}
${line("Wiatr wys.", r => `<td class="${lv(r.alt, 'alt')}">${wv(r.alt)}</td>`)}${line("Deszcz %", r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line("Widocz. km", r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line('Temp °C', r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.show === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  uhr: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.5V12l3 2',
  team: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6', range: 'M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Objaśnienie: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = (store.get('open') || []).filter(x => x !== 'weit'); // aufgeklappte Karten, bleibt gespeichert
let WO = store.get('weit') === true; // Reichweite auf der Seite Flug, unabhängig von „Alle Karten“
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${(f === 'weit' ? WO : OPEN.includes(f)) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (f === 'weit') { if (WO !== e.target.open) { WO = e.target.open; store.set('weit', WO); } reachMap(true); return; } if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); if (f === 'orte' && e.target.open) { overview(); ovDraw(); } }, true);
const FOLDS = ['orte', 'mos', 'therm', 'wolken', 'air', 'tprof', 'tempo', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? "Zwiń wszystkie karty" : "Rozwiń wszystkie karty";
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
$('#vn').textContent = `Wersja ${NEU}: co nowego?`; $('#vn').onclick = () => info('neu'); $('#si').onclick = () => info('si'); $('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  si: () => ["Czy aplikacja jest bezpieczna?", li(["<b>Kto za tym stoi?</b> Pilot paralotni z napędem. Aplikacja to projekt hobbystyczny, zaprogramowany z pomocą AI (Claude). Jest darmowa i bez reklam.",
    "<b>Jakie dane?</b> Bez konta, bez śledzenia, bez własnego serwera. Miejsca i ustawienia zostają w telefonie. Tylko współrzędne i szukane hasła trafiają do serwisów pogody i map. Więcej w „Prywatność”.",
    native ? "<b>Jakie uprawnienia?</b> Internet, powiadomienia i lokalizacja. Lokalizacja tylko po dotknięciu „Użyj bieżącej lokalizacji”. Brak dostępu do kontaktów, zdjęć, wiadomości i mikrofonu." : "<b>Jakie uprawnienia?</b> Tylko lokalizacja, i to tylko gdy dotkniesz „Użyj bieżącej lokalizacji” i na to pozwolisz. Nic nie jest instalowane, aplikacja działa w przeglądarce.",
    "<b>Gdzie się znajduje?</b> Na GitHubie. Każdy może ją tam pobrać, zmieniać może ją tylko autor.",
    ...(native ? ["<b>Dlaczego Android ostrzega przy instalacji?</b> Bo aplikacja nie pochodzi ze Sklepu Play. Tak jest z każdą taką aplikacją. Pobieraj ją tylko z oficjalnej strony. Android przyjmuje tylko aktualizacje podpisane tym samym kluczem.", "<b>Sprawdź samodzielnie:</b> plik instalacyjny możesz sprawdzić wieloma skanerami antywirusowymi na virustotal.com. Albo użyj wersji w przeglądarce, wtedy nic nie jest instalowane."] : [])])],
  ds: () => ["Prywatność", `<p>Aplikacja nie ma konta, reklam ani analizy twojego zachowania. Twórca nie otrzymuje od ciebie żadnych danych, chyba że sam napiszesz do niego e-mail.</p>${li(["<b>Na telefonie</b> zostają twoje miejsca, trasy, ustawienia i ostatnie dane pogodowe." + (native ? " Po odinstalowaniu są usuwane." : " Jeśli usuniesz aplikację z ekranu początkowego lub dane witryn w Safari, przepadną."), "<b>Lokalizacja:</b> tylko gdy dotkniesz „Użyj bieżącej lokalizacji”, nigdy w tle. Miejsce możesz też wybrać ręcznie.", "<b>Współrzędne</b> zapisanych miejsc i celów trafiają szyfrowane do Open-Meteo i Bright Sky, aby mogły dostarczyć pogodę." + (native ? " Z widżetem lub powiadomieniami dzieje się to także w tle." : ''), "<b>Mapy i nazwy miejsc</b> pochodzą z OpenStreetMap, także mapa zasięgu. Wyszukiwanie miejsc pochodzi z Open-Meteo i OpenStreetMap.", "<b>Przyciski do innych stron</b> (Windy, mosmix.de, Google Maps, twoja stacja pogodowa) otwierają się poza aplikacją." + (native ? " Jeśli udostępnisz krótki link z Google Maps, aplikacja odczyta go w Google." : ''), ...(native ? ["<b>Nowe wersje:</b> przy otwarciu aplikacja pyta GitHub, czy jest aktualizacja. Nie przesyła przy tym żadnych miejsc."] : []), native ? "Ze względów technicznych wszystkie te usługi widzą twój <b>adres IP</b>." : "Ze względów technicznych wszystkie te usługi i dostawca tej strony widzą twój <b>adres IP</b>."])}<!--ANBIETER-->`],
  lz: () => ["Źródła i licencje", `${li([`<b>Pogoda:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, z danymi DWD, ECMWF, Météo-France, NOAA i UK Met Office`, `<b>MOSMIX, pomiary i oficjalne ostrzeżenia:</b> ${ext('https://www.dwd.de/', "Niemiecka służba meteo (DWD)")}, ${ext(BY, 'CC BY 4.0')}, przez ${ext('https://brightsky.dev/', 'Bright Sky')}. Wartości są przeliczone i zaokrąglone na potrzeby aplikacji.`, `<b>Mapa i nazwy miejsc:</b> ${ext('https://www.openstreetmap.org/copyright', "© współtwórcy OpenStreetMap")}, ODbL`, `<b>Wyświetlanie mapy:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, licencja BSD-2, © Volodymyr Agafonkin, CloudMade`])}<p>Ocenę (Tak, Może, Nie) oblicza sama aplikacja. Nie pochodzi od serwisów pogodowych.</p>`],
  lang: () => ["Język", `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  orte: () => ["Moje miejsca", `<p>Wszystkie zapisane miejsca z dziś i jutro jedno pod drugim. Od razu widzisz, gdzie możesz latać.</p><p>Poniżej podane jest okno lotu. Dotknij, aby przejść do miejsca. Nowe miejsca dodasz przez <b>Zmień miejsce</b>, najwyżej 6.</p><p>Oceniana jest tylko pogoda w samych miejscach, nie na trasie między nimi.</p>`],
  hoehe: () => ["MSL i AGL", `${li(["<b>MSL:</b> wysokość nad poziomem morza (n.p.m.). Tak podawane są wysokości na mapach lotniczych.", "<b>AGL:</b> wysokość nad ziemią, tutaj zawsze od twojego miejsca. Samo miejsce leży więc na 0 m AGL."])}<p>Obliczenie: wysokość miejsca plus wysokość lotu nad ziemią daje wysokość nad poziomem morza.</p><p>Wysokość miejsca pochodzi z modelu terenu o siatce około 90 m. W stromym terenie może wyraźnie odbiegać. Gdy lecisz nad niższym lub wyższym terenem, zmienia się twoja odległość od ziemi.</p><p>Wartości są zaokrąglone i nie nadają się do granic przestrzeni powietrznej. Do tego służą wysokościomierz i aktualna mapa.</p>`],
  app: () => ["Jak czytać aplikację", `<p><b>Dla pilotów paramotorowych</b> w całej Europie, najdokładniej w Niemczech i krajach sąsiednich.</p><p><b>Zawsze sprawdź pogodę samodzielnie.</b> Aplikacja to tylko pomoc, wszystkie dane są bez gwarancji.</p><p>U góry widać, czy w wybranym dniu możesz latać:</p>${li(["<b>Tak:</b> co najmniej 2 godziny z rzędu wszystko jest na zielono (pod koniec dnia wystarczy 1 godzina).", "<b>Może:</b> jest okno, ale niektóre wartości są graniczne.", "<b>Nie:</b> brak wystarczającego okna.", "<b>Po czasie:</b> na dziś jest już za późno."])}<p>Karty poniżej pokazują najważniejsze w jednym wierszu. Dotknięcie je rozwija i tak zostaje, aż je zamkniesz.</p><p>W <b>Zmień miejsce</b> widzisz wszystkie swoje miejsca z dziś i jutrem. Dotknięcie zmienia miejsce, przez <b>Usuń miejsca</b> robisz porządek. Tam podajesz też, przy jakich <b>kierunkach wiatru</b> możesz startować. Jeśli wiatr nie pasuje, aplikacja ostrzega. Nie zmienia to Tak, Może lub Nie.</p><p>U góry wybierasz dzień. Od 3 dni naprzód to tylko tendencja.</p><p><b>Modele wiatru</b> liczą, ile modeli pogody samodzielnie mówi Tak, Może lub Nie. Im bardziej zgodne, tym pewniej.</p><p><b>Start pod SW</b> oznacza: wiatr wieje z południowego zachodu i startujesz w tym kierunku.</p><p>Wszystkie <b>godziny</b> to czas lokalny wybranego miejsca, nie UTC. W NOTAM i oficjalnej pogodzie lotniczej jest UTC: w Europie Środkowej zimą dodaj 1 godzinę, latem 2.</p><p><b>Miejsce</b> zmieniasz przyciskiem tuż pod tytułem.</p><p>Strzałką u góry po prawej pobierasz nowe dane. „Stan” pokazuje, z kiedy są.</p>`],
  jetzt: () => ["Zmierzone teraz", `<p>Rzeczywisty pomiar najbliższej stacji niemieckiej służby meteo, która mierzy wiatr. To nie prognoza.</p>${li(["<b>Wiatr:</b> średnia z ostatnich 10 minut na wysokości 10 m.", "<b>Porywy:</b> najsilniejszy poryw ostatniej godziny.", "<b>Porównanie:</b> w nawiasie jest to, co ICON przewiduje na teraz. Jeśli pomiar wyraźnie odbiega, prognoza w tej chwili się nie zgadza."])}<p>Stacja nie stoi na twoim miejscu. Im dalej i im bardziej pagórkowato, tym mniej warta jest ta wartość. Na miejscu zawsze sam spójrz na rękaw.</p><p>Stacje są prawie tylko w Niemczech i blisko granicy. Wartości mają często 15 do 45 minut.</p><p><b>Moja stacja pogodowa:</b> dotknij „+ Moja stacja pogodowa” i wklej link do stacji. Przycisk otwiera ją w przeglądarce. Jej wartości nie liczą się do Tak lub Nie.</p>`],
  dwd: () => ["Oficjalne ostrzeżenia", `<p>Te ostrzeżenia wydaje niemiecka służba meteo dla twojej gminy, aplikacja pokazuje jej angielski tekst bez zmian.</p>${li([col('f1', "Żółty:") + " ostrzeżenie pogodowe", col('fo2', "Pomarańczowy:") + " istotne zjawiska", col('f2', "Czerwony:") + " gwałtowna pogoda"])}<p>Nie zmieniają Tak lub Nie, bo często dotyczą tylko części gminy lub większych wysokości. Dlatego przeczytaj tekst. Ostrzeżenia są tylko dla Niemiec. Nie pojawiają się w widżecie ani w powiadomieniach.</p>`],
  tl: () => ["Przebieg dnia", `<p>Każde pole to jedna godzina. Liczba to godzina rozpoczęcia: <b>15</b> oznacza od 15:00 do 16:00.</p>${li([col('best', "Najlepiej:") + " najspokojniejsze godziny", col('mid', "Dobrze:") + " wszystko zielone, ale bliżej twoich granic", col('marg', "Granicznie:") + " co najmniej jedna wartość jest żółta", col('no', "Nielotnie:") + " co najmniej jedna wartość jest czerwona", col('short', "Okno za krótkie:") + " godzina pasuje, ale za mało z rzędu"])}<p>Dla dzisiaj widzisz tylko pozostałe godziny. Pokazany jest czas od około 30 minut przed wschodem do 30 minut po zachodzie słońca.</p>`],
  kpi: () => ["Ziemia, porywy, wiatr na wysokości", `<p>Najwyższe wartości w oknie lotnym. Jeśli go nie ma, liczą się wszystkie pokazane godziny.</p>${li([`<b>Ziemia:</b> średni wiatr na wysokości 10 m. Dobrze do ${wl(LIM.ground[0])}, granica do ${wl(LIM.ground[1])} km/h.`, `<b>Porywy:</b> krótkie szczyty wiatru przy ziemi. Dobrze do ${wl(LIM.gust[0])}, granica do ${wl(LIM.gust[1])} km/h.`, `<b>Wiatr na wysokości:</b> najsilniejszy wiatr do twojej wysokości lotu, teraz ${refT()} nad ziemią. Dobrze do ${wl(LIM.alt[0])}, granica do ${wl(LIM.alt[1])} km/h.`])}<p><b>Wysokość lotu</b> ustawiasz w ustawieniach. Liczy się nad ziemią, od twojego startowiska. Wybierz największą wysokość, na jaką chcesz się wznieść: wyżej zwykle wieje mocniej, więc wynik będzie surowszy. Dotyczy też widżetu i powiadomień.</p><p>Granice możesz zmienić w ustawieniach.</p>`],
  neu: () => [`Nowości w wersji ${NEU}`, li(["<b>Nowa zakładka Lot (beta):</b> wybierz cel i sprawdź, czy dolecisz tam i z powrotem, z pogodą w obu miejscach, najlepszą wysokością i godziną startu.", "<b>Prosty lub Rozszerzony:</b> w „Rozszerzony” zaplanujesz do 5 punktów pośrednich z lądowaniem, przerwą i tankowaniem.", "<b>Udostępnij lot:</b> wyślij plan z godzinami innym pilotom lub rodzinie.", "<b>Moje trasy:</b> zapisz do 10 tras i wymieniaj się nimi jako pliki, także z innymi aplikacjami (GPX, CUP, KMZ).", "<b>Zasięg:</b> mapa z twoim zasięgiem jest teraz w zakładce Lot w „Rozszerzony”.", "<b>Przesuwanie:</b> między Pogodą, Lotem i Ustawieniami możesz też przesuwać palcem w bok.", "<b>Temperatura na wysokości:</b> nowa karta na stronie Pogoda, z informacją o inwersji.", "<b>Od wersji 3.1:</b> gdy brakuje wartości deszczu lub burz, aplikacja mówi najwyżej Może."])],
  scher: () => ["Uskok wiatru i CAPE", `<p><b>Uskok wiatru:</b> jeśli wiatr do ${hgt(150)} wzrasta o co najmniej ${wl(15)} km/h, do ${hgt(300)} o ${wl(20)} km/h albo mocno skręca, aplikacja ostrzega. Pomiędzy może być turbulentnie, a w górze gorzej lecisz pod wiatr. Typowe rano i wieczorem. Samo ostrzeżenie nie wpływa na Tak lub Nie.</p><p><b>CAPE:</b> energia dla burz i silnej termiki. Poniżej 200 spokojnie, od 200 ostrożnie, powyżej 500 nielotnie.</p><p>Pokazana jest najwyższa wartość w oknie lotu. Jeśli go nie ma, liczą się wszystkie pokazane godziny. Uskok wiatru pochodzi z modelu ICON, który nie zna lokalnych efektów przy wzgórzach i skrajach lasu.</p>`],
  hours: () => ["Godzina po godzinie", `<p>Każda kolumna to jedna godzina. Przesuń w lewo, aby zobaczyć kolejne.</p>${li(["<b>Kierunek:</b> litery mówią, skąd wieje wiatr (N = północ, E = wschód, S = południe, W = zachód). Strzałka pokazuje, dokąd wieje. Czerwony oznacza: nie pasuje do kierunków podanych dla tego miejsca.", `<b>Porywy:</b> kolor uwzględnia też porywistość, czyli porywy minus wiatr. Dobrze do ${wl(LIM.spread[0])}, granica do ${wl(LIM.spread[1])} km/h.`, "<b>Wiatr na wysokości:</b> środkowa wartość wybranych modeli na twojej wysokości lotu. Jeśli niżej wieje mocniej, liczy się mocniejsza wartość.", "<b>Deszcz:</b> prawdopodobieństwo. Od 30 % żółty, od 60 % lub przy prognozowanym deszczu czerwony.", "<b>Widoczność:</b> poniżej 3 km żółta, poniżej 1,5 km lub przy mgle czerwona. Kreska oznacza: brak danych."])}`],
  why: () => ["Dlaczego?", `<p>Tu widać, które wartości utrudniają dzień i o jakich godzinach.</p>${li([col('f2', "Za dużo:") + " w tych godzinach nielotnie", col('f1', "Granica:") + " możliwe, ale ostrożnie"])}<p><b>Porywistość</b> to różnica między porywami a średnim wiatrem. Duża różnica oznacza niespokojne powietrze.</p>`],
  air: () => ["Wiatry na wysokości", `<p>Dotknij godziny u góry. Każdy pasek pokazuje wiatr na tej wysokości nad ziemią, im dłuższy, tym silniejszy.</p>${li([`Linie przerywane to twoje granice: ${wl(LIM.alt[0])} i ${wl(LIM.alt[1])} km/h.`, `Na wysokości ${hgt(10)} obowiązują twoje granice wiatru przy ziemi: ${wl(LIM.ground[0])} i ${wl(LIM.ground[1])} km/h.`, "Strzałka pokazuje, dokąd wieje wiatr. Litery mówią, skąd wieje."])}<p><b>Uskok wiatru:</b> jeśli wiatr do ${hgt(150)} wzrasta o co najmniej ${wl(15)} km/h, do ${hgt(300)} o ${wl(20)} km/h albo mocno skręca, aplikacja ostrzega. Pomiędzy może być turbulentnie, a w górze gorzej lecisz pod wiatr. Typowe rano i wieczorem. Samo ostrzeżenie nie wpływa na Tak lub Nie.</p><p>Dla Tak lub Nie liczy się wiatr do twojej wysokości lotu, teraz ${refT()} nad ziemią. Wyższe poziomy są tylko informacyjne.</p>`],
  tempo: () => ["Twoja prędkość", `<p>Tak szybko lecisz względem ziemi, gdy lecisz dokładnie pod wiatr lub dokładnie z wiatrem. Godzinę wybierasz przy wiatrach na wysokości.</p>${li([col('f0', `od ${wl(20)} km/h:`) + " dobrze wrócisz", col('f1', `${wl(10)} do ${wl(20)} km/h:`) + " powrót trwa długo, zaplanuj paliwo", col('f2', `poniżej ${wl(10)} km/h:`) + " prawie lub wcale nie lecisz do przodu"])}<p>Przy liczbie ujemnej znosiłoby cię do tyłu.</p><p>${VS ? `<b>Trymery zamknięte</b> to twoja wolna prędkość (${wv(VA)} km/h), <b>otwarte</b> to szybka, z otwartymi trymerami lub na speedzie (${wv(VS)} km/h).` : `Obliczono dla prędkości własnej ${wv(VA)} km/h.`} ${VA === 38 || VS === vsOf(null) ? "Wartości początkowe to tylko szacunki, każde skrzydło jest inne." : ''} Dla każdego ustawienia trymerów zmierz GPS-em raz pod wiatr i raz z wiatrem: średnia to twoja wartość. Wpiszesz ją w ustawieniach.</p><p>Powrót planuj raczej z wolną prędkością, wtedy z otwartymi trymerami masz jeszcze rezerwę. Jak ustawiać trymery i przyspieszać w turbulencji, opisuje instrukcja twojego skrzydła.</p>`],
  cmp: () => ["Porównanie modeli", `<p>Każdy model pogody liczy inaczej. Jeśli paski leżą blisko siebie, prognoza jest pewniejsza.</p>${li(["<b>ICON (D2/EU):</b> niemiecka służba meteo, przez pierwsze 2 dni bardzo dokładny w Niemczech i okolicy", "<b>AROME/ARPEGE:</b> Francja, we Francji i okolicy również bardzo dokładny", "<b>ECMWF:</b> model europejski, dobry na kilka dni naprzód", "<b>GFS:</b> USA, raczej zgrubny", "<b>UKMO:</b> Wielka Brytania, na początku wyłączony", "<b>MOSMIX:</b> prognoza punktowa DWD dla najbliższej stacji, na początku wyłączona"])}<p><b>Przełącznikami</b> decydujesz, które modele liczą się dla Tak, Może lub Nie:</p>${li(["Dla wiatru na wysokości obowiązuje środkowa wartość wszystkich włączonych modeli. Z kilkoma jest pewniej, bo jeden odstający mniej znaczy.", "Wiatr przy ziemi i porywy pochodzą z ICON. Jeśli wyłączysz ICON, obowiązuje środkowa wartość pozostałych.", "MOSMIX liczy się tylko dla ziemi i porywów, i tylko gdy przewiduje tam więcej wiatru. Często jest surowszy.", "Deszcz, chmury i temperatura pochodzą zawsze z ICON, termika z GFS."])}<p>Pasek sięga od najsłabszego do najsilniejszego wiatru na wysokości w ciągu dnia. Tak, Może i Nie oceniają tu tylko wiatr, nie deszcz ani mgłę.</p>`],
  sun: () => ["Słońce", li(["<b>Wschód i zachód</b> dla twojego miejsca. Pomarańczowy punkt pokazuje, gdzie jest teraz słońce.", "<b>+30 min:</b> 30 minut po zachodzie słońca. Dłużej okna lotne w aplikacji nie trwają.", "<b>Zmierzch:</b> koniec zmierzchu cywilnego, potem robi się naprawdę ciemno."])],
  tprof: () => ["Temperatura na wysokości", `<p>Linia pokazuje, jak ciepło jest na danej wysokości nad ziemią. Dotknij godziny u góry.</p>${li(["<b>Zwykle</b> im wyżej, tym zimniej, około 0,6 do 1 stopnia na 100 m. Widzisz więc, jak ciepło się ubrać. Dochodzi jeszcze pęd powietrza.", "<b>Inwersja:</b> tu im wyżej, tym cieplej zamiast zimniej. Poniżej powietrze jest zwykle spokojne, ale często zamglone. Na granicy wiatr może się nagle zmienić.", "<b>Niebieskie punkty:</b> tam jest poniżej 0 stopni. W chmurach i deszczu może wtedy tworzyć się lód."])}<p>Wartości pochodzą z modelu ICON. Często nie wykrywa on cienkich warstw zimnego powietrza w dolinach. Ta karta nie wpływa na tak lub nie.</p>`],
  wolken: () => ["Chmury", `<p>Karta pokazuje niebo w przekroju: u góry chmury wysokie, na dole niskie. Liczba mówi, ile procent nieba jest zakryte.</p>${li(["<b>Niskie chmury</b> są dla ciebie najważniejsze. Ograniczają, jak wysoko możesz lecieć.", "<b>Chmury średnie i wysokie</b> prawie nie przeszkadzają, ale osłabiają termikę.", "<b>Razem</b> to nie suma, bo warstwy się nakładają.", "<b>Podstawa:</b> zgrubny szacunek nad ziemią z temperatury i punktu rosy. Pojawia się od 20 % niskich chmur i przy niskim stratusie często jest błędna. Żółty oznacza: możliwe, że bardzo nisko."])}<p>Przed startem zawsze sam spójrz w górę.</p>`],
  mos: () => ["MOSMIX na miejscu", `<p>MOSMIX to prognoza punktowa niemieckiej służby meteo. Bierze modele ICON i ECMWF i koryguje je doświadczeniem z rzeczywistych pomiarów, dla stacji w twojej okolicy.</p>${li(["Kolorowy wiersz to MOSMIX, poniżej dla porównania ICON na szaro.", "Jeśli oba mówią to samo, prognozie można bardziej zaufać.", "Jeśli MOSMIX przewiduje w oknie lotnym więcej wiatru, niż pozwalają twoje granice, u góry pojawia się ostrzeżenie.", "Stacja może leżeć bardziej odsłonięta lub osłonięta niż twoje startowisko."])}<p>MOSMIX wpływa na Tak, Może lub Nie tylko wtedy, gdy włączysz go w porównaniu modeli. Nie podaje wiatru na wysokości. Dla każdego miejsca aplikacja sama szuka najbliższej stacji do 30 km. Jeśli jej nie ma, tej karty brakuje.</p>`],
  therm: () => ["Termika", `<p>Słońce nagrzewa ziemię, a ciepłe powietrze unosi się bąblami. Na motoparalotni czujesz to jako szarpanie, wznoszenie i opadanie.</p>${li([`${col('h0', "Spokojnie:")} prawie nic nie czuć, przyjemnie do latania z silnikiem.`, `${col('h1', "Słaba:")} od ${de(TH[0])} m/s, trochę buja.`, `${col('h2', "Umiarkowana:")} od ${de(TH[1])} m/s, wyraźnie niespokojnie, mniej przyjemnie.`, `${col('h3', "Silna:")} od ${de(TH[2])} m/s, możliwa silna turbulencja, lepiej poczekać na spokojniejsze godziny.`])}<p>Liczba to średnia. Pojedyncze kominy mogą być około dwa razy silniejsze. Obliczone z nagrzewania ziemi i wysokości wymieszanego powietrza w modelu GFS, stopnie to moja wartość orientacyjna.</p><p>Silna termika jest traktowana jako graniczna, wtedy jest najwyżej „Może”. „Najlepiej” zawsze woli spokojne godziny. Spokojnie jest zwykle wcześnie rano i wieczorem.</p><p>Także wiatr nad drzewami i wzgórzami powoduje niespokojne powietrze. To widać w „Porywy”, nie tutaj.</p>`],
  luft: () => ["Powietrze i chmury", li([`<b>Odczuwalna w locie:</b> najzimniejsza godzina z pędem powietrza, pokazywana do 10 °C.`, "<b>Różnica do punktu rosy:</b> temperatura minus punkt rosy. Im mniejsza, tym wilgotniejsze powietrze. Poniżej 2 °C może powstać mgła.", "<b>Podstawa chmur:</b> zgrubnie obliczona z różnicy do punktu rosy. Przy niskim stratusie często błędna, więc spójrz w górę.", "<b>QNH:</b> ciśnienie na poziomie morza do ustawienia wysokościomierza.", "<b>Izoterma 0 °C:</b> wysokość, od której jest mróz.", "<b>CAPE:</b> energia dla burz i silnej termiki. Poniżej 200 spokojnie, od 200 ostrożnie, powyżej 500 nielotnie."])],
  ziel: () => ["Twój lot", `<p>Aplikacja liczy lot w linii prostej od miejsca do miejsca i na życzenie z powrotem, z pogodą w każdym miejscu o właściwej godzinie.</p>${li(["<b>Start:</b> Każda trasa ma własne miejsce startu, niezależne od miejsca na stronie Pogoda. Przy imporcie jest to pierwszy punkt pliku. Zmienisz je u góry strony Lot.", "<b>Najlepsza wysokość:</b> wyżej zwykle wieje mocniej. Pod wiatr często lepiej lecieć nisko, z wiatrem wysoko. Obliczenia na podstawie ICON.", "<b>Wznoszenie:</b> przyjęto 1,5 m na sekundę.", "<b>Zapas:</b> czas i paliwo zawierają 10 % na zakręty i objazdy.", "<b>Przerwa u celu:</b> bez przerwy zawracasz nad celem. Po przerwie wznosisz się od nowa.", "<b>Punkty pośrednie:</b> do 5 miejsc, nad którymi przelatujesz lub gdzie lądujesz. Strzałkami zmienisz kolejność.", "<b>Tankowanie:</b> podajesz, ile litrów dolewasz na postoju, dodatkowo do reszty w baku. W „Paliwo przy starcie” ustawisz, ile jest w baku przy starcie. Rezerwa zawsze zostaje. Aplikacja nie wie, czy na postoju jest paliwo.", "<b>Kolor linii:</b> Zielony oznacza, że lot jest możliwy. Pomarańczowy to granica, czerwony nie. Szary oznacza brak danych pogodowych. Kolor dotyczy całego lotu.", "<b>Strzałka ↩ na mapie:</b> To twój ostatni punkt zawrócenia. Do tego miejsca możesz przerwać lot i wrócić w linii prostej na miejsce startu, z rezerwą i za dnia. Potem już nie wystarczy. Bez strzałki możesz zawrócić zawsze albo wcale, jest to wtedy podane pod przebiegiem. Przy „Tylko tam” nie ma punktu zawrócenia.", "<b>Lądowanie po drodze:</b> dotknij „Wylądowano” i podaj, ile jest w baku. Potem możesz zmienić resztę lotu lub zaplanować prosty powrót.", "<b>Moje trasy:</b> do 10 tras, każda z miejscem startu, punktami pośrednimi i tankowaniem. Możesz importować pliki z innych aplikacji (GPX, CUP, KMZ, KML). Długie trasy aplikacja skraca do najważniejszych punktów. Jeśli plik zawiera tylko miejsca, np. zamki, dotknij ich w swojej kolejności.", "<b>Tak lub Nie:</b> wiatr, porywy, deszcz i widoczność muszą pasować na obu końcach każdego odcinka, według twoich limitów."])}<p><b>Minimalna wysokość w Niemczech:</b> nad miastami i innymi gęsto zaludnionymi obszarami 300 m nad najwyższą przeszkodą w promieniu 600 m, poza tym 150 m nad ziemią lub przeszkodą. Liczy się więc też wieża kościoła czy wiatrak. W innych krajach i obszarach chronionych mogą obowiązywać inne zasady.</p><p>Aplikacja nie zna przestrzeni powietrznych, przeszkód ani zgód na lądowanie. Pogoda między miejscami może być inna.</p>`],
  hilfe: () => ["Jak działa „Lot”", `<p>Tu zobaczysz, czy lot do twojego celu się uda: dystans, czas lotu, paliwo i pogoda w każdym miejscu.</p>${li(["<b>1. Start i cel:</b> Wybierz startowisko i cel. Dotknij, kiedy chcesz wystartować. Zielony pasuje, pomarańczowy jest graniczny, czerwony nie.", "<b>2. Prosty lub Rozszerzony:</b> „Prosty” liczy tylko od startu do celu. „Rozszerzony” dodaje punkty pośrednie, tankowanie, wysokości, zasięg i trasy z innych aplikacji.", "<b>3. Skrzydło i silnik:</b> Prędkość, bak i zużycie wpisujesz raz w ustawieniach.", "<b>4. Mapa:</b> Dotknij jej, aby ją powiększyć."])}<p><b>Beta</b> oznacza: ta część jest nowa i mało sprawdzona. Wszystkie dane bez gwarancji. Przestrzeń powietrzną i pogodę sprawdź samodzielnie.</p><p>To wyjaśnienie znajdziesz zawsze pod „i” obok „Lot”.</p>`],
  weit: () => ["Zasięg", `<p>Tak daleko dolecisz przy tym wietrze <b>tam i z powrotem</b>, z paliwem na powrót i rezerwą.</p>${li(["<b>Najpierw pod wiatr</b> jest bezpieczniej: powrót trwa krócej niż droga tam.", "<b>Najpierw z wiatrem</b> szybko jesteś daleko. Powrót trwa wtedy dużo dłużej, dlatego trzeba wcześnie zawrócić.", "<b>Wiatr:</b> najsilniejszy wiatr na wysokości podczas lotu, do twojej wysokości lotu. Tylko dla czasu zawrócenia przy locie pod wiatr liczy się najsłabszy. Gdy wiatr osłabnie, zabrakłoby ci wiatru w plecy w drodze powrotnej.", "<b>Trymer:</b> z otwartym lecisz szybciej, ale zużywasz więcej paliwa. Przy słabym wietrze zwykle dalej dolecisz z zamkniętym, przy silnym wietrze czołowym otwarty może być lepszy.", "<b>Kształt:</b> przy słabym wietrze obszar jest prawie okrągły. Im silniejszy wiatr, tym węższy wzdłuż wiatru.", "<b>Czas lotu:</b> kończy się z paliwem albo z oknem lotnym, zależnie od tego, co nastąpi wcześniej."])}<p>Obliczenie zakłada lot prosto i na stałej wysokości. Wznoszenie, zakręty, objazdy i podejście do lądowania zużywają dodatkowe paliwo, po to jest rezerwa. Mapa nie sprawdza przestrzeni powietrznej, terenu ani lądowisk.</p><p><b>W powietrzu polegaj na poziomie paliwa, zegarku i GPS, nie na tej mapie.</b></p>`],
  mot: () => ["Moje silniki", `${li(["<b>Paliwo:</b> ile wlewasz na lot, a nie ile się zmieści.", "<b>Zużycie:</b> litry na godzinę w locie poziomym. Tak je zmierzysz: zatankuj do pełna, leć normalnie godzinę, dotankuj. To, co dolejesz, to twoje zużycie.", "<b>Trymer otwarty:</b> szybszy lot zużywa więcej paliwa. Jeśli nie znasz wartości, zostaw pole puste. Aplikacja ostrożnie oszacuje ją z obu prędkości.", "<b>Rezerwa:</b> zostaje w zbiorniku i nie jest wliczana do zasięgu."])}<p>Zużycie zależy też od wagi, skrzydła i trymera. Zmierz kilka razy i przyjmij wyższą wartość.</p><p><b>Kilka silników:</b> dodaj drugi przez „Dodaj kolejny silnik”. Potem dotknij silnika, z którym lecisz.</p><p>Wszystkie dane o paliwie, czasie lotu i zasięgu są bez gwarancji.</p>`],
  links: () => ["Sprawdź przed startem", `<p>Oba przyciski otwierają Windy dla twojego miejsca.</p>${li(["<b>Mapa wiatru:</b> wiatr w całym regionie", "<b>Radar opadów:</b> gdzie teraz pada"])}<p>Aplikacja nie sprawdza przestrzeni powietrznej ani NOTAM. Musisz to zrobić samodzielnie przed każdym lotem.</p>`],
  set: () => ["Granice i skrzydło", `<p>Tu ustalasz, od kiedy wartość robi się żółta lub czerwona. Od tego zależą wszystkie kolory oraz Tak lub Nie.</p>${li(["<b>zielony do:</b> dotąd wszystko w porządku", "<b>żółty do:</b> dotąd granicznie, powyżej czerwony", "<b>Porywistość:</b> porywy minus średni wiatr", "<b>Prędkość własna:</b> twoja prędkość bez wiatru, raz z zamkniętymi i raz z otwartymi trymerami. Tylko dla „Twoja prędkość” i temperatury odczuwalnej, nie dla Tak lub Nie"])}<p><b>Kilka skrzydeł:</b> każde skrzydło ma własne granice i prędkości. Dodaj drugie przez „Dodaj skrzydło”. Potem dotknij skrzydła, na którym latasz. Obowiązuje we wszystkich miejscach.</p><p>„Domyślne” przywraca wszystkie wartości początkowe.</p>`] };
let iq0 = '', hilfZu = false; // zuletzt geöffnete Erklärung; Hilfe in dieser Sitzung schon gezeigt
function hilfe() { if (page !== 'f' || hilfZu || store.get('hilfe') || document.querySelector('dialog[open]')) return; hilfZu = true; info('hilfe'); } // beim ersten Besuch, bis „Verstanden“ getippt ist
function info(k) { const [t, b] = INFO[k](); iq0 = k; $('#ih').textContent = t; $('#ib').innerHTML = ul(b); $('#ix').textContent = k === 'routen' || k === 'oliste' ? "Gotowe" : "Rozumiem"; $('#info').showModal(); $('#ib').scrollTop = 0; }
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
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? "Na co uważać?" : "Dlaczego?", '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? "Za dużo" : /^(norain|nostorm|gdis)$/.test(x.k) ? "Ostrożnie" : "Granica"}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? "Wiatr i deszcz na zielono (widoczność: brak danych)" : "Wiatr, deszcz i widoczność na zielono"}</div><em class="t0">Dobrze</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const hrs = (n, label, body) => `<div class="hrs" style="--c:${Math.ceil(n / (n <= 7 ? 1 : n <= 14 ? 2 : 3))}" role="group" aria-label="${label}">${body}</div>`; // alle Stunden auf einen Blick, in höchstens drei Reihen
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
const TLV = [1500, 1000, 750, 500, 300, 150, 0], gr = t => `${r0(t)}`.replace('-', '−') + '°';
function tempProf(d, T, k, chips) { // Temperatur vom Boden bis 1500 m für dieselbe Stunde wie die Höhenwinde
  const h = raw.models.icon_seamless.hourly, tab = TLV.map(z => [z, d.rows.map(r => tempAt(h, r.i, d.elev, z))]).filter(x => x[1].some(t => t != null)); if (tab.length < 3) return '';
  const all = tab.flatMap(x => x[1]).filter(t => t != null), lo = Math.min(...all) - 1, hi = Math.max(...all) + 1, pc = t => ((t - lo) / (hi - lo) * 100).toFixed(1), n = tab.length, P = tab.map(([z, c], i) => [c[k], i]).filter(p => p[0] != null);
  const inv = inversion(tab.slice().reverse().map(([z, c]) => [z, c[k]])), name = z => z ? hgt(z) : "Ziemia", now = tab.at(-1)[1][k], up = tempAt(h, d.rows[k].i, d.elev, REF);
  return fold('tprof', 'temp', "Temperatura na wysokości", now == null || up == null ? "Od ziemi w górę" : `Przy ziemi ${gr(now)}, na ${refT()} ${gr(up)}`, 'tprof', `<p class="s ld">ICON w °C, wysokość nad ziemią</p>${chips}<div class="tpf"><div class="tpl"><svg viewBox="0 0 100 ${n}" preserveAspectRatio="none" aria-hidden="true">${lo < 0 && hi > 0 ? `<path class="n" d="M${pc(0)} 0V${n}"/>` : ''}<path d="M${P.map(([t, i]) => `${pc(t)} ${i + .5}`).join('L')}"/></svg>${lo < 0 && hi > 0 ? `<s style="left:${pc(0)}%">0°</s>` : ''}</div>${tab.map(([z, c]) => `<div class="tpr"><span>${name(z)}</span><div>${c[k] == null ? '' : `<i${c[k] < 0 ? ' class="f"' : ''} style="left:${pc(c[k])}%"></i>`}</div><b>${c[k] == null ? '–' : gr(c[k])}</b></div>`).join('')}</div>
${inv ? `<p class="sj"><b>Inwersja o ${hr(T)}:00:</b> ${inv.from ? `Od ${hgt(inv.from)} do ${hgt(inv.to)}` : `Od ziemi do ${hgt(inv.to)}`} robi się cieplej zamiast zimniej.</p>` : ''}<details class="tab"><summary>Wszystkie godziny w tabeli</summary><div class="sc"><table class="m"><tr><th>Godz.</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${name(z)}</th>${c.map(t => `<td class="tn">${t == null ? '–' : gr(t)}</td>`).join('')}</tr>`).join('')}</table></div></details>`);
}
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = hrs(d.rows.length, "Wybierz godzinę", d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.show}"></i>${hr(r.T)}</button>`).join(''));
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${hgt(z)}</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? wv(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${wl(v)}</s></u>`).join('');
  const full = `<details class="tab"><summary>Wszystkie godziny w tabeli</summary><div class="sc"><table class="m"><tr><th>Godz.</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${hgt(z)}</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${wv(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [["Trym zamkn.", VA], ["Trym otwarty", VS]] : [["Prędkość", VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => wv(v).replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${hgt(z)}</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${wv(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? "Pod wiatr nie lecisz do przodu" : !VS ? `Pod wiatr co najmniej ${wv(slow[0])} km/h` : slow[0] <= 0 ? "Pod wiatr tylko z otwartymi trymerami" : `Pod wiatr ${wv(slow[0])} do ${wv(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', "Wiatry na wysokości", `Najwyżej ${wv(Math.max(...shown(d).map(r => r.alt)))} km/h do ${refT()}`, 'air', `<p class="s ld">ICON w km/h, wysokość nad ziemią</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>do ${wl(LIM.alt[0])}</span><span><i class="f1"></i>do ${wl(LIM.alt[1])}</span><span><i class="f2"></i>powyżej ${wl(LIM.alt[1])}</span><span>Na ${hgt(10)} obowiązują twoje granice wiatru przy ziemi (${LIM.ground.map(wl).join(" i ")}).</span><span>Strzałka pokazuje, dokąd wieje wiatr.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Uskok wiatru o ${hr(T)}:00:</b> przy ziemi ${wv(d.rows[k].gi)} km/h, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}${tempProf(d, T, k, chips)}
${sp ? fold('tempo', 'speed', `Prędkość o ${hr(T)}`, slowT, 'tempo', `<p class="s ld">km/h względem ziemi, przy ${wv(VA)}${VS ? " (trymery zamknięte) i " + wv(VS) + " (trymery otwarte)" : ''} km/h prędkości własnej</p><div class="sp spk"><div><span></span><span></span><b>pod</b><em>z</em></div></div>${sp}<p class="s">Pod wiatr: zielony od ${wl(20)}, żółty od ${wl(10)}, poniżej czerwony. Przy 0 lub mniej nie posuwasz się już do przodu.</p>`) : ''}</div>`;
}
// ---- Reichweite hin und zurück
const dur = h => { const m = Math.floor(h * 12 + 1e-6) * 5; return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`; };
const far = km => WU === 'kn' ? Math.floor(km / 1.852) + ' NM' : Math.floor(km) + ' km';
const motorsAll = () => { // frühere Testfassung: ein einzelner Motor in motor
  const L = store.get('motors'), o = store.get('motor'), A = Array.isArray(L) ? L : o ? [{ ...o, id: 1 }] : [];
  return A.filter(m => m && m.id > 0 && m.tank > 0 && m.use > 0 && m.res >= 0 && m.res < 100).map((m, i) => ({ ...m, name: String(m.name || (i ? `Silnik ${m.id}` : "Mój silnik")) }));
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
  area = null; const m = motor(), box = (sub, body) => fold('weit', 'range', `Zasięg od ${hr(T)}`, sub, 'weit', (m ? zeit : '') + body);
  if (!m) return box("Jak daleko dolecę i czy wrócę?", "<p class=\"s ld\">Do tego aplikacja potrzebuje ilości paliwa w zbiorniku i zużycia.</p><button class=\"btn\" data-mot>Wpisz silnik</button>");
  if (!d.wins.length) return box("Brak okna lotnego tego dnia", "<p class=\"s ld\">Zasięg jest podawany tylko dla godzin, w których możesz lecieć.</p>");
  const p = plan(d, T); if (!p) return box("Ta godzina nie nadaje się do lotu", "<p class=\"s ld\">Zasięg jest podawany tylko dla godzin, w których możesz lecieć.</p>");
  if (p.short) return box("Za mało czasu lub paliwa na trasę", '');
  if (p.back < 10) return box("Za silny wiatr na trasę", `<p class="s ld"><b class="t2">Pod wiatr zostaje ci tylko ${wv(Math.max(0, p.back))} km/h.</b> Zostań przy lądowisku, powrót nie jest pewny.</p>`);
  const note = [...(motorsAll().length > 1 ? [esc(p.m.name)] : []), ...(p.est ? ["szacunek"] : [])];
  area = p; const c = (n, v, e, l) => `<div><span>${n}</span><small>Zawróć po</small><b>${v}</b><em class="t${l}">${e}</em></div>`;
  return box(`Tam i z powrotem do ${far(p.x.r(0))} stąd`, `<div class="kx kr">${c("Najpierw pod wiatr", dur(p.x.head), "Lepiej", 0)}${c("Najpierw z wiatrem", dur(p.x.tail), p.back < 20 ? "Długi powrót" : "Wcześnie zawróć", 1)}</div><p class="s">Zawróć, gdy minie czas <b>lub</b> osiągniesz odległość, zależnie od tego, co nastąpi wcześniej.</p>
<div id="rk"><div id="rm" role="img" aria-label="Mapa z zasięgiem"></div>${GK('r')}${p.W >= 1 && p.dir != null ? `<div class="rw">${arrow(p.dir)}<span>${dirN(p.dir)} ${wv(p.W)} km/h</span></div>` : ''}</div>
<div class="kv"><div><span>Maksymalny czas lotu</span><b>${dur(p.t)}</b></div><div><span>Ląduj najpóźniej</span><b>${hm(p.start + Math.floor(p.t * 12 + 1e-6) * 5 * MIN)}</b></div><div><span>Wzdłuż wiatru</span><b>${far(p.x.r(0))}</b></div><div><span>W poprzek wiatru</span><b>${far(p.x.r(Math.PI / 2))}</b></div></div>
<p class="s">${p.byWin ? `Ogranicza okno lotne do ${hm(p.end)}, paliwa starczyłoby na dłużej.` : `Ogranicza paliwo, ${p.m.res} % rezerwy zostaje w zbiorniku.`} Obliczono dla prędkości własnej ${wv(p.V)} km/h (${esc(wingNow().name)}) i ${lit(p.use)} litrów na godzinę${note.length ? ` (${note.join(', ')})` : ''}.</p>${p.est ? "<p class=\"s\">Zmierz zużycie z otwartym trymerem i wpisz je w ustawieniach, wtedy zasięg będzie dokładniejszy.</p>" : ''}<p class="s"><b>Paliwo i zasięg bez gwarancji.</b> W powietrzu liczą się poziom paliwa, zegarek i GPS. Przestrzeń powietrzną, teren i lądowiska sprawdzasz sam.</p>`);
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
      try { const j = JSON.parse(await net(withPlace(p, null, () => modelUrl(m)))); if (!j.hourly || !j.hourly.time) throw Error("brak danych"); got.models[m] = { elevation: j.elevation, hourly: j.hourly }; got.tz = got.tz || j.timezone; } catch { got.failed.push(m); }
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
const BAD = { gust: "zbyt silne porywy", spread: "zbyt silne porywy", ground: "za silny wiatr przy ziemi", alt: "za silny wiatr na wysokości", storm: "ryzyko burz", rain: "Deszcz", vis: "mgła lub słaba widoczność" };
let zEv = new Map(); // ausgewertetes Wetter je Ort, gilt nur für ein Zeichnen
function trips(d) { // alle Startzeiten eines Tages durchrechnen
  const o = trimO(), V = o ? VS : VA, m = motor(), use = m && (o ? useO(m) : m.use), hrT = t => Math.floor(t / H) * H, mem = new Map(), P = [place, ...zPts()], last1 = P.length - 1, seq = zSeq(), from = zN(), ret = !seq[seq.length - 1], simple = !stops.length && !from;
  const D = P.map((p, i) => { // je Ort: Wind, Stundenwerte und Zeitverschiebung
    const g = i ? zGet(p) : raw, [E, n] = i ? zEv.get(g) || withPlace(p, g.tz, () => [evaluate(g, nowL(), LIM), nowL()]) : [null, nowL()], A = g.models.icon_seamless; if (i) zEv.set(g, [E, n]);
    return { g, A, day: i ? E.find(x => x.day === d.day) : d, sh: Math.round((n - nowL()) / (15 * MIN)) * 15 * MIN, ix: new Map(A.hourly.time.map((t, k) => [parseT(t), k])), wo: i ? i === last1 ? "U celu" : esc(p.name) : "Na starcie", name: esc(p.name),
      k: i ? i === last1 ? zSt() ? zTk() ? 2 : 1 : 0 : p.k : 0, l: i ? i === last1 ? zTk() : p.l : 0, p: i ? i === last1 ? zSt() : p.k ? p.p : 0 : 0 };
  });
  const prof = (s, t, z) => { const T = hrT(t + D[s].sh), q = Math.round(z / 25) * 25 || 10, k = `${s}|${T}|${q}`; if (!mem.has(k)) { const i = D[s].ix.get(T); mem.set(k, i == null ? null : profile(D[s].A.hourly, i, D[s].A.elevation ?? 140, q)); } return mem.get(k); };
  const row = (s, t) => D[s].day && D[s].day.rows.find(r => r.T === hrT(t + D[s].sh)), G = seq.slice(1).map((b, i) => ({ a: seq[i], b, km: distKm(P[seq[i]], P[b]), crs: course(P[seq[i]], P[b]), end: i === seq.length - 2 }));
  const bad = (r, wo) => { const k = r && Object.keys(BAD).find(k => r.probs[k] && r.probs[k][0] === 2); return k && `${wo}: ${BAD[k]}`; }, part = D.some(({ g }, i) => (i || own) && (g.mosErr || g.failed.some(k => USE.includes(k))));
  return d.rows.map(r0w => {
    const start = Math.max(r0w.T, d.k === 0 ? nowL() : 0), at = h => start + h * H;
    const O = { V, lo: zLo(), hi: Math.max(zHi(), zLo()), lim: LIM.alt, legs: G.map(g => ({ km: g.km, crs: g.crs, land: !g.end && D[g.b].k > 0, stop: D[g.b].p, wind: (f, h, z) => mixW(prof(g.a, at(h), z), prof(g.b, at(h), z), f) })) }, x = route(O);
    const R = { T: r0w.T, start, x, V, use, m, simple, ret, from, G, D, fill: [], lvl: [] }, say = (l, t, s = '') => Object.assign(R, { l, t, s }); if (!x) return say(3, "Brak danych dla tej godziny");
    R.arr = x.legs.map((l, i) => l.best && { t: at(l.t1), row: row(G[i].b, at(l.t1)) });
    if (m) { // Tankinhalt von Abschnitt zu Abschnitt, die Reserve bleibt immer drin
      const res = m.tank * m.res / 100, add = (v, l) => l === VOLL ? m.tank - v : Math.min(l, m.tank - v); let v = from ? Math.min(m.tank, +zab.r || 0) : Math.min(m.tank, zT0()); if (from) v += add(v, zab.l);
      for (const [i, l] of x.legs.entries()) {
        if (!l.best) break; const b = D[G[i].b], v0 = v; v -= l.best.t * use; R.lvl.push({ v0, v1: v }); if (v < res) { R.short = `Do ${b.name} brakuje około ${up1(res - v)} litra. Rezerwa jest już odliczona.`; break; }
        if (b.k === 2 && !G[i].end) { const l = add(v, b.l); v += l; R.fill.push({ i, l, v, cap: b.l !== VOLL && l < b.l }); }
      }
      if (x.bad == null) { if (!R.short) R.rest = v;
        R.turn = () => { const P2 = (i, f) => { const a = P[G[i].a], b = P[G[i].b]; return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f }; }, u = turnBack({ ...O, x, use, res, fuel: G.map((_, i) => (R.lvl[i] || { v0: 0 }).v0), end: (d.end - start) / H, hw: (h, z) => prof(0, at(h), z), pos: (i, f) => { const p = P2(i, f); return { km: distKm(p, place), crs: course(p, place) }; } }); return u && (u.t == null ? u : { ...u, ...P2(u.i, u.f), T: at(u.t) }); };
      }
    }
    if (x.bad == null) { R.home = at(x.all); R.fuel = m ? x.air * use : null; } // auch für rote Flüge, die Übersicht zeigt beides
    if (!from && r0w.L === 2) return say(2, bad(r0w, "Na starcie") || "Nie do latania przy starcie");
    if (x.bad != null) return say(2, "Za dużo wiatru na tę trasę", !simple ? `Do ${D[G[x.bad].b].name} nie da się dolecieć na żadnej dozwolonej wysokości.` : x.bad ? "Powrót nie jest możliwy na żadnej dozwolonej wysokości." : "Lot do celu nie jest możliwy na żadnej dozwolonej wysokości.");
    const E = D[G[G.length - 1].b]; if (!E.day) return say(3, `${E.wo}: brak danych pogodowych`, "Bez tych wartości nie ma Tak.");
    const end = E.day.end - E.sh; if (!(R.home <= end)) return ret ? say(2, "Powrót za późno", `Powrót dopiero o ${hm(volle(R.home))}, wystarczająco jasno jest tylko do ${hm(end)}.`) : say(2, "Za późno u celu", `Przylot dopiero o ${hm(volle(R.home))}, wystarczająco jasno jest tylko do ${hm(end)}.`);
    let lv = 0; const hint = new Set();
    for (const [i, l] of x.legs.entries()) for (let t = hrT(at(l.t0)); t < at(l.off); t += H) for (const s of t < at(l.t1) ? [G[i].b, G[i].a] : [G[i].b]) { // beide Orte während des Flugs, bei einer Pause nur dieser Ort
      const r = row(s, t), wo = D[s].wo; if (!r) return say(3, `${wo}: brak danych pogodowych`, "Bez tych wartości nie ma Tak.");
      if (r.L === 2) return say(2, bad(r, wo) || "Nie do latania po drodze", `O ${hr(t)}:00, gdy jesteś w drodze.`); lv = Math.max(lv, r.L);
    }
    if (R.short) return say(2, "Za mało paliwa", R.short);
    if (lv) hint.add("Niektóre wartości są graniczne."); if (Math.max(...x.legs.map(l => l.best.mx)) > LIM.alt[0]) { lv = 1; hint.add("Wiatr na wysokości przy twoim limicie."); }
    if (!from && wrongDir(r0w, place.dirs)) { lv = 1; hint.add("Wiatr nie pasuje do twojego miejsca startu."); } if (part) { lv = 1; hint.add("Po drodze brakuje części modeli pogodowych."); }
    return say(lv, lv ? "Może" : !m ? "Pogoda i wiatr pasują" : ret && !from ? "Tam i z powrotem się uda" : "Lot się uda", [ret ? `Start ${hm(volle(start))}, powrót o ${hm(volle(R.home))}.` : `Start ${hm(volle(start))}, przylot o ${hm(volle(R.home))}.`, ...hint].join(' '));
  });
}
const dn1 = v => de(Math.floor(v * 10 + 1e-6) / 10), litN = v => v === VOLL ? "pełny" : `${v} litra`, litD = v => v === VOLL ? "do pełna" : `dolać ${v} l`; // Rest immer abrunden
const zBest = X => X && X.filter(y => y.l < 2).sort((a, b) => a.l - b.l || a.x.all - b.x.all)[0], durN = v => v ? v < 1 ? `${v * 60} min` : `${v} h` : "brak";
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
  zline = null; const box = (sub, b) => `<section id="zi">${head('flag', ziel ? "Twój lot" : "Start i cel", sub, 'ziel')}${b}</section>`, near = (store.get('places') || []).map((p, i) => [p, i]).filter(([p]) => !samePlace(p, place) && !(ziel && samePlace(p, ziel)));
  const pickB = `<div class="zg">${near.slice(0, 4).map(([p, i]) => `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('')}</div>`;
  if (!ziel) return box("Czy dolecę tam i z powrotem?", `${zalt ? "<div class=\"nrb\" role=\"status\"><span>Stara trasa usunięta.</span><button data-zy>Cofnij</button></div>" : ''}${SR}<button class="btn mb" data-zw>Wybierz cel</button>${near.length ? pickB : ''}${RX()}`);
  const opt = (id, A, v, f, l) => `<select id="${id}"${l ? ` aria-label="${l}"` : ''}>${A.map(a => `<option value="${a}"${a === v ? ' selected' : ''}>${f(a)}</option>`).join('')}</select>`, tab = (k, t, c = '') => `<details class="tab${c}" data-zd="${k}"${zopen[k] || (k === 'p' && (zFar() || zNear())) ? ' open' : ''}><summary>${t}</summary>`;
  const sel = (id, t, s, A, v, f) => `<label class="sw"><span><b>${t}</b><small>${s}</small></span>${opt(id, A, v, f)}</label>`, n = zN(), Zp = zZ(), M = motor(), heim = zHeim();
  const ort = n ? `<div class="zj"><b>Jesteś w: ${esc(zP(zFull()[n]).name)}</b><p class="s">Plan zaczyna się teraz stąd.</p>${M ? sel('zr', "Zostaje w baku", "odczytany po lądowaniu", [...new Set([...Array(Math.floor(M.tank * 2) + 1).keys()].map(i => i / 2).concat(zab.r))].sort((a, b) => a - b), zab.r, v => `${lit(v)} litra`) + sel('zg', "Dolano", "tyle dolano", [0, ...ZLI, VOLL], zab.l, v => v ? litD(v) : 'nichts') : ''}<div class="zg">${zFull().length - n > 2 || zFull()[zFull().length - 1] ? `<button class="btn g" data-zh>${heim ? "Jednak dalej do celu" : "Prosto do domu"}</button>` : ''}<button class="btn g" data-zj>Planuj od początku</button></div></div>` : '';
  const add = n < Zp && !heim && stops.length < ZMAX ? "<button class=\"btn g\" data-za>Dodaj punkt pośredni</button>" : '';
  const rows = !stops.length || heim ? '' : `${stops.map((p, i) => i < n ? `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b><small>zrobione</small></div>` : `<div class="zo"><b>${i + 2}. ${esc(p.name)}</b>${i > n ? `<button class="ib" data-zu="${i}" aria-label="Leć tam wcześniej">${UP}</button>` : ''}<button class="ib" data-zn="${i}" aria-label="Usuń punkt pośredni">${XX}</button><div>${opt('zk' + i, [0, 1, 2], p.k, k => ["tylko przelot", "lądowanie", "lądowanie i tankowanie"][k], "Co tam robisz?")}${p.k === 2 ? opt('zl' + i, [...ZLI, VOLL], p.l, litD, "Ile zatankować?") : ''}${p.k ? opt('zq' + i, ZST.slice(1), p.p, v => `${durN(v)} przerwy`, "Przerwa") : ''}</div></div>`).join('')}<p class="s">Sprawdź samodzielnie, czy możesz tam wylądować i dostać paliwo.</p>`, way = rows && `${tab('p', "Punkty pośrednie")}${rows}</details>`;
  const km = distKm(place, ziel), sub = stops.length || n ? `${esc(ziel.name)}, łącznie ${kmT(zKm().reduce((a, b) => a + b, 0))}` : `${esc(ziel.name)}, ${kmT(km)} ${dirN(course(place, ziel))}`, btns = ort + (XP() ? way : '') + (XP() && km >= 1 && km <= 200 ? add : '') + RX();
  if (km < 1) return box(sub, `<p class="s ld">Cel jest tuż przy twoim miejscu startu. Wybierz inny.</p>${btns}`); if (km > 200) return box(sub, `<p class="s ld">Cel jest za daleko. Wybierz taki w promieniu 200 km.</p>${btns}`);
  if (zFar()) return box(sub, `<p class="s ld">Punkt pośredni jest za daleko. Wybierz taki w promieniu 200 km.</p>${btns}`); if (zNear()) return box(sub, `<p class="s ld">Dwa kolejne punkty są prawie w tym samym miejscu. Zmień kolejność lub usuń punkt pośredni.</p>${btns}`);
  if (zErr() && !zjob) return box(sub, `<p class="s ld">Nie udało się wczytać pogody dla: ${esc(zErr().name)}.</p><button class="btn" data-zr>Spróbuj ponownie</button>${btns}`);
  if (!X) return box(sub, `<p class="s ld">Wczytywanie pogody na trasie …</p>${btns}`);
  const r = X.find(x => x.T === T) || X[0], x = r.x, m = r.m; zline = r;
  const kv = (n, z, v) => `<div><span><b>${n}</b> ${z}</span><b>${v}</b></div>`, lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2;
  const nm = i => r.simple ? i ? "Powrót" : "Tam" : `do ${r.D[r.G[i].b].name}`, done = x && x.bad == null, seen = new Set(), wind = x ? x.legs.map((l, i) => { const b = r.G[i].b, a = r.arr && r.arr[i]; if (!b || seen.has(b) || !a || !a.row) return ''; seen.add(b); const q = a.row;
    return `<div class="zk">${b === zPts().length ? `U celu o ${hm(volle(a.t))}` : `${b + 1}. ${r.D[b].name}, ${hm(volle(a.t))}`}</div><div class="kpi">${[['g', "Ziemia", 'ground'], ['gu', "Porywy", 'gust'], ['alt', "Wiatr wys.", 'alt']].map(([f, n, k]) => `<div><span>${n}</span><b>${wv(q[f])}</b><em class="t${lv(q[f], k)}">${["Dobrze", "Granica", "Za dużo"][lv(q[f], k)]}</em></div>`).join('')}</div>`; }).join('') : '';
  const kp = wind ? `<h3>${r.simple ? "Wiatr u celu" : "Wiatr w miejscach"}</h3><p class="s ld">W km/h. Wiatr górny to tutaj najsilniejszy wiatr od ziemi do ${refT()}, a nie na twojej najlepszej wysokości. Ten znajdziesz pod „Najlepsza wysokość”.</p>${wind}` : '';
  const zeile = (t, i, n, ...a) => `<div><b>${t}</b><span data-n="${i + 1}"><b>${n}</b>${a.filter(Boolean).map(b => `<small>${b}</small>`).join('')}</span></div>`; // Ablauf mit Zwischenzielen: Uhrzeit, Ort, was dort passiert
  const fz = i => { const f = r.fill.find(f => f.i === i); return f ? `dotankuj ${de(Math.floor(f.l * 10 + 1e-6) / 10)} litra, potem ${dn1(f.v)} w baku${f.cap ? ". Więcej się nie zmieści" : ''}` : ''; };
  const an = i => i < 0 ? volle(r.start) : volle(r.arr[i].t), pz = i => i < 0 || r.G[i].end || !r.D[r.G[i].b].k ? 0 : r.D[r.G[i].b].p * H; // angezeigte Minuten, damit jede Zeile aufgeht
  const plan = done && !r.simple ? `<div class="zr">${zeile(hm(an(-1)), r.G[0].a, r.D[r.G[0].a].name, 'Start')}${x.legs.map((l, i) => { const D = r.D[r.G[i].b], p = !r.G[i].end && D.k ? durN(D.p) : ''; return zeile(hm(an(i)), r.G[i].b, D.name, r.G[i].b === Zp && "Cel", `${kmT(r.G[i].km)} na ${hgt(l.best.z)}, czas lotu ${mins((an(i) - an(i - 1) - pz(i - 1)) / H)}`, p && `${p} przerwy`, fz(i) || (D.k === 2 && !r.G[i].end && !m ? "Tankowanie" : '')); }).join('')}</div>` : '';
  const u = XP() && done && r.turn && (zRw() !== 2 || zHeim()) ? r.turn() : null, /* nur hin: kein Umkehrpunkt */ um = !u ? '' : u.all ? kv("Zawrócenie", "z twoją rezerwą", "zawsze możliwe") : u.t > 0 ? kv("Zawrócenie", `najpóźniej ${hm(volle(u.T))}`, `po ${kmT(u.km)}`) : kv("Zawrócenie", u.why === 'dark' ? "przed zmrokiem" : u.why === 'wind' ? "przy tym wietrze" : "z twoją rezerwą", "niemożliwe"); r.u = u;
  const nx = XP() && d.k === 0 ? r.G.findIndex(g => !g.end && r.D[g.b].k > 0) : -1, nb = nx >= 0 && r.D[r.G[nx].b], land = nb ? `<button class="btn g mb" data-ga="${n + nx + 1}" data-gr="${m && r.lvl[nx] ? Math.max(0, Math.floor(r.lvl[nx].v1 * 2) / 2) : 0}" data-gl="${nb.k === 2 ? nb.l : 0}">Wylądowano: ${nb.name}</button>` : '';
  const legs = done ? `${plan}<div class="kv">${r.simple ? x.legs.map((l, i) => kv(nm(i), `na ${hgt(l.best.z)}`, mins(l.best.t))).join('') : ''}${m && XP() ? kv("Paliwo", `przy ${lit(r.use)} litra na godzinę`, `${up1(r.fuel)} litra`) : ''}${r.simple && fz(0) ? `<div><span><b>U celu</b> ${fz(0)}</span></div>` : ''}${m && r.rest != null ? kv("Zostaje w baku", "po lądowaniu", `${dn1(r.rest)} litra`) : ''}${um}</div>${m ? '' : "<p class=\"s\">Do obliczenia paliwa aplikacja potrzebuje twojego silnika.</p><button class=\"btn g mb\" data-mot>Wpisz silnik</button>"}` : '';
  const anders = XP() ? [] : [zLo() !== 300 && `Nie niżej niż ${hgt(zLo())}`, zHi() !== 1000 && `Nie wyżej niż ${hgt(zHi())}`, r.simple && r.ret && zSt() && `${durN(zSt())} przerwy u celu`].filter(Boolean); // unter Erweitert verstellt, gilt auch bei Einfach
  const t0 = m && !n ? sel('zt0', "Paliwo przy starcie", "tyle jest w baku", [...ZLI.filter(v => v < m.tank), VOLL], zT0() < m.tank ? zT0() : VOLL, litN) : '';
  const hoch = (n, w) => { const mx = Math.max(...w.list.map(l => l.t || 0)); return `<div class="zt"><b>${n}</b><span>${w.best ? `najlepiej ${hgt(w.best.z)}` : "niemożliwe"}</span></div>${w.list.slice().reverse().map(l => `<div class="zh${l === w.best ? ' on' : ''}"><span>${hgt(l.z)}</span><div class="tk"><i style="width:${l.t ? Math.max(4, l.t / mx * 100).toFixed(0) : 0}%"></i><em>do ${wv(l.mx)} km/h</em></div><span>${l.t ? mins(l.t) : "za dużo"}</span></div>`).join('')}`; };
  const H2 = x ? `<h3>Najlepsza wysokość</h3>${x.save != null && x.save * 60 >= 2 ? `<p class="s ld">${mins(x.save)} szybciej niż wszystko na ${hgt(zLo())}.</p>` : ''}${x.legs.map((l, i) => hoch(nm(i), l)).join('')}<p class="s">Krótki pasek oznacza szybko. Na pasku jest najsilniejszy wiatr na trasie, razem ze wznoszeniem.</p>` : '';
  const g = zBest(X), bar = (n, f) => `<div class="zk">${n}</div><div class="tl">${d.rows.map((w, i) => `<div><i class="${f(w, i)}"></i>${hr(w.T)}</div>`).join('')}</div>`;
  const Z = `<h3>Najlepsza godzina startu</h3><p class="s ld">${g ? `Najlepiej start o ${hr(g.T)}:00, w drodze ${mins(g.x.all)}.` : "Tego dnia żadna godzina startu nie pasuje."}</p>${bar(r.simple && r.ret ? "Tam i z powrotem" : "Twój lot", (w, i) => ZC[X[i].l])}${bar("Tylko twoje miejsce", w => w.show)}<p class="s">Zielony pasuje, pomarańczowy jest graniczny, czerwony nie. Szary oznacza zbyt krótkie okno lotu lub brak danych.</p>`;
  const ges = done ? x.legs.reduce((a, l, i) => a + (r.simple ? Math.round(l.best.t * 60) / 60 : (an(i) - an(i - 1) - pz(i - 1)) / H), 0) : 0; // Summe der gezeigten Zeiten
  const kurz = done ? `<div class="zu4">${[[kmT(zKm().reduce((a, b) => a + b, 0)), "Dystans"], [mins(ges), "Czas lotu"], m && [`${up1(r.fuel)} litra`, "Paliwo"], [hm(volle(r.home)), r.ret ? "Powrót" : "Przylot"]].filter(Boolean).map(([v, t]) => `<div><b>${v}</b><small>${t}</small></div>`).join('')}</div>` : '';
  return box(done && !r.simple ? esc(ziel.name) : sub, `${ort}<div class="zv t${r.l === 3 ? 1 : r.l}"><b>${r.t}</b>${r.s}${d.sure ? ` Jeszcze ${d.k} dni, to tylko ${d.sure}.` : ''}</div>${g && r.l === 2 && g !== r ? `<button class="btn mb" data-rh="${g.T}">Lepiej: start o ${hr(g.T)}:00</button>` : ''}${kurz}<div class="gw"><div id="zm" role="img" aria-label="Mapa ze startem i celem"></div>${GK('z')}</div>${u && u.t > 0 ? `<p class="s zl"><b>↩</b> <span>Najpóźniej tutaj przerwij i leć prosto do domu.</span> <span>${u.why === 'dark' ? "Potem będzie za ciemno." : u.why === 'wind' ? "Potem wiatr jest za silny." : "Potem nie wystarczy paliwa."}</span></p>` : ''}${legs}${land}${t0}${!XP() && zHat() && (zHat().s || []).length ? "<p class=\"s\"><b>Obliczone bez twoich punktów pośrednich.</b> Nadal są w „Rozszerzony”.</p>" : ''}${anders.length ? `<p class="s"><b>Ustawione przez ciebie:</b> ${anders.join(', ')}</p>` : ''}${XP() ? `${add}${way}${tab('k', "Wiatr i wysokość", ' zs')}${Z}${kp}${H2}</details>${tab('s', "Dostosuj lot")}${sel('zlo', "Nie niżej niż", "nad ziemią, dla całego lotu", ZLO, zLo(), hgt)}${sel('zhi', "Nie wyżej niż", "Sprawdź samodzielnie przestrzeń powietrzną", ZHI, zHi(), hgt)}${n > Zp || heim || !stops.length || zRw() === 2 ? '' : sel('zrw', "Powrót", "z celu do twojego miejsca startu", [0, 1], zRw(), v => ["prosto", "przez punkty"][v])}${r.ret && n < Zp ? sel('zst', "Przerwa u celu", "z lądowaniem i nowym startem", ZST, zSt(), durN) + (zSt() ? sel('ztk', "Tankowanie u celu", "tyle tam dolewasz", [0, ...ZLI, VOLL], zTk(), v => v ? litD(v) : "nie") : '') : ''}</details>` : ''}
<p class="s"><b>Beta, obliczenia bez gwarancji.</b> Zakładka Lot jest nowa i mało sprawdzona. Wiatr, czas lotu i zużycie mogą być inne niż obliczone. W powietrzu liczy się wskaźnik paliwa, zegarek i GPS.</p><p class="s"><b>Nad miejscowościami co najmniej 300 m nad najwyższą przeszkodą.</b> Aplikacja nie zna przestrzeni powietrznej, przeszkód ani zgód na lądowanie.</p>${(b => XP() ? RT(b) : b)(`<button class="btn g" id="zf"${r.l < 2 ? '' : ' disabled'}>Udostępnij lot</button>`)}`);
}
const zopen = { p: false, k: false, s: false }; document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.zd; if (k) zopen[k] = e.target.open; }, true);
function flugDraw() {
  document.querySelectorAll('[data-xp]').forEach(b => b.setAttribute('aria-pressed', XP() === (b.dataset.xp === '1')));
  const el = $('#fl'), d = view; if (ziel) zalt = null; area = null; zline = null; if (own) zload();
  const SR = `<button class="stb" data-zs><small>Start</small><b>${esc(place.name)}</b><em>Zmień</em></button>`, msg = (t, s = SR) => `<section class="ld1"><p class="s ld">${t}</p>${s}</section>`;
  if (own && (!raw || !d)) { el.innerHTML = ul(zjob ? msg(`Ładowanie pogody dla: ${esc(place.name)} …`) : msg(`Nie udało się wczytać pogody dla: ${esc(place.name)}.`, `<button class="btn mb" data-zr>Spróbuj ponownie</button>${SR}${RX()}`)); reachMap(); return; }
  if (fresh || !raw || !d) { el.innerHTML = fresh ? msg(XP() ? "Najpierw wybierz miejsce startu albo wczytaj trasę." : "Najpierw wybierz miejsce startu.", `<button class="btn" data-zs>Wybierz miejsce startu</button>${RX()}`) : msg("Gdy tylko będą aktualne dane pogodowe, zaplanujesz tu swój lot.", SR + RX()); reachMap(); return; }
  const old = (clock() - raw.at) / H > 6, weg = page === 'f' && ziel && !zNear() && !zFar(), ok = weg && zReady(), dv = new Map(); let X = null; zEv = new Map();
  if (weg && !old) for (const x of last) { // Urteil je Tag für die ganze Route
    if (!x.rows.length || x.v === 'VORBEI') { dv.set(x, x.v); continue; }
    let Y = null; if (ok) try { view = x; Y = trips(x); } catch (e) { zGet(ziel).err = true; } finally { view = d; } if (x === d) X = Y;
    dv.set(x, !Y ? zErr() ? '?' : '…' : Y.some(y => !y.l) ? 'JA' : Y.some(y => y.l === 1) ? 'VIELLEICHT' : Y.every(y => y.l === 3) ? '?' : 'NEIN');
  }
  const V = x => dv.has(x) ? dv.get(x) : x.v, days = `<div class="days">${last.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Dziś"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${/[?…]/.test(V(x)) ? 'x' : V(x)}">${{ JA: "Tak", VIELLEICHT: "Może", NEIN: "Nie", VORBEI: "Po czasie", '?': '?', '…': '…' }[V(x)]}</span></button>`).join('')}</div><p class="s dz">${weg ? "Tak lub nie dotyczy tu całej twojej trasy." : "Tak lub nie dotyczy tu twojego startowiska."}</p>`;
  if (old) { el.innerHTML = days + "<div class=\"warn old\">Dane pogodowe są za stare do planowania lotu. Odśwież.</div>"; reachMap(); return; }
  if (!d.rows.length || d.v === 'VORBEI') { el.innerHTML = days + msg("Na ten dzień nie ma godzin do planowania. Wybierz inny dzień."); reachMap(); return; }
  const g = zBest(X), T = d.rows.some(r => r.T === hour) ? hour : zN() ? d.rows[0].T : g ? g.T : bestHour(d);
  const chips = hrs(d.rows.length, "Wybierz godzinę startu", d.rows.map((r, i) => `<button data-rh="${r.T}" aria-pressed="${r.T === T}"><i class="${X ? ZC[X[i].l] : r.show}"></i>${hr(r.T)}</button>`).join(''));
  const tr = VS ? `<div class="seg" role="group" aria-label="Trymer">${[['0', "Trym zamkn.", VA], ['1', "Trymery otwarte", VS]].map(([k, n, v]) => `<button data-trim="${k}" aria-pressed="${trimO() === (k === '1')}"><span>${n}</span><small>${wv(v)} km/h</small></button>`).join('')}</div>` : '';
  const ZR = ziel && zN() <= zZ() ? `<button class="stb" data-zw><small>Cel</small><b>${esc(ziel.name)}</b><em>Zmień</em></button>` : '', wo = `${zN() ? '' : SR}${ZR}${ZR && !zHeim() ? `<div class="seg" role="group" aria-label="Tam i z powrotem czy tylko tam?">${[[0, "Tam i z powrotem"], [2, "Tylko tam"]].map(([v, t]) => `<button data-rw="${v}" aria-pressed="${(zRw() === 2) === (v === 2)}"><span>${t}</span></button>`).join('')}</div>` : ''}<button class="btn g" data-zx>Nowa trasa</button>`, zeit = chips + tr;
  el.innerHTML = ul(`${days}${ziel ? `<section class="suz">${wo}</section><section>${head('uhr', "Kiedy chcesz lecieć?", zN() ? `Z: ${esc(zP(zSeq()[0]).name)}` : '')}${zeit}</section>` : ''}${zielCard(d, X, T, SR)}${XP() ? range2(d, T, ziel ? '' : zeit) : "<button class=\"xm\" data-xp=\"1\"><b>Więcej w „Rozszerzony”:</b> punkty pośrednie, tankowanie, import tras, zasięg</button>"}`); reachMap(); if (ziel && !X) zload();
}
document.addEventListener('change', e => { const k = e.target.id, v = +e.target.value, q = /^z([kql])(\d)$/.exec(k); if (q && stops[q[2]]) { stops[q[2]][{ k: 'k', q: 'p', l: 'l' }[q[1]]] = v; store.set('zstops', stops); } else if (zab && (k === 'zr' || k === 'zg')) { zab[k === 'zr' ? 'r' : 'l'] = v; store.set('zab', zab); } else if (['zlo', 'zhi', 'zst', 'ztk', 'zrw', 'zt0'].includes(k)) store.set(k, v); else return;
  flugDraw(); const n = $('#' + k); if (n) n.focus({ preventScroll: true }); });
const zp0 = p => okZ(p && { lat: +f5(p.lat), lon: +f5(p.lon), name: String(p.name || '').trim().slice(0, 40) || "Mój znacznik" });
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
const GK = k => `<button class="gk" data-gk="${k}" aria-label="Powiększ mapę"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg></button>`;
const still = el => { const m = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomAnimation: false, fadeAnimation: false, zoomSnap: .25 }); m.attributionControl.setPrefix(''); return m; };
const tiles = m => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© współtwórcy OpenStreetMap" }).addTo(m);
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
  if (!window.L || (k === 'z' ? !zline : !area) || $('#big').open) return; $('#bh').textContent = k === 'z' ? "Twoja trasa" : "Zasięg"; $('#bt').hidden = !(k === 'z' && zline.u && zline.u.t > 0); if (!$('#bt').hidden) $('#bt').innerHTML = $('#zi .zl').innerHTML; $('#big').showModal();
  if (bmap) bmap.remove(); bmap = L.map('bm', { zoomControl: false, zoomSnap: .25 }); bmap.attributionControl.setPrefix(''); L.control.zoom({ position: 'topright', zoomInTitle: "Powiększ", zoomOutTitle: "Pomniejsz" }).addTo(bmap);
  if (k === 'z') zielIn(bmap, [56, 56], true); else weitIn(bmap, [24, 24]);
}
$('#big').addEventListener('close', () => { if (bmap && !$('#big').open) { bmap.remove(); bmap = null; } }); /* das Ereignis kommt verzögert, vielleicht ist die Karte schon wieder offen */ $('#bx').onclick = () => $('#big').close();
// ---- Wer fliegt mit? Fertige Nachricht zum Teilen
INFO.mit = () => {
  const d = view, W = inWin(d), mx = k => wv(Math.max(...W.map(r => r[k]))), best = d.rows.filter(r => r.tier === 'best'), b = best[0] || W[0], D = new Date(d.day), day = dname(d);
  const T = ["🪂 Kto leci ze mną?", `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}., ${place.name}`, '', d.v === 'JA' ? `Do latania: ${when(d)}` : `Może do latania: ${when(d)}`, ...(best.length ? [`Najlepiej: ${spans(best.map(r => r.T))}`] : []), `Przy ziemi do ${mx('g')}, porywy do ${mx('gu')}, wiatr na wysokości do ${mx('alt')} km/h${b.dir == null ? '' : `, wiatr z ${dirN(b.dir)}`}`, ...(d.sure ? [`Jeszcze ${d.k} dni, to tylko ${d.sure}`] : []), '', "Bez gwarancji, sprawdźcie pogodę sami.", "Aplikacja Flugwetter: https://mariusxyz-blip.github.io/flugwetter/"];
  return ["Kto leci ze mną?", `<p>Przed udostępnieniem możesz zmienić tekst, na przykład dodać miejsce spotkania.</p><textarea id="mx" rows="11" aria-label="Wiadomość">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Udostępnij</button></p>`];
};
// ---- Meine Routen: speichern, laden, als Datei teilen und einlesen (GPX, CUP, KMZ)
const RMAX = 10, RS = (d, t, a) => `<button class="btn g" ${a}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19h14M12 ${d ? '15V4M7 9l5-5 5 5' : '4v11M7 10l5 5 5-5'}"/></svg>${t}</button>`;
const RI2 = a => `${RS(0, "Importuj", a)}${rNow() ? RS(1, "Eksportuj", 'data-ex') : ''}`, RT = (c = '') => `<div class="zg ri">${c}<button class="btn g" data-rt>Moje trasy</button>${RI2('data-im')}</div>`; 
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
const FMT = { gpx: ["GPX (aplikacje nawigacyjne)", 'application/gpx+xml', gpx], cup: ['CUP (SeeYou, XCSoar)', 'application/octet-stream', cup], kmz: ['KMZ (Google Earth)', 'application/vnd.google-earth.kmz', r => zip('doc.kml', new TextEncoder().encode(kml(r)))] }, rFmt = () => FMT[store.get('rfm')] ? store.get('rfm') : 'gpx';
const rFile = r => (r.n.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || "Trasa") + '.' + rFmt(), rByt = r => { const x = FMT[rFmt()][2](r); return typeof x === 'string' ? new TextEncoder().encode(x) : x; }, rF = r => new File([rByt(r)], rFile(r), { type: FMT[rFmt()][1] }), rTeil = () => native ? !!native.file : !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.' + rFmt(), { type: FMT[rFmt()][1] })] }));
const rNat = (r, s) => native.file(rFile(r), btoa(Array.from(rByt(r), b => String.fromCharCode(b)).join('')), s);
INFO.routen = () => {
  const A = rAll(), c = rNow(), neu = c && !A.some(r => rKey(r) === rKey(c)), form = i => `<label class="rn"><small>Format pliku</small><select id="rfo">${Object.keys(FMT).map(k => `<option value="${k}"${k === rFmt() ? ' selected' : ''}>${FMT[k][0]}</option>`).join('')}</select></label><div class="rz">${rTeil() ? `<button class="btn g" data-re="${i}">Udostępnij</button>` : ''}<button class="btn g" data-rd="${i}">Jako plik</button>${i === 'c' ? '' : `<button class="btn g" data-rx="${i}">Usuń</button>`}</div>`;
  return ["Moje trasy", `${rtxt ? `<p class="rt" role="status">${rtxt}</p>` : ''}${rweg ? `<div class="pe" role="status"><span>„${esc(rweg.r.n)}” usunięto</span><button id="ru">Cofnij</button></div>` : ''}${rauf === -2 && c ? `<div class="rc"><b>Eksportuj „${esc(c.n)}”</b>${form('c')}</div>` : ''}${!neu ? '' : A.length < RMAX ? `<label class="rn"><small>Nazwa bieżącej trasy</small><input id="rn" maxlength="40" value="${esc(c.n)}"></label><button class="btn" id="rs" autofocus>Zapisz bieżącą trasę</button>` : `<p class="s">Wszystkie ${RMAX} miejsc jest zajętych. Usuń trasę, aby zapisać bieżącą.</p>`}<div class="zg ri">${RI2('id="ri"')}</div><p class="s rh">Działa z GPX, CUP, KMZ i KML.</p>`
    + (A.length ? `<div class="rl">${A.map((r, i) => `<div class="rr"><button data-ro="${i}"><b>${esc(r.n)}</b><small>Z: ${esc(r.s.name)}, ${kmT(rPts(r).reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0))}${r.p.length ? `, punkty pośrednie: ${r.p.length}` : ''}</small></button><button class="ib" data-rm="${i}" aria-expanded="${rauf === i}" aria-label="${esc(r.n)}: eksportuj, usuń">⋯</button></div>${rauf === i ? form(i) : ''}`).join('')}</div><p class="s">Dotknij trasy, aby ją wczytać. Przez ⋯ możesz ją wyeksportować lub usunąć.</p>` : "<p class=\"s\">Brak zapisanych tras.</p>")
    + `${okO() && !fresh ? `<button class="btn g" id="ro">Miejsca z pliku (${okO().P.length})</button>` : ''}<input type="file" id="rf" hidden>`];
};
function rDraw(f) { const y = $('#ib').scrollTop; $('#ib').innerHTML = ul(INFO.routen()[1]); $('#ib').scrollTop = y; const e = f && $(f); if (e) e.focus({ preventScroll: true }); }
// Ortsliste aus einer Datei: Orte in der Reihenfolge antippen, daraus wird eine Route
let owahl = []; const okO = () => { const o = store.get('olist'); return o && Array.isArray(o.P) && o.P.length ? o : null; }, oP = i => { const [name, lat, lon] = okO().P[i]; return zp0({ name, lat, lon }); };
function oRow() {
  const q = ($('#oq') ? $('#oq').value : '').trim().toLowerCase(), A = okO().P.map(([n], i) => ({ n, i, km: distKm(place, oP(i)) })).filter(x => !q || String(x.n).toLowerCase().includes(q)).sort((a, b) => a.km - b.km);
  return A.slice(0, 60).map(x => { const k = owahl.indexOf(x.i); return `<button data-oi="${x.i}" aria-pressed="${k >= 0}"><i>${k >= 0 ? k + 1 : ''}</i><span><b>${esc(oP(x.i).name)}</b><small>${kmT(x.km)} ${dirN(course(place, oP(x.i)))}</small></span></button>`; }).join('') + (A.length > 60 ? "<p class=\"s\">Więcej miejsc znajdziesz przez wyszukiwanie.</p>" : A.length ? '' : "<p class=\"s\">Nie znaleziono miejsca.</p>");
}
const oKm = () => [place, ...owahl.map(oP), place].reduce((a, p, k, P) => k ? a + distKm(P[k - 1], p) : 0, 0), oBtn = () => owahl.length ? `Zaplanuj trasę, ${kmT(oKm())}` : "Zaplanuj trasę";
INFO.oliste = () => { const o = okO(); return ["Miejsca z pliku", !o ? "<p>Nie zaimportowano jeszcze listy. W „Moje trasy” możesz wczytać plik z miejscami.</p>" : `<p><b>${esc(o.n)}</b><br>Dotknij do ${ZMAX + 1} miejsc w kolejności lotu. Ostatnie to twój cel, potem wracasz na start.</p>${o.P.length > 12 ? "<input id=\"oq\" type=\"search\" autocomplete=\"off\" placeholder=\"Szukaj miejsca\" aria-label=\"Szukaj miejsca\">" : ''}<div class="ow" id="ow">${oRow()}</div><button class="btn" id="og"${owahl.length ? '' : ' disabled'}>${oBtn()}</button><button class="btn g" id="ox">Usuń listę</button>`]; };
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
    store.set('olist', { n: (g.name || "Miejsca").slice(0, 60), P: g.ort.map(p => [distKm(place, p), p]).sort((a, b) => a[0] - b[0]).slice(0, 500).map(([, p], i) => [(p.name || `Punkt ${i + 1}`).slice(0, 40), +f5(p.lat), +f5(p.lon)]) });
    if (fresh) rtxt = "Miejsca wczytane. Najpierw wybierz miejsce startu."; else { oOpen(); return; }
  } else
  if (!g) rtxt = "Nie znaleziono trasy w pliku. Wybierz plik GPX, CUP, KMZ lub KML z co najmniej dwoma punktami."; else if (A.some(r => rKey(r) === rKey(g.r))) rtxt = `Ta trasa jest już zapisana.`; else if (A.length >= RMAX) rtxt = `Wszystkie ${RMAX} miejsc jest zajętych. Najpierw usuń trasę.`;
  else { store.set('routen', [g.r, ...A]); rtxt = `„${esc(g.r.n)}”: zaimportowano.${g.n ? `  Plik ma ${g.n} punktów, przejęto najważniejsze.` : ''}`; }
  if ($('#info').open) rDraw('[data-ro]'); else info('routen');
}
function rLoad(r) {
  $('#info').close(); sSet(r.s, 0);
  zab = null; stops = r.p; ziel = r.z; hour = null; for (const [k, v] of [['zab', null], ['zstops', stops], ['ziel', ziel], ['zrw', r.w], ['zst', r.t], ['ztk', r.l]]) store.set(k, v);
  if (page !== 'f') go('f'); flugDraw(); const z = $('#zi'); if (z) z.scrollIntoView();
}
window.onFile = ok => { rtxt = ok ? "Plik zapisany." : "Niestety się nie udało."; if ($('#rf')) rDraw(); };
document.addEventListener('click', e => imFlug(() => { const q = s => e.target.closest(s), A = () => rAll(), at = k => { const v = q(`[data-${k}]`).dataset[k]; return v === 'c' ? rNow() : A()[v]; }; let r;
  if (q('[data-rt]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); }
  else if (q('[data-im]')) { rtxt = ''; rweg = null; rauf = -1; info('routen'); $('#rf').click(); }
  else if (q('[data-ex]')) { rtxt = ''; rweg = null; rauf = -2; if (q('#ib')) { rDraw('#rfo'); $('#ib').scrollTop = 0; } else info('routen'); } else if (!q('#ib')) return;
  else if (q('#rs')) { const c = rNow(); if (c && A().length < RMAX) { c.n = $('#rn').value.trim() || c.n; store.set('routen', [c, ...A()]); rtxt = `„${esc(c.n)}”: zapisano.`; rweg = null; rauf = -1; } rDraw('[data-ro]'); }
  else if (q('[data-ro]')) { if ((r = at('ro'))) rLoad(r); } else if (q('[data-rm]')) { const i = +q('[data-rm]').dataset.rm; rauf = rauf === i ? -1 : i; rDraw(`[data-rm="${i}"]`); }
  else if (q('[data-rx]')) { const i = +q('[data-rx]').dataset.rx; rweg = { r: A()[i], i }; rauf = -1; rtxt = ''; store.set('routen', A().filter((_, k) => k !== i)); rDraw('#ru'); }
  else if (q('#ru')) { const B = A(); if (rweg && B.length < RMAX) { B.splice(rweg.i, 0, rweg.r); store.set('routen', B); } rweg = null; rDraw('[data-ro]'); }
  else if (q('#ri')) $('#rf').click();
  else if (q('[data-re]')) { r = at('re'); if (native) rNat(r, true); else navigator.share({ files: [rF(r)] }).catch(x => { if (x.name !== 'AbortError') onFile(false); }); }
  else if (q('[data-rd]')) { r = at('rd'); if (native) { if (native.file) rNat(r, false); else onFile(false); return; } const a = document.createElement('a'), u = URL.createObjectURL(rF(r)); a.href = u; a.download = rFile(r); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4); } }));
document.addEventListener('change', e => { if (e.target.id === 'rfo') { store.set('rfm', e.target.value); rDraw("#rfo"); return; } if (e.target.id !== 'rf') return; const f = e.target.files[0]; if (!f) return; if (f.size > 5e6) { rImport(''); return; } const R = new FileReader(); R.onload = () => rImport(new Uint8Array(R.result), f.name); R.onerror = () => rImport(''); R.readAsArrayBuffer(f); });
INFO.flug = () => { // Ablauf des geplanten Flugs verschicken
  const r = zline, d = view, sag = "<p>Wyślij plan innym pilotom lub rodzinie. Tekst możesz jeszcze zmienić.</p>"; if (!r || !r.x || r.x.bad != null) return ["Udostępnij lot", sag];
  const D = new Date(d.day), day = dname(d), T = ["🪂 Mój planowany lot", `${day[0].toUpperCase() + day.slice(1)}, ${D.getUTCDate()}.${D.getUTCMonth() + 1}.`, '', `${hm(volle(r.start))} Start: ${zP(r.G[0].a).name}`, ...r.x.legs.map((l, i) => { const g = r.G[i], p = !g.end && r.D[g.b].k ? durN(r.D[g.b].p) : '', t = hm(volle(r.arr[i].t)), n = zP(g.b).name; return p ? `${t} ${n}, ${p} przerwy` : `${t} ${n}`; }), '', `Trasa ${kmT(r.G.reduce((a, g) => a + g.km, 0))}, czas lotu ${mins(r.x.air)}`, "Planowane godziny, bez gwarancji.", "Aplikacja Flugwetter: https://mariusxyz-blip.github.io/flugwetter/"];
  return ["Udostępnij lot", `${sag}<textarea id="mx" rows="12" aria-label="Wiadomość">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Udostępnij</button></p>`];
};
INFO.wer = () => ["Kto leci ze mną?", `<p>Przycisk tworzy z pogody lotniczej wybranego dnia gotową wiadomość. Możesz ją jeszcze zmienić i wysłać do swojej grupy, na przykład przez WhatsApp.</p><p><b>Przycisk jest szary:</b> tego dnia pogoda nie pasuje albo dane pogodowe są nieaktualne. Wybierz inny dzień lub odśwież.</p>`];
INFO.emp = () => { // Nachricht an Freunde
  const T = ["Cześć! 🪂", '', "Mam świetną aplikację dla nas, pilotów paramotorowych, i od razu myślę o tobie: Flugwetter pokazuje na pierwszy rzut oka, czy i kiedy możesz lecieć.", '', "Jest darmowa, bez reklam i bez rejestracji, na Androida, iPhone'a i w przeglądarce.", '', "Zajrzyj:", 'https://mariusxyz-blip.github.io/flugwetter/', '', "Może wkrótce znów polecimy razem. Samych udanych lądowań! 😊"];
  return ["Poleć znajomym", `<p>Dzięki, że polecasz aplikację! Przed udostępnieniem możesz jeszcze zmienić tekst.</p><textarea id="mx" rows="13" aria-label="Wiadomość">${esc(T.join('\n'))}</textarea><p><button class="btn" id="mg" autofocus>Udostępnij</button></p>`];
};
document.addEventListener('click', e => { // Trimmer umschalten
  const b = e.target.closest('[data-trim]'); if (!b || !view) return; store.set('trim', +b.dataset.trim); again2($('#pf .hrs'), `[data-trim="${b.dataset.trim}"]`, b);
});
document.addEventListener('click', e => {
  if (e.target.closest('#ef')) { info('emp'); return; }
  if (e.target.closest('#mf') && view) { info("z"); return; }
  if (e.target.closest('[data-mot]')) { if (!motorsAll().length) { em = 0; motForm(); } go('e'); $('#mot').scrollIntoView(); $('#motv').focus({ preventScroll: true }); return; }
  if (e.target.id !== 'mg') return; const t = $('#mx').value, copy = () => { $('#mx').select(); $('#mg').textContent = document.execCommand('copy') ? "Skopiowano, wklej teraz do wiadomości" : "Przytrzymaj tekst palcem"; };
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
const wx = r => { const c = r.code; return c === 45 || c === 48 ? ['fog', "Mgła"] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', "Śnieg"] : c >= 95 ? ['rain', "Burza"] : c >= 51 ? ['rain', "Deszcz"] : r.cloud == null ? ['cloud', "brak informacji"] : r.cloud < 25 ? ['sun', "słonecznie"] : r.cloud < 75 ? ['part', "częściowe zachmurzenie"] : ['cloud', "pochmurno"]; };
const GRAY = [['#d3ebfa', '#14384d'], ['#b9d3e2', '#14384d'], ['#9db5c3', '#0f2a3a'], ['#5d7584', '#fff'], ['#435866', '#fff']];
function clouds(d) { // Himmel als Schnittbild: oben hohe, unten tiefe Wolken
  if (!d.rows.length || d.rows.every(r => r.cloud == null)) return '';
  const R = d.rows, mean = R.reduce((a, r) => a + (r.cloud || 0), 0) / R.length, low = Math.max(...R.map(r => r.low || 0));
  const word = mean < 15 ? "Przeważnie czyste niebo" : mean < 40 ? "Przeważnie słonecznie" : mean < 70 ? "Zachmurzenie zmienne" : mean < 90 ? "Przeważnie pochmurno" : "Prawie cały czas pochmurno";
  const cell = v => {
    if (v == null) return '<td class="tn">–</td>';
    const [b, f] = GRAY[v < 15 ? 0 : v < 40 ? 1 : v < 65 ? 2 : v < 88 ? 3 : 4], k = v < 5 ? 0 : .5 + v * .006; // Wolke wächst mit der Bedeckung
    return `<td style="background:${b};color:${f}"><svg class="cl" viewBox="0 0 34 20" aria-hidden="true">${k ? `<path transform="translate(${(17 - 16.2 * k).toFixed(1)} ${(10 - 11 * k).toFixed(1)}) scale(${k.toFixed(2)})" d="${CL}" fill="#fff"/>` : ''}</svg>${r0(v)}</td>`;
  };
  const row = (n, s, k) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(r => cell(r[k])).join('')}</tr>`;
  return `${fold('wolken', 'cloud', "Chmury", `${word}, niskie do ${r0(low)} %`, 'wolken', `<div class="sc"><table class="m sky2"><tr><th>Godz.</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
<tr><th scope="row"><b>Pogoda</b></th>${R.map(r => { const [k, n] = wx(r); return `<td class="wx"><svg viewBox="0 0 32 32" fill="none" role="img" aria-label="${n}">${WX[k]}</svg></td>`; }).join('')}</tr>
${row("Wysokie", "od 8 km", 'high')}${row("Średnie", '3–8 km', 'mid')}${row("Niskie", "do 3 km", 'low')}
<tr><th scope="row"><b>Razem</b></th>${R.map(r => `<td class="tn"><b>${r0(r.cloud)}</b></td>`).join('')}</tr>
<tr><th scope="row"><b>Podstawa</b>ok., ${HU}</th>${R.map(r => `<td class="${r.probs.cloud ? 't1' : 'tn'}">${r.base == null || (r.low || 0) < 20 ? '–' : hn(Math.round(r.base / 50) * 50)}</td>`).join('')}</tr></table></div><p class="s">Zachmurzenie w procentach (ICON). Im ciemniejsze pole, tym więcej chmur. Czas lokalny.</p>`)}`;
}
// Stationen, die mosmix.de kennt (Stand 12/2026). Andere öffnen dort nur „Keine Station festgelegt“
const MMZ = '06210 06235 06240 06242 06250 06260 06270 06275 06279 06280 06290 06310 06330 06344 06350 06370 06375 06380 06590 06601 06604 06605 06606 06609 06610 06612 06616 06619 06620 06621 06623 06624 06625 06626 06628 06629 06630 06631 06632 06633 06635 06636 06637 06638 06639 06641 06643 06645 06646 06647 06648 06650 06651 06655 06657 06659 06660 06664 06666 06669 06670 06672 06673 06674 06675 06676 06678 06679 06680 06681 06682 06683 06685 06687 06688 06689 06690 06693 06700 06702 06704 06705 06710 06711 06712 06717 06720 06722 06724 06727 06730 06734 06735 06744 06745 06748 06750 06751 06753 06756 06759 06760 06762 06770 06771 06775 06778 06780 06782 06783 06784 06786 06787 06788 06790 06791 06792 06793 06794 06795 06796 06798 06799 06990 10015 10018 10020 10022 10026 10028 10033 10034 10035 10037 10038 10042 10044 10046 10055 10063 10091 10093 10097 10113 10122 10125 10126 10129 10130 10131 10136 10139 10142 10143 10146 10147 10150 10152 10156 10161 10162 10168 10170 10172 10177 10180 10181 10184 10193 10200 10203 10210 10215 10218 10224 10234 10235 10238 10246 10249 10253 10261 10264 10267 10268 10270 10272 10273 10277 10280 10281 10282 10289 10291 10305 10306 10308 10309 10312 10314 10315 10317 10320 10321 10324 10325 10326 10334 10335 10338 10343 10348 10356 10359 10361 10365 10368 10376 10379 10381 10382 10384 10385 10389 10393 10396 10400 10401 10403 10404 10405 10406 10410 10416 10418 10424 10426 10427 10430 10432 10433 10435 10438 10439 10441 10442 10444 10449 10452 10453 10454 10457 10458 10460 10466 10469 10471 10474 10476 10480 10487 10488 10490 10492 10493 10495 10496 10499 10500 10501 10502 10505 10506 10510 10513 10514 10515 10516 10517 10519 10520 10521 10526 10532 10534 10535 10536 10537 10540 10542 10544 10546 10548 10552 10554 10555 10557 10558 10564 10565 10567 10569 10574 10575 10577 10578 10579 10582 10591 10609 10613 10615 10616 10617 10618 10619 10628 10633 10635 10637 10640 10641 10645 10646 10648 10655 10658 10671 10675 10677 10684 10685 10686 10688 10704 10706 10708 10714 10722 10724 10727 10729 10731 10733 10735 10736 10738 10739 10742 10743 10747 10755 10756 10761 10763 10765 10771 10776 10777 10782 10788 10791 10796 10803 10805 10815 10818 10827 10828 10836 10837 10838 10840 10850 10852 10853 10856 10857 10858 10860 10863 10865 10870 10872 10875 10893 10895 10908 10929 10935 10945 10946 10947 10948 10954 10962 10963 10980 10982 11001 11008 11010 11012 11015 11018 11019 11020 11021 11022 11028 11030 11032 11034 11035 11036 11040 11053 11055 11060 11070 11075 11078 11082 11101 11105 11109 11110 11112 11116 11120 11128 11130 11132 11134 11140 11141 11143 11144 11145 11146 11148 11149 11150 11154 11156 11157 11165 11170 11172 11174 11176 11182 11190 11192 11194 11201 11204 11210 11212 11213 11231 11240 11245 11270 11292 11295 11308 11312 11314 11322 11350 11354 11355 11357 11380', MMP = '0004 0006 0009 0012 0013 0016 0017 0018 0019 0020 0021 0022 0023 0025 0026 0027 0028 0029 0030 0031 0032 0033 0034 0035 0036 0037 0038 0039 0040 0041 0042 0043 0044 0045 0050 0051 0053 0054 0055 0056 0057 0058 0059 0060 0061 0062 0063 0065 0066 0067 0068 0069 0091 0092 0101 0102 0103 0104 0105 0106 0107 0108 0109 0110 0111 0112 0113 0114 0119 0120 0121 0122 0123 0124 0125 0126 0127 0128 0129 0130 0131 0132 0133 0134 0135 0136 0137 0138 0139 0140 0141 0142 0143 0144 0145 0146 0147 0148 0149 0150 0151 0152 0157 0158 0159 0160 0161 0174 0175 0176 0177 0178 0179 0180 0181 0182 0183 0184 0185 0186 0187 0188 0189 0190 0191 0192 0193 0194 0195 0196 0197 0198 0199 0200 0201 0202 0203 0204 0205 0206 0207 0208 0209 0210 0211 0212 0213 0214 0215 0216 0217 0218 0219 0220 0221 0222 0223 0224 0225 0226 0227 0228 0229 0230 0231 0232 0233 0234 0247 0248 0249 0250 0251 0252 0253 0254 0255 0256 0257 0258 0259 0260 0261 0262 0263 0264 0265 0266 0267 0268 0269 0273 0274 0275 0276 0277 0278 0279 0280 0281 0282 0283 0284 0285 0286 0288 0289 0290 0291 0292 0293 0295 0297 0298 0299 0300 0301 0302 0303 0304 0305 0306 0307 0308 0309 0310 0311 0312 0314 0326 0327 0328 0329 0330 0331 0332 0346 0347 0348 0349 0350 0351 0352 0353 0354 0355 0356 0357 0358 0359 0360 0361 0362 0363 0364 0365 0366 0385 0386 0387 0388 0389 0390 0391 0392 0393 0394 0395 0402 0403 0409 0410 0411 0412 0413 0414 0415 0416 0430 0431 0432 0433 0434 0435 0441 0442 0443 0444 0445 0446 0476 0477 0481 0482 0483 0484 0488 0489 0490 0491 0494 0495 0496 0497 0498 0499 0500 0501 0502 0503 0504 0505 0506 0507 0508 0509 0510 0511 0512 0513 0514 0515 0516 0532 0533 0534 0559 0560 0561 0576 0577 0578 0600 0601 0602 0603 0604 0605 0606 0607 0608 0609 0610 0616 0617 0618 0619 0620 0621 0622 0624 0625 0626 0627 0628 0629 0630 0631 0632 0633 0634 0635 0636 0637 0638 0639 0640';
const mmHas = id => /^\d{5}$/.test(id) ? MMZ.includes(id) : /^P\d{4}$/.test(id) ? MMP.split(' ').includes(id.slice(1)) : /^[KN]\d{4}$/.test(id) && !/^N96(08|09|10)$/.test(id);
function mosmix(d) { // Punktprognose neben ICON
  const R = d.rows, m = raw.mos; if (!R.length) return '';
  if (!m || !R.some(r => r.mos)) { // Karte bleibt sichtbar und sagt, warum Werte fehlen
    const w = raw.mosErr ? ["Obecnie niezaładowane", "Usługa nie odpowiedziała. Aplikacja spróbuje ponownie sama."] : m ? ["Brak wartości na ten dzień", "Najbliższa stacja nie podaje nic na ten dzień."] : ["Brak stacji w pobliżu", "W promieniu 30 km nie ma odpowiedniej stacji na podobnej wysokości."];
    return fold('mos', 'flag', "MOSMIX na miejscu", w[0], 'mos', `<p class="s">${w[1]}</p>${raw.mosErr ? "<button class=\"btn g mb\" data-mr>Spróbuj ponownie</button>" : ''}`);
  }
  const lv = (v, k) => v == null ? 'tn' : v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2';
  const V = R.filter(r => r.mos && r.mos.gu != null), df = V.length ? V.reduce((a, r) => a + r.mos.gu - r.gui, 0) / V.length : 0;
  const say = !V.length ? "Nie podaje porywów" : Math.abs(df) < 3 ? "Porywy mniej więcej jak ICON" : `Porywy o ${wv(Math.abs(df))} km/h ${df > 0 ? "silniejsze" : "słabsze"} niż ICON`;
  const row = (n, s, f) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(f).join('')}</tr>`, two = (n, k, l) => row(n, 'MOSMIX', r => `<td class="${lv(r.mos && r.mos[k], l)}">${wv(r.mos && r.mos[k])}</td>`) + `<tr class="vs"><th scope="row">ICON</th>${R.map(r => `<td>${wv(r[k + 'i'])}</td>`).join('')}</tr>`;
  return `${fold('mos', 'flag', "MOSMIX na miejscu", say, 'mos', `<p class="s ld">Najbliższa stacja pogodowa, ${m.km < 1 ? "mniej niż 1" : r0(m.km)} km stąd</p><div class="sc"><table class="m sky2"><tr><th>Godz.</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
${two("Ziemia", 'g', 'ground')}${V.length ? two("Porywy", 'gu', 'gust') : ''}${row("Deszcz", "procent", r => `<td class="tn">${r0(r.mos && r.mos.pp)}</td>`)}${row("Widoczność", 'km', r => { const v = r.mos && r.mos.vis; return `<td class="${v == null ? 'tn' : v < 1500 ? 't2' : v < 3000 ? 't1' : 'tn'}">${v == null ? '–' : v >= 10000 ? '>10' : de(v / 1000)}</td>`; })}
</table></div>${mmHas(m.id) ? `<button class="btn g mb" data-m="${esc(m.id)}">Wykres na mosmix.de</button>` : ''}`)}`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const u = 'https://mosmix.de/online.html#/' + encodeURIComponent(b.dataset.m) + '/start'; native ? native.open(u) : window.open(u, '_blank', 'noopener'); });
const THN = ["Spokojnie", "Słaba", "Umiarkowana", "Silna"];
function calm(d) { // ein Satz: wann ist die Luft ruhig?
  const R = d.rows.filter(r => r.th != null); if (!R.length) return '';
  const hi = R.filter(r => thL(r.th) >= 1); if (!hi.length) return R.some(r => r.gu > LIM.gust[0] || r.gu - r.g > LIM.spread[0]) ? "Prawie bez termiki, ale niespokojnie przez porywy" : "Prawie bez termiki, powietrze pozostaje spokojne";
  const m = Math.max(...hi.map(r => thL(r.th)));
  return `Termika ${['', "słaba", "umiarkowana", "silna"][m]}, niespokojnie ok. ${spans(hi.map(r => r.T))}`;
}
function thermik(d) {
  const R = d.rows; if (!R.some(r => r.th != null)) return '';
  const max = Math.max(3, ...R.map(r => r.th || 0));
  return `${fold('therm', 'therm', "Termika", calm(d), 'therm', `<div class="sc"><div class="th">${R.map(r => { const l = r.th == null ? 'x' : thL(r.th); return `<div><b>${r.th == null ? '–' : de(r.th)}</b><span><i class="h${l}" style="height:${((r.th || 0) / max * 100).toFixed(0)}%"></i></span><em>${hr(r.T)}</em><small>${r.th == null || l === 0 ? '–' : hn(Math.round(r.top / 100) * 100)}</small></div>`; }).join('')}</div></div>
<div class="lg">${THN.map((n, i) => `<span><i class="h${i}"></i>${n}${i ? ` od ${de(TH[i - 1])}` : ''}</span>`).join('')}</div><p class="s">U góry: typowe wznoszenie w m/s (GFS). Na dole: godzina i jak wysoko mniej więcej sięga termika, w ${HU} nad ziemią.</p>`)}`;
}
function compare(d) {
  const ms = Object.keys(MODELS).map(m => ({ ...(d.models.find(x => x.m === m) || { m, v: '?' }), n: MODELS[m].name, by: MODELS[m].by }));
  const sw = (m, n) => `<label class="us"><span>${USE.includes(m) ? "liczy się" : "nie liczy się"}</span><input type="checkbox" role="switch" data-u="${m}" aria-label="Uwzględnij ${n}"${USE.includes(m) ? ' checked' : ''}></label>`;
  const top = Math.max(LIM.alt[1] * 1.4, ...ms.filter(x => x.alt).map(x => x.alt[1])), pc = v => Math.min(100, v / top * 100);
  return `${fold('cmp', 'layers', "Porównanie modeli", votes(d) || "Co każdy model mówi o wietrze", 'cmp', `<p class="s ld">Tylko wiatr, ${d.k === 0 && d.v !== 'VORBEI' ? "reszta dnia" : "cały dzień"}. Paski: wiatr na ${refT()} nad ziemią</p>
${ms.map(x => `<div class="mo${USE.includes(x.m) ? '' : ' off'}"><div class="mt"><b>${x.n}</b><small>${x.by}</small>${x.v && x.v !== '?' ? `<em class="${x.v}">${VT[x.v]}</em>` : ''}${sw(x.m, x.n)}</div>${x.alt ? `<div class="tk">${LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v).toFixed(1)}%"></u>`).join('')}<i class="f${altL(x.alt[1])}" style="left:${Math.min(97, pc(x.alt[0])).toFixed(1)}%;width:${Math.max(3, pc(x.alt[1]) - pc(x.alt[0])).toFixed(1)}%"></i></div>
<div class="mv">${x.g ? `<span>Ziemia <b>${wrange(x.g)}</b></span><span>Porywy <b>${wrange(x.gu)}</b></span>` : ''}<span>Wysokość <b>${wrange(x.alt)}</b></span></div>` : "<div class=\"mv\">brak danych na ten dzień</div>"}</div>`).join('')}
${raw.mos ? `<div class="mo${USE.includes('mos') ? '' : ' off'}"><div class="mt"><b>MOSMIX</b><small>Stacja DWD</small>${sw('mos', 'MOSMIX')}</div><div class="mv">Liczy się tylko dla ziemi i porywów, często surowszy</div></div>` : ''}
<p class="s" id="um" role="status">Wszystko w km/h. Przełącznikami wybierasz, co liczy się dla Tak lub Nie. Kreski na pasku to twoje granice (${wl(LIM.alt[0])} i ${wl(LIM.alt[1])}).</p>`)}`;
}
function sunArc(d) {
  const n = nowL(), f = (n - d.rise) / (d.sset - d.rise), on = d.k === 0 && f >= 0 && f <= 1, a = Math.PI * (1 - f), x = 160 + 130 * Math.cos(a), y = 104 - 88 * Math.sin(a);
  return `<div class="sun"><svg viewBox="0 0 320 112" role="img" aria-label="Słońce od ${hm(d.rise)} do ${hm(d.sset)}"><path d="M30 104A130 88 0 0 1 290 104z" fill="#fff" opacity=".35"/><path d="M30 104A130 88 0 0 1 290 104" fill="none" stroke="#b56a00" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/><path d="M8 104H312" stroke="#8a5200" stroke-width="2" stroke-linecap="round"/>${on ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#f08a00" stroke="#fff" stroke-width="3"/>` : ''}<text x="160" y="80" text-anchor="middle" font-size="26" font-weight="700" fill="#2f1c00">${Math.floor((d.sset - d.rise) / H)} h ${Math.round((d.sset - d.rise) % H / MIN)} min</text><text x="160" y="97" text-anchor="middle" font-size="13" fill="#5a3600">Światło dzienne</text></svg>
<div class="st"><div>Wschód<b>${hm(d.rise)}</b></div><div>Zachód<b>${hm(d.sset)}</b></div><div>+30 min<b>${hm(d.end)}</b></div><div>Zmierzch<b>${hm(d.civil)}</b></div></div></div>`;
}
function more(d) {
  const v = d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : d.rows, R = v.length ? v : d.rows, g = k => { const a = R.map(r => r[k]).filter(x => x != null); return a.length ? [Math.min(...a), Math.max(...a)] : null; };
  const t = g('t2'), b = g('base'), rows = [];
  const add = (i, n, s, x) => rows.push(`<div>${ico(i)}<span>${n}</span><b>${x}</b>${s ? `<small>${s}</small>` : ''}</div>`);
  if (t) { add('temp', "Temperatura", '', range(t) + ' °C'); if (t[0] <= 10) { const c = 13.12 + .6215 * t[0] + (.3965 * t[0] - 11.37) * VA ** .16; add('wind', "Odczuwalna w locie", `przy ${wv(VA)} km/h pędu powietrza blisko ziemi`, r0(c) + ' °C'); } }
  const s = R.map(r => r.t2 != null && r.td != null ? r.t2 - r.td : null).filter(x => x != null); if (s.length) add('drop', "Różnica do punktu rosy", "poniżej 2 °C rośnie ryzyko mgły", de(Math.min(...s)) + ' °C');
  if (g('cloud')) add('cloud', "Chmury", "niskie chmury: " + range(g('low')) + ' %', range(g('cloud')) + ' %');
  if (b) add('base', "Podstawa chmur", "zgrubny szacunek, niedokładny przy niskim stratusie", `~${hgt(Math.round(b[0] / 50) * 50)}`);
  if (g('qnh')) add('gauge', 'QNH', 'hPa', range(g('qnh'))); if (g('frz')) add('snow', "Izoterma 0 °C", "nad poziomem morza", hgt(Math.round(g('frz')[0] / 50) * 50));
  if (g('cape')) add('storm', 'CAPE', "Energia burzowa, od 200 ostrożnie", r0(g('cape')[1]) + ' J/kg');
  return `${fold('sun', 'sun', "Słońce", d.sset - d.rise > 23.9 * H ? "Słońce polarne, nie zachodzi" : `Wschód ${hm(d.rise)}, zachód ${hm(d.sset)}`, 'sun', `<p class="s ld">Okna lotne kończą się najpóźniej 30 min po zachodzie słońca</p>${sunArc(d)}`)}${fold('luft', 'temp', "Powietrze i chmury", [t && range(t) + ' °C', g('qnh') && 'QNH ' + range(g('qnh'))].filter(Boolean).join(', ') || "Temperatura, chmury, ciśnienie", 'luft', `<p class="s ld">${d.wins.length ? "Dla okna lotnego" : "Dla pokazanych godzin"}</p><div class="gr">${rows.join('')}</div>`)}`;
}
const LINKS = () => [["Mapa wiatru", 'Windy, ICON-D2', `https://www.windy.com/${LAT}/${LON}?iconD2,${LAT},${LON},10`], ["Radar opadów", 'Windy', `https://www.windy.com/-Weather-radar-radar?radar,${LAT},${LON},9`]];
const LI = ['map', 'radar'];
// Einmal bestätigen, danach steht der Hinweis dauerhaft bei „Vor dem Start prüfen“
const duty = () => store.get('ok') ? '' : `<section class="ask duty" id="duty"><h2>Najpierw przeczytaj</h2><p>Ta aplikacja to tylko pomoc. <b>Przed każdym lotem musisz samodzielnie sprawdzić pogodę</b>, także przy „Tak”.</p><p>Prognozy i obliczenia mogą być błędne, nieaktualne lub niepełne. Wszystkie dane są bez gwarancji. O starcie decydujesz sam.</p><button class="btn" data-ok>Rozumiem</button></section>`;
document.addEventListener('click', e => { if (e.target.closest('[data-ok]')) { store.set('ok', 1); $('#duty').remove(); scrollTo(0, 0); } });
const links = () => `<section class="links">${head('check', "Sprawdź przed startem", '', 'links')}<p class="dy"><b>Zawsze sprawdź pogodę samodzielnie.</b> Wszystkie dane w aplikacji są bez gwarancji.</p><div>${LINKS().map((l, i) => `<button data-l="${i}">${ico(LI[i])}<b>${l[0]}</b><small>${l[1]}</small></button>`).join('')}</div></section>`;

function render(err) {
  $('#fq').innerHTML = ul(refSel()); $('#eh').innerHTML = seg();
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = "Brak miejsca"; $('#app').innerHTML = "<section class=\"ask\"><h2>Gdzie latasz?</h2><p>Wybierz swoje startowisko. Dla niego aplikacja obliczy pogodę lotną.</p><button class=\"btn\" data-w>Wybierz miejsce</button></section>"; flugDraw(); return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (lost) msg += "<div class=\"warn\">Twoja przeglądarka nie zapisuje miejsca, przy następnym otwarciu zniknie. Na iPhonie: Ustawienia, Safari, wyłącz „Blokuj wszystkie cookies”.</div>";
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? "Brak danych" : "Ładowanie …"; view = null; flugDraw(); return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? "Twoje miejsce leży tak wysoko, że do twojej wysokości lotu brak danych o wietrze. Wybierz niższe miejsce albo w ustawieniach przy skrzydle przywróć wartości domyślne." : days && days.slice(1, 4).every(dark) ? "Obecnie dzień w twoim miejscu jest za krótki na okno lotne." : "Zapisane dane są za stare lub niepełne. Odśwież."}</div>`; $('#app').innerHTML = ''; $('#st').textContent = "Brak aktualnych danych"; view = null; flugDraw(); return; }
  if (old) msg += `<div class="warn old">Uwaga: dane sprzed ${Math.round(age)} godz. Nie decyduj na ich podstawie, najpierw odśwież.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">Nie pobrano: ${esc(miss.join(', '))}. Wynik opiera się na pozostałych źródłach.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `Stan ${hm(L)}` : `Stan ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = ul(duty() + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Dziś"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: "Tak", VIELLEICHT: "Może", NEIN: "Nie", VORBEI: "Po czasie", '?': '?' }[x.v]}</span></button>`).join('')}</div>` + alerts() + hero(d, days, old) + measured(d) + `<div class="mfr"><button id="mf"${d.wins.length && !old ? '' : ' disabled'}>${ico('team')}<span>Kto leci ze mną?</span></button>${ib('wer', "Kto leci ze mną?")}</div>` + ask() + myPlaces()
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
const ask = () => app && !cfg ? `<section class="ask"><h2>Powiadomić cię, gdy pogoda będzie lotna?</h2><p>Wieczorem o 18:00, jeśli następnego dnia możesz latać. W innym razie telefon milczy.</p><button class="btn" data-n="yes">Tak, proszę</button><button class="btn g" data-n="no">Nie</button></section>` : '';
function setNote(c) { cfg = { ...conf(), ...c }; store.set('note', cfg); showNote(); if (last) tell(last); }
function showNote(msg) {
  if (!app) return; $('#note').hidden = false; const c = conf(), ok = native.canNotify();
  $('#no').checked = c.on; $('#nm').checked = c.maybe; $('#nh').value = c.hour; $('#nd').hidden = !c.on;
  $('#nw').hidden = !c.on || ok; $('#ns').textContent = msg || '';
}
window.onNotify = ok => showNote(ok ? '' : "Powiadomienia są zablokowane w ustawieniach telefonu.");
document.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; setNote({ on: b.dataset.n === 'yes' }); if (cfg.on) native.askNotify(); render(''); });
$('#no').onchange = e => { setNote({ on: e.target.checked }); if (cfg.on) native.askNotify(); render(''); };
$('#nm').onchange = e => setNote({ maybe: e.target.checked }); $('#nh').onchange = e => setNote({ hour: +e.target.value });
$('#nt').onclick = () => showNote(native.notify("Test: tak powiadamia Flugwetter", "Jeśli to czytasz, powiadomienia docierają na twój telefon.") ? "Wysłano testowe powiadomienie." : "Powiadomienia są zablokowane w ustawieniach telefonu.");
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
  $('#wh').textContent = many ? "Dotknij skrzydła, na którym latasz. Obowiązuje we wszystkich miejscach." : "Dotknij skrzydła, aby zmienić prędkość i granice wiatru.";
  $('#ws').innerHTML = W.map(x => { const on = x.id === act, open = x === w, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${WINGI}<span><b>${esc(x.name)}</b><small>${wv(x.va)}${x.vs ? '–' + wv(x.vs) : ''} ${WUS[WU][0].replace('/', '&#47;')}</small>${many && on ? "<em>Wybrane</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-wa="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-wk="${x.id}" aria-expanded="${open}" aria-label="Edytuj ${esc(x.name)}"><span>Zmień</span>${cv}</button></div>` : `<button class="wa" data-wk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  $('#wc').hidden = W.length >= 6;
  if (!w) return; $('.wk.on').append(f); $('#wn').value = w.name; $('#wd').hidden = !w.id; $('#wd').textContent = "Usuń skrzydło"; const LIM = w.lim;
  put($('#va'), w.va); put($('#vs'), w.vs);
  $('#lim').innerHTML = "<span></span><small>zielony do</small><small>żółty do</small>" + [['ground', "Wiatr przy ziemi"], ['gust', "Porywy"], ['spread', "Porywistość"], ['alt', "Wiatr wys."]].map(([k, n]) => `<span>${n}</span>` + [0, 1].map(i => `<input inputmode="decimal" aria-label="${n} ${i ? "żółty" : "zielony"} do" data-k="${k}" data-i="${i}" ${field(LIM[k][i])}>`).join('')).join('');
}
$('#sv').onclick = () => {
  const say = t => { $('#le').textContent = ul(t); }, va = num($('#va')); if (!(va >= 19.9 && va <= 80.1)) return say(`Wpisz prędkość własną między ${wl(20)} a ${wl(80)} km/h.`);
  const vs = $('#vs').value.trim() ? num($('#vs')) : 0; if (vs !== 0 && !(vs >= va && vs <= 90.1)) return say(`Prędkość z otwartymi trymerami musi być co najmniej taka jak z zamkniętymi, najwyżej ${wl(90)} km/h.`);
  const n = { ground: [], gust: [], spread: [], alt: [] }; document.querySelectorAll('#lim input').forEach(i => { n[i.dataset.k][+i.dataset.i] = num(i); });
  if (Object.values(n).some(([a, b]) => !(a > 0 && b >= a && b <= 100.1))) return say("Wpisz liczby, „żółty” co najmniej tak wysoki jak „zielony”.");
  const w = ewing(); saveWing({ id: w.id, name: $('#wn').value.trim().slice(0, 30) || w.name, lim: n, va, vs }); setWing(); limForm(); showPlace(); say("Zapisano."); render('');
};
$('#df').onclick = () => { const w = ewing(); if (w.id) saveWing({ ...w, lim: DEFAULT_LIM, va: 38, vs: 48 }); else for (const k of ['lim', 'va', 'vs']) store.set(k, null); setWing(); setRef(REF0); store.set('ref', null); setUse(); store.set('use', null); limForm(); $('#le').textContent = "Przywrócono wartości domyślne."; render(''); };
const seg = () => `<div class="seg" role="group" aria-label="Jednostki"><button data-un="m" aria-pressed="${WU === 'kmh'}">km&#47;h, m</button><button data-un="air" aria-pressed="${WU === 'kn'}">kn, ft</button></div>`;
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
  $('#moth').textContent = !A.length ? "Na tej podstawie aplikacja oblicza twój zasięg." : many ? "Dotknij silnika, z którym lecisz." : "Dotknij silnika, aby zmienić paliwo i zużycie.";
  $('#ml').innerHTML = A.map(x => { const on = x.id === act.id, open = x === m, cv = '<svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>', t = `${MOTI}<span><b>${esc(x.name)}</b><small>${lit(x.tank)} l, starcza na około ${dur(fuelH(x))}</small>${many && on ? "<em>Wybrany</em>" : ''}</span>`;
    return `<div class="wk${open ? ' on' : ''}${many && on ? ' ak' : ''}">${many ? `<div class="wr"><button class="wa" data-ma="${x.id}" aria-pressed="${on}">${t}</button><button class="we" data-mk="${x.id}" aria-expanded="${open}" aria-label="Edytuj ${esc(x.name)}"><span>Zmień</span>${cv}</button></div>` : `<button class="wa" data-mk="${x.id}" aria-expanded="${open}">${t}${cv}</button>`}</div>`; }).join('');
  if (m) $('#ml .on').append(f); $('#mc').hidden = neu || A.length >= 6; $('#mc').textContent = A.length ? "+ Dodaj kolejny silnik" : "Wpisz silnik"; $('#mm').textContent = f.hidden ? msg : ''; $('#motl').textContent = f.hidden ? '' : msg;
  const v = m || {}; let nr = A.length + 1; while (A.some(x => x.name === `Silnik ${nr}`)) nr++;
  $('#motn').value = v.name || (A.length ? `Silnik ${nr}` : "Mój silnik"); $('#motv').value = v.tank ? lit(v.tank) : ''; $('#motu').value = v.use ? lit(v.use) : ''; $('#moto').value = v.useO ? lit(v.useO) : ''; $('#motr').value = v.res ?? 30;
  $('#motx').hidden = false; $('#motx').textContent = neu ? "Anuluj" : "Usuń";
}
$('#mots').onclick = () => {
  const n = i => parseFloat($(i).value.replace(',', '.')), tank = n('#motv'), use = n('#motu'), o = $('#moto').value.trim() ? n('#moto') : 0, say = t => { $('#motl').textContent = t; };
  if (!(tank >= 1 && tank <= 40)) return say("Wpisz od 1 do 40 litrów paliwa.");
  if (!(use >= 1 && use <= 20)) return say("Wpisz zużycie od 1 do 20 litrów na godzinę.");
  if (o !== 0 && !(o >= use && o <= 30)) return say("Z otwartym trymerem zużycie jest co najmniej takie jak z zamkniętym.");
  const A = motorsAll(), id = em || Math.max(0, ...A.map(x => x.id)) + 1, first = !A.length; store.set('motors', A.filter(x => x.id !== id).concat({ id, name: $('#motn').value.trim().slice(0, 30) || (first ? "Mój silnik" : `Silnik ${id}`), tank, use, useO: o, res: +$('#motr').value }).sort((a, b) => a.id - b.id));
  if (first) store.set('mot', id); em = id; motForm("Zapisano."); render('');
};
$('#motx').onclick = e => { // neuer Motor: abbrechen; sonst zweimal tippen. War er ausgewählt, gilt wieder der erste
  if (!em) { em = null; motForm(); return; } if (e.target.textContent === "Usuń") { e.target.textContent = "Na pewno usunąć?"; return; }
  store.set('motors', motorsAll().filter(x => x.id !== em)); em = undefined; motForm(); $('#mm').textContent = "Silnik usunięty."; render('');
};
$('#mc').onclick = () => { em = 0; motForm(motorsAll().length ? "Wpisz wartości kolejnego silnika." : ''); $('#motn').focus(); $('#motn').select(); };
$('#ml').onclick = e => {
  const a = e.target.closest('[data-ma]'), b = e.target.closest('[data-mk]'), q = a || b; if (!q) return; const k = a ? 'ma' : 'mk', id = +q.dataset[k], y = q.getBoundingClientRect().top;
  if (a) { store.set('mot', id); if (em === 0) em = null; } else em = em === id ? null : id; motForm(); if (a) render('');
  const n = $(`[data-${k}="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y);
};
motForm();
$('#ws').onclick = e => { const a = e.target.closest('[data-wa]'); if (a) { store.set('wing', +a.dataset.wa); $('#le').textContent = $('#wm').textContent = ''; setWing(); limForm(); showPlace(); render(''); $(`[data-wa="${a.dataset.wa}"]`).focus({ preventScroll: true }); return; } const b = e.target.closest('[data-wk]'); if (!b) return; const id = +b.dataset.wk, y = b.getBoundingClientRect().top; ew = ew === id ? null : id; $('#le').textContent = $('#wm').textContent = ''; limForm(); const n = $(`[data-wk="${id}"]`); n.focus({ preventScroll: true }); scrollBy(0, n.getBoundingClientRect().top - y); };
$('#wc').onclick = () => { // weiterer Schirm: startet mit den Werten des jetzigen
  const W = wingsAll(); let nr = W.length + 1; while (W.some(w => w.name === `Skrzydło ${nr}`)) nr++; // kein Name doppelt
  const id = Math.max(...W.map(w => w.id)) + 1; saveWing({ ...wingNow(), id, name: `Skrzydło ${nr}` }); ew = id; limForm(); showPlace(); render(''); $('#wm').textContent = '';
  $('#le').textContent = "Dodano nowe skrzydło. Nadaj mu nazwę i dopasuj wartości."; $('#wn').focus(); $('#wn').select();
};
$('#wd').onclick = e => { // zweimal tippen; war er ausgewählt, gilt wieder der erste
  if (!ew) return; if (e.target.textContent === "Usuń skrzydło") { e.target.textContent = "Na pewno usunąć?"; return; }
  const id = ew; store.set('wings', (store.get('wings') || []).filter(w => w.id !== id));
  if (store.get('wing') === id) store.set('wing', 0); ew = undefined; setWing(); limForm(); showPlace(); render(''); $('#wm').textContent = "Skrzydło usunięte.";
};
window.onAppResume = () => { showNote(); if (takeShared() || fresh) return; if (!raw || Date.now() - raw.at > 20 * MIN) { sel = null; load(); } render(''); };

// ---- Ort wählen
const f5 = v => String(Math.round(v * 1e5) / 1e5), fmt = p => `${de(p.lat, 4)} / ${de(p.lon, 4)}`;
let map = null, pin = null, draft = null;
function showPlace() { $('#pn').textContent = fresh ? "Brak miejsca" : place.name; $('#pc').textContent = fresh ? "Dla całej Europy, najdokładniej w Niemczech i krajach sąsiednich" : fmt(place) + (wingsAll().length > 1 ? ', ' + wingNow().name : ''); $('#pb em').textContent = fresh ? "Wybierz miejsce" : "Zmień miejsce"; }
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
    const d = ovDays(p), cur = samePlace(p, place), em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Tak", VIELLEICHT: "Może", NEIN: "Nie", VORBEI: "Po czasie" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const w = (d || []).slice(0, 2).filter(x => x.wins.length).map(x => `${x.k ? "Jutro" : "Dziś"} ${when(x)}`);
    return `<button data-op="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${w.map(x => `<small>${x}</small>`).join('')}</b>${em(0)}${em(1)}</button>`; }).join('');
}
function ovDraw() { const o = $('#op'); if (o) o.innerHTML = ovRows(); }
function myPlaces() { // Übersicht auf der Hauptseite, ab zwei Plätzen
  const n = (store.get('places') || []).length; if (n < 2) return '';
  return fold('orte', 'map', "Moje miejsca", `Miejsca: ${n}, porównanie dziś i jutro`, 'orte', `<div class="ol"><div class="plh"><span></span><span>Dziś</span><span>Jutro</span></div><div id="op">${ovRows()}</div></div>`);
}
document.addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (!b) return; const p = (store.get('places') || [])[b.dataset.op]; if (p && !samePlace(p, place)) { usePlace(p); scrollTo(0, 0); } });
let edit = false, gone = null; // Orte löschen: Modus und zuletzt gelöschter Ort {p, i}
function places(ps = store.get('places') || []) {
  const show = ps.length > 1 || (ps.length === 1 && (fresh || !samePlace(ps[0], place))) || !!gone; $('#pl').hidden = !show; if (!show) return;
  const miss = new Set();
  $('#pl').innerHTML = `<div class="plh"><h3>Moje miejsca</h3>${edit ? '' : "<span>Dziś</span><span>Jutro</span>"}</div>` + ps.map((p, i) => {
    const d = ovDays(p), cur = !fresh && samePlace(p, place), src = cur ? raw : OV.get(pk(p)); if (d && src) src.failed.filter(m => USE.includes(m)).forEach(m => miss.add(MODELS[m].name));
    const em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Tak", VIELLEICHT: "Może", NEIN: "Nie", VORBEI: "Po czasie" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const wd = d ? ["dzisiaj", "jutro"].filter((_, k) => d[k] && d[k].v !== 'VORBEI' && misfit(d[k], p.dirs)) : [], sm = [cur && "teraz wybrane", wd.length && `sprawdź kierunek wiatru ${wd.join(" i ")}`].filter(Boolean).join(', ');
    if (edit) return `<div class="pe"><b>${esc(p.name)}${cur ? "<small>teraz wybrane</small>" : ''}</b>${cur ? '' : `<button data-x="${i}" aria-label="Usuń ${esc(p.name)}">Usuń</button>`}</div>`;
    return `<button data-p="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${sm ? `<small>${sm}</small>` : ''}</b>${em(0)}${em(1)}</button>`; }).join('')
    + (edit ? '' : !ovJob && ps.some(p => !(!fresh && samePlace(p, place)) && !ovDays(p)) ? "<p class=\"s\">Kreska oznacza: teraz brak danych.</p>" : miss.size ? `<p class="s">Nie pobrano: ${esc([...miss].join(', '))}.</p>` : '');
  if (gone) $('#pl').innerHTML += `<div class="pe" role="status"><span>„${esc(gone.p.name)}” usunięto</span><button id="un">Cofnij</button></div>`;
  $('#pl').innerHTML += `<button id="ed">${edit ? "Gotowe" : "Usuń miejsca"}</button>`;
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
      try { const j = JSON.parse(await net(withPlace(all, null, () => modelUrl(m, 2)))), a = Array.isArray(j) ? j : [j]; if (a.length !== todo.length || a.some(x => !x.hourly || !x.hourly.time)) throw Error("brak danych"); a.forEach((x, i) => { got[i].models[m] = { elevation: x.elevation, hourly: x.hourly }; got[i].tz = got[i].tz || x.timezone; }); }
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
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], web: webLink(p.web ?? (known && known.web)) || '', name: (p.name || '').trim().slice(0, 40) || "Mój znacznik" };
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
const webMsg = bad => { $('#wl').textContent = bad ? "To nie jest prawidłowy link. Skopiuj adres stacji z przeglądarki." : "Znasz prywatną stację w pobliżu? Link otworzysz potem w „Zmierzone teraz”."; $('#wl').className = bad ? 't2' : ''; };
$('#wu').oninput = () => webMsg();
let ddirs = []; // Windrichtungen in der Ortsauswahl
function showDirs() { $('#dw').innerHTML = DIRS.map(x => `<button type="button" data-w8="${x}" aria-pressed="${ddirs.includes(x)}">${DIRT[DIRS.indexOf(x)]}</button>`).join(''); $('#dh').textContent = ddirs.length ? "Przy innym wietrze aplikacja cię ostrzeże." : "Nic nie wybrano oznacza: kierunek nie ma znaczenia."; }
$('#dw').onclick = e => { const b = e.target.closest('[data-w8]'); if (!b) return; const x = b.dataset.w8; ddirs = ddirs.includes(x) ? ddirs.filter(y => y !== x) : DIRS.filter(y => y === x || ddirs.includes(y)); showDirs(); $(`[data-w8="${x}"]`).focus({ preventScroll: true }); };
function setDraft(p, name, move) {
  const k = (store.get('places') || []).find(x => samePlace(x, p)), near = draft && Math.hypot(draft.lat - p.lat, (draft.lon - p.lon) * .65) < .02; // Markierung nur zurechtgeschoben: Richtungen behalten
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); $('#wu').value = p.web ?? (k ? k.web || '' : near ? $('#wu').value : ''); webMsg(); showDirs(); $('#pu').textContent = zmode === 's' ? "Ustaw punkt pośredni" : zmode === 'a' ? "Ustaw jako start" : zmode ? "Ustaw cel" : !fresh && samePlace(p, place) ? "Zapisz" : "Wybierz to miejsce";
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').setAttribute('aria-disabled', 'false');
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = "Szukanie nazwy …"; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = "Mój znacznik"; if (!$('#dn').value) $('#dn').value = n; }); }
}
let zmode = false; // Ortsauswahl: false Wetterort, true Ziel, 's' Zwischenziel, 'a' Start der Route
let weg = null; // geplante Strecke in der Ortsauswahl, zur Orientierung
function showWeg(z) {
  if (weg) { weg.remove(); weg = null; } if (!z || fresh || !map) return;
  const P = [place, ...zPts()], A = ziel ? zFull().map(i => [P[i].lat, P[i].lon]) : []; weg = L.layerGroup().addTo(map);
  if (A.length > 1) L.polyline(A, { color: '#0b5a8a', weight: 4, opacity: .7, dashArray: '9 7', interactive: false }).addTo(weg);
  P.forEach((p, i) => { if (!p || (z === 'a' && !i) || (z === true && ziel && i === zZ())) return; // dort sitzt schon die Markierung
    const m = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'zi1', iconSize: [26, 26], html: String(i + 1) }) }).addTo(weg), t = !i ? 'Start' : i === zZ() ? "Cel" : ''; if (t) m.bindTooltip(t, { permanent: true, direction: 'bottom', offset: [0, 10], className: 'zt1' }); });
  if ((z === 's' || z === 'a') && ziel) map.fitBounds(P.map(p => [p.lat, p.lon]), { padding: [44, 44], maxZoom: 13, animate: false });
}
function openPick(msg, z = false) {
  zmode = z; $('#pick').classList.toggle('zi', z); $('#ph').textContent = z === 's' ? "Wybierz punkt pośredni" : z === 'a' ? "Wybierz miejsce startu" : z ? "Wybierz cel" : "Wybierz miejsce"; const leer = z && z !== 'a' && (z === 's' || !ziel), at = z && z !== 'a' && ziel ? ziel : place;
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: "Powiększ", zoomOutTitle: "Pomniejsz" }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© współtwórcy OpenStreetMap" }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: "Znacznik", icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else { map.setView([at.lat, at.lon], leer ? 10 : 12); if (leer) pin.remove(); } showWeg(z); }
  $('#zq').hidden = !z; $('#zq').innerHTML = z ? (store.get('places') || []).map((p, i) => samePlace(p, place) || zPts().some(q => q && samePlace(p, q)) ? '' : `<button class="btn g" data-zp="${i}">${esc(p.name)}</button>`).join('') : '';
  draft = null; ddirs = []; $('#wu').value = ''; webMsg(); showDirs();
  if (fresh || leer) { $('#pu').textContent = z === 's' ? "Ustaw punkt pośredni" : z === 'a' ? "Ustaw jako start" : z ? "Ustaw cel" : "Wybierz to miejsce"; $('#dn').value = ''; $('#dn').placeholder = "Nazwa miejsca"; $('#dc').textContent = "jeszcze brak"; $('#pu').setAttribute('aria-disabled', 'true'); $('#pm').textContent = msg || ''; $('#ps').hidden = false; $('#ps').textContent = z === 's' ? "Wyszukaj punkt pośredni lub dotknij mapy." : z && z !== 'a' ? "Wyszukaj cel lub dotknij mapy." : "Wyszukaj swoje startowisko lub dotknij mapy."; } else { $('#ps').hidden = true; setDraft(at, at.name); }
  edit = false; gone = null; overview(); places(); $('#pick').scrollTop = 0;
}
let seek = null; // laufende Standortsuche: die Markierung zu Beginn
function seeking(on) { $('#lo').disabled = on; $('#lo span').textContent = on ? "Szukanie lokalizacji …" : "Użyj bieżącej lokalizacji"; }
window.onLocate = (lat, lon, acc, err) => {
  const s = seek; seek = null; seeking(false); if (!s || !$('#pick').open || draft !== s.draft) return; // inzwischen anders entschieden
  if (err) { $('#pm').textContent = { nein: "Aplikacja nie ma dostępu do lokalizacji. Możesz zezwolić w ustawieniach telefonu: Aplikacje, Flugwetter, Uprawnienia, Lokalizacja.", aus: "Lokalizacja w telefonie jest wyłączona. Włącz ją i spróbuj ponownie." }[err] || "Nie znaleziono lokalizacji. Spróbuj ponownie na zewnątrz lub dotknij mapy."; return; }
  setDraft({ lat, lon }, '', true); $('#sr').innerHTML = ''; if (acc > 500) $('#pm').textContent = `Znaleziono tylko w przybliżeniu (ok. ${acc < 1000 ? acc + ' m' : de(acc / 1000) + ' km'}). W razie potrzeby przesuń znacznik.`;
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
    const kurz = q.replace(PLATZ, ' ').trim(); if (!a.length && kurz) { a = await om(kurz); if (a.length && kurz !== q) $('#pm').textContent = "Nie znaleziono lotniska. Wybierz miejscowość i przesuń znacznik na swoje miejsce."; }
    if (!a.length && off) throw Error('OpenStreetMap');
    $('#sr').innerHTML = a.map((x, i) => `<button data-s="${i}"><b>${esc(x.name)}</b><small>${esc([x.admin3 || x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('');
    $('#sr').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; const x = a[b.dataset.s]; $('#sr').innerHTML = ''; $('#sq').blur(); setDraft({ lat: x.latitude, lon: x.longitude }, x.name, true); };
    if (!a.length) $('#pm').textContent = "Nie znaleziono miejsca. Dotknij zamiast tego mapy.";
  } catch (e) { $('#pm').textContent = "Wyszukiwanie nie powiodło się (" + e.message + ').'; }
}
async function fromLink(text) { // geteilter Text aus Google Maps
  const url = (/https?:\/\/\S+/.exec(text) || [])[0], first = text.split('\n')[0].replace(/https?:\/\/\S+/, '').trim();
  let c = parseCoords(url || text) || parseCoords(first);
  if (!c && url && native) { const id = ++seq; try { c = parseCoords(await new Promise((a, b) => { pend[id] = [a, b]; native.resolve(id, url); })); } catch { } }
  if (c) { const n = /^(abgelegte|gesetzte|dropped|markierung)/i.test(first) || parseCoords(first) ? '' : first; if ($('#pick').open) { setDraft(c, n, true); return; } usePlace({ ...c, name: n || await nameOf(c) }); return; }
  if (!$('#pick').open) openPick(); $('#pm').textContent = "Udostępniony link nie zawierał współrzędnych. Wyszukaj miejsce powyżej lub dotknij mapy."; if (first) $('#sq').value = first;
}
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; if (t.startsWith('datei:')) { const i = t.indexOf('\n'); render(''); go('f'); rImport(Uint8Array.from(atob(t.slice(i + 1)), c => c.charCodeAt(0)), t.slice(6, i)); return false; } const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
// Nicht mit disabled gesperrt und zusätzlich per touchend: ältere iPhones verschlucken sonst den Klick, etwa wenn gerade die Tastatur zugeht
function take() {
  if (!$('#pick').open) return; if (!draft) { $('#pm').textContent = "Najpierw wyszukaj miejsce lub dotknij mapy."; $('#pick').scrollTop = 0; return; }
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
