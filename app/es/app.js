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
for (const k of ['place', 'places', 'lim', 'va', 'vs', 'ref', 'use', 'open', 'ok', 'note', 'sent', 'lang']) try { const j = localStorage.getItem(k); if (j && safe(k) && !native.kept(k)) native.keep(k, j); } catch { }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const WD = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"], WDL = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const nowL = () => toLocal(window.__now || Date.now());
const r0 = v => v == null ? '–' : Math.round(v), kn = v => Math.round(v / 1.852), DC = LANG === 'en' ? '.' : ',', de = (v, n = 1) => v.toFixed(n).replace('.', DC);
const arrow = d => d == null ? '' : `<svg class="ar" viewBox="0 0 16 16" role="img" aria-label="de ${dirN(d)}" style="transform:rotate(${Math.round(d + 180)}deg)"><path d="M8 1l4 6H9.2v8H6.8V7H4z" fill="currentColor"/></svg>`;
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
  return `<b>No se han podido cargar datos nuevos.</b> ${off ? "Ahora mismo no tienes conexión a Internet." : lim ? "El servicio Open-Meteo no acepta hoy más consultas desde tu conexión, se ha alcanzado el límite diario. Cambia entre wifi y datos móviles o inténtalo mañana." : "El servicio Open-Meteo no está disponible ahora. No tiene que ver con tu lugar. La app sigue intentándolo sola. Si tarda mucho, cambia entre wifi y datos móviles y desactiva un momento la VPN o el bloqueador de anuncios."}<button class="btn" data-r>Reintentar</button><small>Detalles: ${esc(String(m).slice(0, 120))}</small>`;
}
let place = HOME, gen = 0, fresh = false; // fresh: noch kein Ort gewählt
const samePlace = (a, b) => Math.abs(a.lat - b.lat) < 5e-4 && Math.abs(a.lon - b.lon) < 5e-4;
async function load() {
  if (fresh) { if (native && native.done) native.done(false); else if (!$('#pick').open) openPick(); return; }
  if (busy) return; busy = true; $('#rl').classList.add('busy');
  const t0 = window.__now || Date.now(), g = ++gen, loc = place, ids = Object.keys(MODELS), models = {}, failed = []; let tz = null;
  let mos = null, mosErr = false;
  const jobs = ids.map(async m => {
    try { const j = JSON.parse(await pull(modelUrl(m))); if (!j.hourly || !j.hourly.time) throw Error(j.reason || "sin datos"); models[m] = { elevation: j.elevation, hourly: j.hourly }; tz = tz || j.timezone; }
    catch (e) { failed.push([m, e.message]); }
  });
  const point = (async () => { // MOSMIX ist Zugabe: höchstens 20 s darauf warten
    const j = JSON.parse(await net(mosSources())); await jobs[ids.indexOf('icon_seamless')]; if (!models.icon_seamless) return;
    const s = mosPick(j.sources, models.icon_seamless.elevation ?? 140, t0); if (s) mos = { ...s, list: JSON.parse(await net(mosUrl(s.src, t0))).weather };
  })().catch(e => { mosErr = !/404/.test(e.message); }); // 404: keine Station in der Nähe
  // Messung und Warnungen nur bei offener App; undefined: nicht abgefragt
  let cur, curErr = false, warn, warnErr = false; const wait = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(Error("demasiado lento")), ms))]), none = e => /404/.test(e.message);
  const extra = native && native.done ? [] : [
    wait(net(curUrl()), 12e3).then(async t => { await jobs[ids.indexOf('icon_seamless')]; if (models.icon_seamless) cur = nowPick(JSON.parse(t), models.icon_seamless.elevation ?? 140); }).catch(e => { if (none(e)) cur = null; else curErr = true; }),
    wait(net(alertUrl()), 12e3).then(t => { warn = alertPick(JSON.parse(t)); }).catch(e => { if (none(e)) warn = null; else warnErr = true; })];
  await Promise.all([...jobs, ...extra, Promise.race([point, new Promise(r => setTimeout(() => { if (!mos) mosErr = true; r(); }, 20e3))])]);
  if (g !== gen) return; // inzwischen wurde ein anderer Ort gewählt
  busy = false; $('#rl').classList.remove('busy');
  if (models.icon_seamless) {
    again = 0; clearTimeout(timer);
    setPlace(loc.lat, loc.lon, tz);
    if (mos) try { mos = { id: mos.id, name: mos.name, km: mos.km, rows: mosRows(mos.list, mos.src) }; } catch { mos = null; mosErr = true; }
    raw = { at: window.__now || Date.now(), mos, mosErr: mosErr && !mos, cur, curErr, warn, warnErr, loc, tz, models, failed: failed.map(f => f[0]) }; store.set('raw', raw); render('');
    if (native && native.done) native.done(report());
  } else if (native && native.done) native.done(false); else render(trouble((failed.find(f => f[0] === 'icon_seamless') || [])[1] || "Error"));
}

const NAMES = { alt: "Viento altura", gust: "Rachas", spread: "Diferencia de rachas (rachas menos viento)", ground: "Viento en el suelo", rain: "Lluvia", storm: "Tormentas/térmica fuerte", therm: "Térmica fuerte", vis: "Niebla/mala visibilidad", cloud: "Nubes quizá muy bajas" };
function reasons(d) {
  const out = [];
  for (const k in NAMES) {
    const hit = d.rows.filter(r => r.probs[k]); if (!hit.length) continue;
    const L = Math.max(...hit.map(r => r.probs[k][0])), vs = hit.map(r => r.probs[k][1]).filter(v => v != null), mx = Math.max(...vs), mn = Math.min(...vs);
    const val = k === 'storm' ? '' : k === 'therm' ? ` hasta ${de(mx)} m/s` : k === 'rain' ? ` hasta ${r0(mx)} %` : k === 'vis' ? (vs.length ? ` desde ${de(mn / 1000)} km` : '') : k === 'cloud' ? ` (base aprox. ${Math.round(mn / 50) * 50} m)` : ` hasta ${r0(mx)} km/h${k === 'alt' ? ` (${kn(mx)}&nbsp;kn)` : ''}`;
    out.push({ L, k, t: NAMES[k] + val, h: spans(hit.map(r => r.T)) });
  }
  return out.sort((a, b) => b.L - a.L);
}
const when = d => d.wins.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(" y ") + " h";
const dname = d => d.k === 0 ? "hoy" : d.k === 1 ? "mañana" : "el " + WDL[new Date(d.day).getUTCDay()];
const dark = d => d.sset - d.rise < 5.2 * H; // hoher Norden im Winter
const VT = { JA: "Sí", VIELLEICHT: "Quizá", NEIN: "No", VORBEI: "Acabado", '?': "Sin datos" };

const LAND = '<svg class="land" viewBox="0 0 400 78" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40C60 14 110 20 170 38S300 52 400 16V78H0z" fill="var(--l1)"/><path d="M0 62C80 40 150 46 220 60S340 70 400 50V78H0z" fill="var(--l2)"/></svg>';
const WING = '<svg class="wing" viewBox="0 0 104 84" aria-hidden="true" fill="none" stroke="currentColor"><path d="M4 30C14 2 90 2 100 30 84 19 20 19 4 30z" fill="currentColor" stroke="none"/><path d="M6 29l44 34M27 21l24 42M77 21L53 63M98 29L54 63" stroke-width="1.3"/><circle cx="52" cy="61" r="4" fill="currentColor" stroke="none"/><path d="M52 65v8l7 6" stroke-width="4" stroke-linecap="round"/><circle cx="43" cy="69" r="8" stroke-width="2"/></svg>';
function timeline(d) {
  return d.rows.length && d.v !== 'VORBEI' ? `<div class="tc"><span>${d.k === 0 ? "Horas restantes" : "Evolución del día"}${d.rows.length > 4 ? " (hora local)" : ''}</span>${ib('tl', "Evolución del día")}</div><div class="tl">${d.rows.map(r => `<div><i class="${r.tier}" role="img" aria-label="${TL[r.tier]}"></i>${hr(r.T)}${d.rows.length > 4 ? '' : `–${hr(r.T) + 1} h`}</div>`).join('')}</div>` : '';
}
document.addEventListener('change', e => { // Modelle wählen
  const m = e.target.dataset.u; if (!m) return;
  const n = e.target.checked ? [...USE, m] : USE.filter(x => x !== m);
  if (!n.some(x => MODELS[x])) { e.target.checked = true; $('#um').textContent = "Al menos un modelo debe quedar activado."; return; }
  setUse(n); store.set('use', USE); const y = scrollY; render(''); scrollTo(0, y); const b = $(`[data-u="${m}"]`); if (b) b.focus({ preventScroll: true });
});
const refT = () => `${REF === REF0 ? 470 : REF} m`;
const feet = m => (Math.round(m * 3.28084 / 50) * 50).toLocaleString(LANG);
function heights() { // Platz und Flughöhe über dem Meer (MSL) und über Grund (AGL)
  const e = raw.models.icon_seamless.elevation; if (e == null) return '';
  const up = REF === REF0 ? 470 : REF, top = Math.round(e) + up, c = (n, v, u, s) => `<div><span>${n}</span><b>${v} m</b><small>${u}</small><small>${s}</small></div>`;
  return `<div class="hh">${c("Tu campo", r0(e), "MSL, sobre el mar", `${feet(e)} ft`)}${c("Altura de vuelo", up, "AGL, sobre el suelo", `${feet(up)} ft`)}${c("Altura de vuelo", top, "MSL, sobre el mar", `${feet(top)} ft`)}</div><div class="hi"><span>Alturas en el lugar elegido</span>${ib('hoehe', "MSL y AGL")}</div>`;
}
const refSel = () => `<div class="fhc"><label class="fh"><span><b>Mi altura de vuelo</b><small>El viento en altura cuenta hasta aquí, sobre el suelo</small></span><select id="fh">${REFS.map(v => `<option value="${v}"${v === REF ? ' selected' : ''}>${v === REF0 ? 470 : v} m</option>`).join('')}</select></label>${heights()}</div>`;
document.addEventListener('change', e => { if (e.target.id !== 'fh') return; setRef(+e.target.value); store.set('ref', REF); render(''); $('#fh').focus({ preventScroll: true }); });
const shown = d => d.wins.length ? inWin(d) : d.rows;
function kpis(d) { // Höchstwerte im Flugfenster, sonst der angezeigten Stunden
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, W = shown(d);
  return `<div class="kpi">${[['g', "Suelo", 'ground'], ['gu', "Rachas", 'gust'], ['alt', "Viento altura", 'alt']].map(([f, n, k]) => { const v = Math.max(...W.map(r => r[f])), l = lv(v, k); return `<div><span>${n}</span><b>${r0(v)}</b><em class="t${l}">${["Bien", "Límite", "Excesivo"][l]}</em></div>`; }).join('')}</div><p class="s">Valores máximos en km/h ${d.wins.length ? "en la ventana de vuelo" : "en las horas mostradas"}${ib('kpi', "Suelo, rachas, viento en altura")}</p>${refSel()}`;
}
const votes = d => { const a = d.models.filter(m => m.v !== '?' && USE.includes(m.m)); return ['JA', 'VIELLEICHT', 'NEIN'].map(v => [a.filter(m => m.v === v).length, VT[v]]).filter(x => x[0]).map(x => `${x[0]}× ${x[1]}`).join(', '); };
function hero(d, days, old) {
  const best = d.rows.filter(r => r.tier === 'best'), re = reasons(d); let w = '', p = [];
  if (d.wins.length) {
    w = when(d);
    p.push(best.length ? `<b>Mejor ${spans(best.map(r => r.T))}</b>` : "Solo horas al límite");
    const b = best[0] || d.rows.find(r => r.tier === 'mid' || r.tier === 'marg');
    if (b && b.dir != null) p.push(b.g < 4 ? `Dirección de despegue: casi sin viento (${r0(b.g)} km/h de ${dirN(b.dir)})` : `Despegue hacia ${dirN(b.dir)} (${r0(b.dir)}°), suelo ${r0(b.g)} km/h`);
    const x = misfit(d, place.dirs); if (x) p.push(`<b>Atención: el viento de ${x.from} no encaja con tu campo${x.when && `, ${x.when}`}</b>`);
    if (calm(d)) p.push(calm(d));
    const M = d.rows.filter(r => r.mos && ['best', 'mid', 'marg'].includes(r.tier)), mx = k => Math.max(...M.map(r => r.mos[k] ?? 0));
    if (!USE.includes('mos') && M.length && (mx('g') > LIM.ground[1] || mx('gu') > LIM.gust[1])) p.push(`<b>Atención: MOSMIX espera más viento, suelo hasta ${r0(mx('g'))}${mx('gu') ? `, rachas hasta ${r0(mx('gu'))}` : ''} km/h</b>`);
    const J = inWin(d).filter(r => r.sh), top = J.slice().sort((a, b) => (b.sh.v - b.gi) - (a.sh.v - a.gi))[0]; if (top) p.push(`<b>Atención, cizalladura ${spans(J.map(r => r.T))}: en el suelo ${r0(top.gi)} km/h, ${shearT(top.sh)}</b>`);
    if (d.unsure) p.push("Los modelos no coinciden en el viento en altura, vuelve a mirar poco antes");
  } else if (d.v === 'NEIN') w = re.length && re[0].L === 2 ? re[0].t : "Ninguna ventana tranquila de 2 horas o más";
  else if (d.v === 'VORBEI') w = "Por hoy es demasiado tarde";
  else if (d.v === '?' && dark(d)) w = "Poca luz del día para una ventana de vuelo";
  const core = d.models.filter(m => m.v !== '?' && USE.includes(m.m)), yes = core.filter(m => m.v === 'JA').length, no = core.filter(m => m.v === 'NEIN').length;
  if (d.v === 'JA' && no >= core.length / 2) p.push(`<b>Atención: ${no} de ${core.length} modelos dicen No por el viento</b>`);
  else if (d.v !== 'VORBEI' && core.length) { p.push("Modelos de viento: " + votes(d)); };
  if (d.sure) p.push(`Aún faltan ${d.k} días, solo ${d.sure}`);
  const nx = days.find(x => x.k > d.k && x.v === 'JA') || days.find(x => x.k > d.k && x.v === 'VIELLEICHT');
  if (!d.wins.length) p.push(nx ? `Próxima ventana: <b>${dname(nx)}, ${when(nx)}</b>${nx.v === 'VIELLEICHT' ? " (quizá)" : ''}` : "Ninguna ventana a la vista en los próximos días");
  return `<div id="hero" class="${old || d.v === '?' ? 'x' : d.v}">${LAND}${WING}<div class="q">¿Se vuela ${dname(d)}, ${new Date(d.day).getUTCDate()}/${new Date(d.day).getUTCMonth() + 1}?</div><div class="v${VT[d.v].length > 6 ? ' l' : ''}">${VT[d.v]}</div><div class="w">${w}</div>${p.map(x => `<p>${x}</p>`).join('')}${timeline(d)}</div>`;
}
const dt = ms => { const t = toLocal(ms), k = Math.round((dayStart(t) - dayStart(nowL())) / 864e5); return `${k === 0 ? "hoy" : k === 1 ? "mañana" : k === -1 ? "ayer" : WD[new Date(t).getUTCDay()]} ${hm(t)}`; };
const cap = s => s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
function alerts() { // Amtliche Warnungen, abgelaufene fallen weg
  const n = window.__now || Date.now(), W = (raw.warn || []).filter(a => !a.b || a.b > n);
  if (raw.warnErr) return `<div class="warn">No se han podido comprobar los avisos oficiales. Consulta ${ext('https://www.dwd.de/warnungen', 'dwd.de/warnungen')} antes de despegar.</div>`;
  if (!W.length) return '';
  return `<section class="dw s${W[0].s}"><div class="dh">${ico('note')}<b>${W.length > 1 ? "Avisos oficiales" : "Aviso oficial"} (DWD)</b>${ib('dwd', "Avisos oficiales")}</div>${W.slice(0, 5).map(a => `<div><b>${esc(cap(a.e))}</b><span>${a.a > n ? "desde " + dt(a.a) : "en vigor ahora"}${a.b ? `, hasta ${dt(a.b)}` : a.a > n ? " h" : ''}</span><p>${esc(a.t)}</p></div>`).join('')}${W.length > 5 ? `<p>y ${W.length - 5} más</p>` : ''}</section>`;
}
function measured(d) { // Gemessener Wind, nur beim heutigen Tag
  if (d.k !== 0) return '';
  const n = window.__now || Date.now(), m = raw.cur, box = (t, x = '') => `<section class="ms">${head('gauge', "Medido ahora", t, 'jetzt')}${x}</section>`;
  if (raw.curErr) return box("No se han podido cargar las mediciones");
  if (m === undefined) return '';
  if (!m) return box("Ninguna estación adecuada con viento a menos de 30 km");
  if (n - m.at > 75 * MIN) return box("Sin medición actual, recarga");
  const lv = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2, c = nowCheck(m, raw, n), far = Math.abs(m.dz) > 150;
  const txt = far ? `La estación está ${Math.abs(m.dz)} m ${m.dz > 0 ? "más alta" : "más baja"} que tu campo, allí el viento puede ser muy distinto.` : !c ? '' : `${c.c > 0 ? "<b class=\"t2\">Más fuerte de lo previsto</b>" : c.c < 0 ? "Más flojo de lo previsto" : "Coincide con el pronóstico"} (${r0(c.g)}, rachas ${r0(c.gu)} km/h)`;
  return box(`${esc(m.name)}, a ${r0(m.km)} km, ${hm(toLocal(m.at))} h`, `<div class="mw"><div><span>Viento</span><b>${r0(m.g)}</b><em class="t${far ? 'n' : lv(m.g, 'ground')}">km/h</em></div><div><span>Rachas</span><b>${r0(m.gu)}</b>${m.gu == null ? "<em class=\"tn\">falta</em>" : `<em class="t${far ? 'n' : lv(m.gu, 'gust')}">km/h</em>`}</div><div><span>Dirección</span><b>${dirN(m.d) || '–'}</b>${arrow(m.d)}</div></div>${txt ? `<p class="s">${txt}</p>` : ''}`);
}
const shearT = s => s.from != null ? `el viento gira de ${dirN(s.from)} a ${dirN(s.to)} hasta ${s.z} m` : `a ${s.z} m ya ${r0(s.v)} km/h`;
const TL = { best: "Mejor", mid: "Bien", marg: "Al límite", no: "No volable", short: "Ventana demasiado corta" };
function hours(d) {
  if (!d.rows.length) return '';
  const lv = (v, k) => v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2', R = d.rows;
  const line = (n, f) => `<tr><th scope="row">${n}</th>${R.map(f).join('')}</tr>`;
  return `<section>${head('gauge', "Hora a hora", "km/h. Viento en altura: el más fuerte hasta " + refT() + " sobre el suelo. Hora local", 'hours')}<div class="sc"><table class="m">
<tr><th>Hora</th>${R.map(r => `<td class="${r.tier}" title="${TL[r.tier]}"><b>${hr(r.T)}</b></td>`).join('')}</tr>
${line("Dirección", r => `<td class="${wrongDir(r, place.dirs) ? 't2' : 'tn'}">${arrow(r.dir)}${dirN(r.dir)}</td>`)}
${line("Suelo", r => `<td class="${lv(r.g, 'ground')}">${r0(r.g)}</td>`)}${line("Rachas", r => `<td class="${r.probs.spread && r.probs.spread[0] > (r.probs.gust || [0])[0] ? 't' + r.probs.spread[0] : lv(r.gu, 'gust')}">${r0(r.gu)}</td>`)}
${line("Viento altura", r => `<td class="${lv(r.alt, 'alt')}">${r0(r.alt)}</td>`)}${line("Lluvia %", r => `<td class="t${(r.probs.rain || [0])[0]}">${r0(r.pp)}</td>`)}
${line("Visib. km", r => `<td class="${r.vis == null && !r.probs.vis ? 'tn' : 't' + (r.probs.vis || [0])[0]}">${r.vis == null ? '–' : r.vis >= 10000 ? '>10' : de(r.vis / 1000)}</td>`)}${line('Temp °C', r => `<td class="tn">${r0(r.t2)}</td>`)}
</table></div><div class="lg">${Object.keys(TL).filter(k => R.some(r => r.tier === k)).map(k => `<span><i class="${k}"></i>${TL[k]}</span>`).join('')}</div></section>`;
}
const IC = { // Strichsymbole 24x24
  wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', gust: 'M3 8h9a3 3 0 1 0-3-3M3 13h17M3 18h8a2.5 2.5 0 1 1-2 4', flag: 'M6 21V4M6 5h12l-3 4 3 4H6', rain: 'M7 14a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 17 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3', storm: 'M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5A3.3 3.3 0 0 1 18 13M13 11l-3 5h4l-3 5',
  eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', cloud: 'M7 18a4.5 4.5 0 0 1 .5-9 5.5 5.5 0 0 1 10.5 1.5A3.8 3.8 0 0 1 18 18z', check: 'M5 12.5l5 5L19 7', temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0zM12 9v8', drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z', gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  snow: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9', base: 'M7 12a3.5 3.5 0 0 1 .5-7 5 5 0 0 1 9 1.5A2.8 2.8 0 0 1 17 12zM12 15v6M9.5 18.5L12 21l2.5-2.5', layers: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5', speed: 'M4 12h14M12 5l7 7-7 7', therm: 'M6 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M12 20c-2.5-3 2.5-5 0-8s2.5-5 0-8M18 20c-2.5-3 2.5-5 0-8s2.5-5 0-8', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14', radar: 'M12 12l6-6M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5', note: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7' };
const ico = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const ib = (k, t) => `<button class="q-i" data-i="${k}" aria-label="Explicación: ${t}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.1"/></svg></button>`;
let OPEN = store.get('open') || []; // aufgeklappte Karten, bleibt gespeichert
const fold = (f, k, t, sub, info, body, cls = '') => `<section class="fo ${cls}"><details data-f="${f}"${OPEN.includes(f) ? ' open' : ''}><summary class="hd">${ico(k)}<div><h2>${t}</h2><p>${sub}</p></div><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>${body}</details>${ib(info, t)}</section>`;
document.addEventListener('toggle', e => { const f = e.target.dataset && e.target.dataset.f; if (!f || e.target.open === OPEN.includes(f)) return; OPEN = e.target.open ? [...OPEN, f] : OPEN.filter(x => x !== f); store.set('open', OPEN); allBtn(); }, true);
const FOLDS = ['mos', 'therm', 'wolken', 'air', 'tempo', 'cmp', 'sun', 'luft'], allT = () => OPEN.length ? "Cerrar todas las tarjetas" : "Abrir todas las tarjetas";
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
$('#ds').onclick = () => info('ds'); $('#lz').onclick = () => info('lz');
const ext = (u, t) => `<a data-u8 href="${u}">${t}</a>`;
const INFO = { // Texte hinter den Info-Knöpfen
  ds: () => ["Privacidad", `<p>La app no tiene cuenta, ni publicidad, ni análisis de tu comportamiento. El desarrollador no recibe datos tuyos, salvo que le escribas tú un correo con comentarios.</p>${li(["<b>En el móvil</b> se quedan tus lugares, los ajustes y los últimos datos meteorológicos." + (native ? " Se borran al desinstalar la app." : " Si borras la app de la pantalla de inicio o los datos del sitio en Safari, se pierden."), "<b>Ubicación:</b> solo cuando tocas «Usar ubicación actual», nunca en segundo plano. También puedes elegir el lugar a mano.", "Las <b>coordenadas</b> de tus lugares guardados se envían cifradas a Open-Meteo y Bright Sky para obtener el tiempo." + (native ? " Con widget o avisos ocurre también en segundo plano." : ''), "<b>El mapa y los nombres de lugares</b> vienen de OpenStreetMap, la búsqueda de lugares de Open-Meteo.", "Los <b>botones a otras páginas</b> (Windy, mosmix.de, Google Maps) se abren fuera de la app." + (native ? " Si compartes un enlace corto de Google Maps, la app lo consulta en Google." : ''), ...(native ? ["<b>Nuevas versiones:</b> al abrirse, la app pregunta a GitHub si hay una actualización. No se transmite ningún lugar."] : []), native ? "Por motivos técnicos, todos estos servicios ven tu <b>dirección IP</b>." : "Por motivos técnicos, todos estos servicios y el proveedor que aloja esta página ven tu <b>dirección IP</b>."])}<!--ANBIETER-->`],
  lz: () => ["Fuentes y licencias", `${li([`<b>Tiempo:</b> ${ext('https://open-meteo.com/', 'Open-Meteo.com')}, ${ext(BY, 'CC BY 4.0')}, con datos de DWD, ECMWF, Météo-France, NOAA y UK Met Office`, `<b>MOSMIX, mediciones y avisos oficiales:</b> ${ext('https://www.dwd.de/', "Servicio meteorológico alemán (DWD)")}, ${ext(BY, 'CC BY 4.0')}, a través de ${ext('https://brightsky.dev/', 'Bright Sky')}. Los valores están convertidos y redondeados para la app.`, `<b>Mapa y nombres de lugares:</b> ${ext('https://www.openstreetmap.org/copyright', "© colaboradores de OpenStreetMap")}, ODbL`, `<b>Visualización del mapa:</b> ${ext('https://leafletjs.com/', 'Leaflet')}, licencia BSD-2, © Volodymyr Agafonkin, CloudMade`])}<p>La valoración (Sí, Quizá, No) la calcula la propia app. No viene de los servicios meteorológicos.</p>`],
  lang: () => ["Idioma", `<div class="lgs">${Object.keys(LANGS).map(l => `<button class="btn${l === LANG ? '' : ' g'}" lang="${l}" data-lang="${l}" aria-pressed="${l === LANG}">${LANGS[l]}</button>`).join('')}</div>`],
  hoehe: () => ["MSL y AGL", `${li(["<b>MSL:</b> altitud sobre el nivel medio del mar. Así figuran las altitudes en las cartas aeronáuticas.", "<b>AGL:</b> altura sobre el suelo, aquí siempre desde tu campo. El propio campo está, por tanto, a 0 m AGL."])}<p>El cálculo: altitud del campo más altura de vuelo sobre el suelo da la altitud de vuelo sobre el mar.</p><p>La altitud del campo viene de un modelo del terreno con malla de unos 90 m. En terreno escarpado puede desviarse bastante. Si vuelas sobre terreno más bajo o más alto, cambia tu distancia al suelo.</p><p>Los valores están redondeados y no sirven para límites de espacio aéreo. Para eso cuentan el altímetro y una carta actual.</p>`],
  app: () => ["Cómo leer la app", `<p><b>Comprueba siempre el tiempo por ti mismo.</b> La app es solo una ayuda, toda la información es sin garantía.</p><p>Arriba ves si puedes volar el día elegido:</p>${li(["<b>Sí:</b> todo está en verde al menos 2 horas seguidas (al final del día basta 1 hora).", "<b>Quizá:</b> hay una ventana, pero algunos valores están al límite.", "<b>No:</b> ninguna ventana suficiente.", "<b>Acabado:</b> por hoy es demasiado tarde."])}<p>Las tarjetas de más abajo muestran lo esencial en una línea. Tócalas para abrirlas; quedan abiertas hasta que las cierres.</p><p>En <b>Cambiar lugar</b> ves todos tus campos con hoy y mañana. Toca para cambiar de campo, con <b>Borrar lugares</b> pones orden. Ahí indicas también con qué <b>direcciones de viento</b> puedes despegar. Si el viento no encaja, la app avisa. Eso no cambia Sí, Quizá o No.</p><p>Arriba eliges el día. A partir de 3 días es solo una tendencia.</p><p><b>Modelos de viento</b> cuenta cuántos modelos por sí solos dicen Sí, Quizá o No. Cuanto más coinciden, más fiable.</p><p><b>Despegue hacia SO</b> significa: el viento viene del suroeste y despegas en esa dirección.</p><p>Todas las <b>horas</b> son hora local del lugar elegido, no UTC. Los NOTAM y la meteorología aeronáutica oficial usan UTC: en la España peninsular suma 1 hora en invierno y 2 en verano.</p><p>Cambias el <b>lugar</b> con el botón justo debajo del título.</p><p>Con la flecha de arriba a la derecha cargas datos nuevos. «Datos» muestra de cuándo son.</p>`],
  jetzt: () => ["Medido ahora", `<p>Medición real de la estación más cercana del servicio meteorológico alemán que mide viento. No es un pronóstico.</p>${li(["<b>Viento:</b> media de los últimos 10 minutos a 10 m de altura.", "<b>Rachas:</b> la racha más fuerte de la última hora.", "<b>Comparación:</b> entre paréntesis está lo que ICON pronostica para ahora. Si la medición difiere claramente, el pronóstico no está acertando."])}<p>La estación no está en tu campo. Cuanto más lejos y más montañoso, menos vale el dato. En el campo mira siempre la manga de viento.</p><p>Casi solo hay estaciones en Alemania y cerca de la frontera. Los valores suelen tener de 15 a 45 minutos.</p>`],
  dwd: () => ["Avisos oficiales", `<p>Estos avisos los emite el servicio meteorológico alemán para tu municipio; la app muestra el texto en inglés, sin cambios.</p>${li([col('f1', "Amarillo:") + " aviso meteorológico", col('fo2', "Naranja:") + " tiempo significativo", col('f2', "Rojo:") + " tiempo severo"])}<p>No cambian el Sí o No, porque a menudo valen solo para partes del municipio o mayores alturas. Por eso lee el texto. Solo hay avisos para Alemania. No aparecen en el widget ni en las notificaciones.</p>`],
  tl: () => ["Evolución del día", `<p>Cada campo es una hora. El número es la hora a la que empieza: <b>15</b> significa de 15 a 16 h.</p>${li([col('best', "Mejor:") + " las horas más tranquilas", col('mid', "Bien:") + " todo verde, pero más cerca de tus límites", col('marg', "Al límite:") + " al menos un valor está en amarillo", col('no', "No volable:") + " al menos un valor está en rojo", col('short', "Ventana demasiado corta:") + " la hora vale, pero son muy pocas seguidas"])}<p>Para hoy solo ves las horas que quedan. Se muestra desde unos 30 minutos antes de la salida del sol hasta 30 minutos después de la puesta.</p>`],
  kpi: () => ["Suelo, rachas, viento en altura", `<p>Los valores más altos en la ventana de vuelo. Si no hay ninguna, cuentan todas las horas mostradas.</p>${li([`<b>Suelo:</b> viento medio a 10 m de altura. Bien hasta ${LIM.ground[0]}, límite hasta ${LIM.ground[1]} km/h.`, `<b>Rachas:</b> picos breves de viento en el suelo. Bien hasta ${LIM.gust[0]}, límite hasta ${LIM.gust[1]} km/h.`, `<b>Viento en altura:</b> viento más fuerte hasta tu altura de vuelo, ahora ${refT()} sobre el suelo. Bien hasta ${LIM.alt[0]}, límite hasta ${LIM.alt[1]} km/h.`])}<p>La <b>altura de vuelo</b> se ajusta justo debajo. Cuenta sobre el suelo, desde tu despegue. Elige la máxima a la que quieras subir: arriba suele haber más viento y el resultado es más estricto. También vale para el widget y los avisos.</p><p>Puedes cambiar los límites al final de la página.</p>`],
  hours: () => ["Hora a hora", `<p>Cada columna es una hora. Desliza a la izquierda para ver más horas.</p>${li(["<b>Dirección:</b> las letras dicen de dónde viene el viento. La flecha muestra hacia dónde sopla. Rojo significa: no encaja con las direcciones que indicaste para el campo.", `<b>Rachas:</b> el color también tiene en cuenta la diferencia entre rachas y viento. Bien hasta ${LIM.spread[0]}, límite hasta ${LIM.spread[1]} km/h.`, "<b>Viento en altura:</b> valor medio de los modelos elegidos a tu altura de vuelo. Si por debajo es más fuerte, cuenta el valor más alto.", "<b>Lluvia:</b> probabilidad. Amarillo desde 30 %, rojo desde 60 % o si se prevé lluvia.", "<b>Visibilidad:</b> menos de 3 km amarillo, menos de 1,5 km o con niebla rojo. Un guion significa: sin datos."])}`],
  why: () => ["¿Por qué?", `<p>Aquí ves qué valores complican el día y a qué horas.</p>${li([col('f2', "Excesivo:") + " no se puede volar en esas horas", col('f1', "Límite:") + " posible, pero con precaución"])}<p>La <b>diferencia de rachas</b> es la distancia entre las rachas y el viento medio. Si es grande, el aire está movido.</p>`],
  air: () => ["Vientos en altura", `<p>Toca una hora arriba. Cada barra muestra el viento a esa altura sobre el suelo: cuanto más larga, más fuerte.</p>${li([`Las líneas discontinuas son tus límites: ${LIM.alt[0]} y ${LIM.alt[1]} km/h.`, `A 10 m valen tus límites de viento en el suelo: ${LIM.ground[0]} y ${LIM.ground[1]} km/h.`, "La flecha muestra hacia dónde sopla el viento. Las letras dicen de dónde viene."])}<p><b>Cizalladura:</b> si el viento aumenta al menos 15 km/h hasta 150 m, 20 km/h hasta 300 m, o gira mucho, la app avisa. En medio puede haber turbulencia y arriba avanzas peor contra el viento. Es típico por la mañana y al atardecer. El aviso en sí no influye en Sí o No.</p><p>Para Sí o No cuenta el viento hasta tu altura de vuelo, ahora ${refT()} sobre el suelo. Las alturas superiores son solo informativas.</p>`],
  tempo: () => ["Tu velocidad", `<p>Esta es tu velocidad sobre el suelo volando justo contra el viento o a favor. La hora se elige en los vientos en altura.</p>${li([col('f0', "desde 20 km/h:") + " vuelves bien", col('f1', "de 10 a 20 km/h:") + " la vuelta es larga, calcula el combustible", col('f2', "menos de 10 km/h:") + " avanzas poco o nada"])}<p>Con un número negativo irías hacia atrás.</p><p>${VS ? `<b>Trims cerrados</b> es tu velocidad lenta (${r0(VA)} km/h), <b>abiertos</b> la rápida con trims abiertos o acelerador (${r0(VS)} km/h).` : `Calculado con ${r0(VA)} km/h de velocidad propia.`} ${VA === 38 || VS === vsOf(null) ? "Los valores iniciales son solo estimaciones, cada vela es distinta." : ''} Para cada posición de los trims mide con GPS una vez contra el viento y otra a favor: la media es tu valor. Puedes introducirlo al final de la página.</p><p>Planifica la vuelta con la velocidad lenta, así te queda reserva con los trims abiertos. Cómo usar trims y acelerador con turbulencia está en el manual de tu vela.</p>`],
  cmp: () => ["Comparación de modelos", `<p>Cada modelo calcula de forma distinta. Si las barras están cerca, el pronóstico es más seguro.</p>${li(["<b>ICON (D2/EU):</b> servicio meteorológico alemán, muy detallado los primeros 2 días en Alemania y alrededores", "<b>AROME/ARPEGE:</b> Francia, también detallado en Francia y alrededores", "<b>ECMWF:</b> modelo europeo, bueno para varios días", "<b>GFS:</b> EE. UU., más bien poco detallado", "<b>UKMO:</b> Reino Unido, desactivado al principio", "<b>MOSMIX:</b> pronóstico puntual del DWD para la estación más cercana, desactivado al principio"])}<p>Con los <b>interruptores</b> decides qué modelos cuentan para Sí, Quizá o No:</p>${li(["Para el viento en altura vale el valor medio de todos los modelos activos. Con varios vas más seguro, porque un valor extremo influye menos.", "El viento en el suelo y las rachas vienen de ICON. Si lo desactivas, vale el valor medio de los demás.", "MOSMIX solo cuenta para suelo y rachas, y solo si espera más viento. Suele ser más estricto.", "Lluvia, nubes y temperatura vienen siempre de ICON, la térmica de GFS."])}<p>La barra va del viento en altura más débil al más fuerte del día. Aquí Sí, Quizá y No valoran solo el viento, no la lluvia ni la niebla.</p>`],
  sun: () => ["Sol", li(["<b>Salida y puesta de sol</b> en tu lugar. El punto naranja muestra dónde está el sol ahora.", "<b>+30 min:</b> 30 minutos después de la puesta de sol. Las ventanas de vuelo de la app no van más allá.", "<b>Crepúsculo:</b> fin del crepúsculo civil, después oscurece de verdad."])],
  wolken: () => ["Nubosidad", `<p>La tarjeta muestra el cielo en corte: arriba las nubes altas, abajo las bajas. El número dice qué porcentaje del cielo está cubierto.</p>${li(["Las <b>nubes bajas</b> son las más importantes para ti. Limitan la altura a la que puedes volar.", "Las <b>nubes medias y altas</b> apenas molestan, pero frenan la térmica.", "<b>Total</b> no es la suma, porque las capas se solapan.", "<b>Base:</b> estimación aproximada sobre el suelo a partir de temperatura y punto de rocío. Aparece desde 20 % de nubes bajas y con niebla alta suele fallar. Amarillo significa: quizá muy baja."])}<p>Antes de despegar mira siempre tú mismo hacia arriba.</p>`],
  mos: () => ["MOSMIX en el lugar", `<p>MOSMIX es el pronóstico puntual del servicio meteorológico alemán. Toma los modelos ICON y ECMWF y los corrige con la experiencia de mediciones reales, para una estación cercana.</p>${li(["La fila de color es MOSMIX, debajo está ICON en gris para comparar.", "Si ambos dicen lo mismo, puedes fiarte más del pronóstico.", "Si MOSMIX espera en la ventana de vuelo más viento del que permiten tus límites, arriba aparece un aviso.", "La estación puede estar más expuesta o más protegida que tu despegue."])}<p>MOSMIX solo influye en Sí, Quizá o No si lo activas en la comparación de modelos. No da viento en altura. Para cada lugar la app busca la estación más cercana hasta 30 km. Si no hay, esta tarjeta no aparece.</p>`],
  therm: () => ["Térmica", `<p>El sol calienta el suelo y el aire caliente sube en burbujas. En paramotor lo notas como sacudidas, ascensos y descensos.</p>${li([`${col('h0', "Tranquilo:")} apenas se nota, agradable para volar con motor.`, `${col('h1', "Suave:")} desde ${de(TH[0])} m/s, se mueve un poco.`, `${col('h2', "Moderada:")} desde ${de(TH[1])} m/s, claramente movido, menos divertido.`, `${col('h3', "Fuerte:")} desde ${de(TH[2])} m/s, posible turbulencia fuerte, mejor esperar horas más tranquilas.`])}<p>El número es una media. Algunas ascendencias pueden ser el doble de fuertes. Calculado con el calentamiento del suelo y el espesor del aire mezclado en el modelo GFS; los niveles son orientativos.</p><p>La térmica fuerte se considera al límite: el resultado es como mucho «Quizá». «Mejor» prefiere siempre las horas tranquilas. Suele estar tranquilo a primera hora y al atardecer.</p><p>El viento sobre árboles y colinas también mueve el aire. Eso aparece en «Rachas», no aquí.</p>`],
  luft: () => ["Aire y nubes", li([`<b>Sensación en vuelo:</b> la hora más fría con el viento de la marcha, aparece hasta 10 °C.`, "<b>Diferencia con el punto de rocío:</b> temperatura menos punto de rocío. Cuanto menor, más húmedo el aire. Por debajo de 2 °C puede formarse niebla.", "<b>Base de nubes:</b> calculada aproximadamente con el punto de rocío. Con niebla alta suele fallar, así que mira hacia arriba.", "<b>QNH:</b> presión a nivel del mar para ajustar el altímetro.", "<b>Isoterma cero:</b> altitud a partir de la cual hiela.", "<b>CAPE:</b> energía para tormentas y térmica fuerte. Por debajo de 200 tranquilo, desde 200 precaución, más de 500 no volable."])],
  links: () => ["Comprobar antes de despegar", `<p>Ambos botones abren Windy en tu lugar.</p>${li(["<b>Mapa de viento:</b> viento en toda la región", "<b>Radar de lluvia:</b> dónde está lloviendo ahora"])}<p>La app no comprueba ni el espacio aéreo ni los NOTAM. Debes hacerlo tú antes de cada vuelo.</p>`],
  set: () => ["Límites y vela", `<p>Aquí defines cuándo un valor pasa a amarillo o rojo. De ello dependen todos los colores y el Sí o No.</p>${li(["<b>verde hasta:</b> hasta aquí todo bien", "<b>amarillo hasta:</b> hasta aquí al límite, por encima rojo", "<b>Diferencia de rachas:</b> rachas menos viento medio", "<b>Velocidad propia:</b> tu velocidad sin viento, una con trims cerrados y otra con trims abiertos. Solo para «Tu velocidad» y la sensación térmica, no para Sí o No"])}<p>«Estándar» devuelve todo a los valores iniciales.</p>`] };
function info(k) { const [t, b] = INFO[k](); $('#ih').textContent = t; $('#ib').innerHTML = b; $('#info').showModal(); $('#ib').scrollTop = 0; }
window.closeInfo = () => { for (const k of ['#info', '#pick']) if ($(k).open) { $(k).close(); return true; } return false; }; // für die Zurück-Taste
const RI = { therm: 'therm', alt: 'wind', gust: 'gust', spread: 'gust', ground: 'flag', rain: 'rain', storm: 'storm', vis: 'eye', cloud: 'cloud' };
function why(d) {
  const re = reasons(d);
  return `<section>${head(d.v === 'JA' ? 'check' : 'note', d.v === 'JA' ? "¿A qué prestar atención?" : "¿Por qué?", '', 'why')}<ul class="why">${re.map(x => `<li><span class="b t${x.L}">${ico(RI[x.k])}</span><div>${x.t}<small>${x.h}</small></div><em class="t${x.L}">${x.L === 2 ? "Excesivo" : "Límite"}</em></li>`).join('')
    || `<li><span class="b t0">${ico('check')}</span><div>${d.rows.some(r => r.vis == null) ? "Viento y lluvia en verde (visibilidad: sin datos)" : "Viento, lluvia y visibilidad en verde"}</div><em class="t0">Bien</em></li>`}</ul></section>`;
}
const LV = [1500, 1000, 750, 500, 300, 150, 80, 10], altL = (v, z) => { const l = z === 10 ? LIM.ground : LIM.alt; return v <= l[0] ? 0 : v <= l[1] ? 1 : 2; }; // 10 m = Bodenwind
const bestHour = d => (['best', 'mid', 'marg'].map(t => d.rows.find(r => r.tier === t)).find(Boolean) || d.rows[0]).T;
function air(d) { // Höhenprofil und Tempo für eine wählbare Stunde
  const h = raw.models.icon_seamless.hourly, tab = LV.map(z => [z, d.rows.map(r => profile(h, r.i, d.elev, z))]).filter(x => x[1].some(Boolean));
  if (!tab.length) return '';
  const T = d.rows.some(r => r.T === hour) ? hour : bestHour(d), k = d.rows.findIndex(r => r.T === T);
  const top = Math.max(LIM.alt[1] * 1.4, ...tab.flatMap(x => x[1]).filter(Boolean).map(w => w.v)), pc = v => (Math.min(Math.max(v, 0), top) / top * 100).toFixed(1);
  const chips = `<div class="hrs" role="group" aria-label="Elegir hora">${d.rows.map(r => `<button data-h="${r.T}" aria-pressed="${r.T === T}"><i class="${r.tier}"></i>${hr(r.T)}</button>`).join('')}</div>`;
  const prof = tab.map(([z, c]) => { const w = c[k]; return `<div class="pr"><span>${z} m</span><div class="tk">${w ? `<i class="f${altL(w.v, z)}" style="width:${pc(w.v)}%"></i>` : ''}</div><span class="wd">${w ? arrow(w.d) + dirN(w.d) : ''}</span><b>${w ? r0(w.v) : '–'}</b></div>`; }).join('');
  const lim = LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v)}%"><s>${v}</s></u>`).join('');
  const full = `<details class="tab"><summary>Todas las horas en tabla</summary><div class="sc"><table class="m"><tr><th>Hora</th>${d.rows.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>${tab.map(([z, c]) => `<tr><th scope="row">${z} m</th>${c.map(w => w ? `<td class="t${altL(w.v, z)}">${arrow(w.d)}${r0(w.v)}</td>` : '<td class="tn">–</td>').join('')}</tr>`).join('')}</table></div></details>`;
  const V = VS ? [["Trim cerrado", VA], ["Trim abierto", VS]] : [["Velocidad", VA]], slow = V.map(() => 999), m = V.at(-1)[1], mn = v => r0(v).toString().replace('-', '−');
  const sp = tab.filter(x => [500, 300, 150].includes(x[0]) && x[1][k]).map(([z, c]) => `<div class="sp"><h3>${z} m</h3>${V.map(([n, v], i) => {
    const a = v - c[k].v, l = a >= 20 ? 0 : a >= 10 ? 1 : 2; slow[i] = Math.min(slow[i], a);
    return `<div><span>${n}</span><div class="tk"><i class="f${l}" style="width:${Math.max(0, Math.min(100, a / m * 100)).toFixed(1)}%"></i></div><b>${mn(a)}</b><em>${r0(v + c[k].v)}</em></div>`; }).join('')}</div>`).join('');
  const slowT = slow.at(-1) <= 0 ? "Contra el viento no avanzas" : !VS ? `Contra el viento al menos ${r0(slow[0])} km/h` : slow[0] <= 0 ? "Contra el viento solo con trims abiertos" : `Contra el viento de ${r0(slow[0])} a ${r0(slow[1])} km/h`;
  return `<div id="air">${fold('air', 'wind', "Vientos en altura", `Como máximo ${r0(Math.max(...shown(d).map(r => r.alt)))} km/h hasta ${refT()}`, 'air', `<p class="s ld">ICON en km/h, altura sobre el suelo</p>${chips}<div class="prof"><div class="lm"><span></span><div>${lim}</div><span></span><b></b></div>${prof}</div>
<div class="lg"><span><i class="f0"></i>hasta ${LIM.alt[0]}</span><span><i class="f1"></i>hasta ${LIM.alt[1]}</span><span><i class="f2"></i>más de ${LIM.alt[1]}</span><span>Para 10 m valen tus límites de viento en el suelo (${LIM.ground.join(" y ")}).</span><span>La flecha muestra hacia dónde sopla el viento.</span></div>${d.rows[k].sh ? `<p class="sj"><b>Cizalladura a las ${hr(T)} h:</b> en el suelo ${r0(d.rows[k].gi)} km/h, ${shearT(d.rows[k].sh)}.</p>` : ''}${full}`, 'sky')}
${sp ? fold('tempo', 'speed', `Velocidad ${hr(T)} h`, slowT, 'tempo', `<p class="s ld">km/h sobre el suelo, con ${r0(VA)}${VS ? " (trims cerrados) y " + r0(VS) + " (trims abiertos)" : ''} km/h de velocidad propia</p><div class="sp spk"><div><span></span><span></span><b>contra</b><em>con</em></div></div>${sp}<p class="s">Contra el viento: verde desde 20, amarillo desde 10, rojo por debajo. Con 0 o menos ya no avanzas.</p>`) : ''}</div>`;
}
const CL = 'M8.5 19a5.5 5.5 0 0 1 .7-11 8 8 0 0 1 15 2.5A4.5 4.5 0 0 1 24 19z';
const WX = { // Wettersymbole
  sun: '<circle cx="16" cy="16" r="6.5" fill="#f5a300"/><path d="M16 3v4M16 25v4M3 16h4M25 16h4M6.8 6.8l2.8 2.8M22.4 22.4l2.8 2.8M25.2 6.8l-2.8 2.8M9.6 22.4l-2.8 2.8" stroke="#f5a300" stroke-width="2.4" stroke-linecap="round"/>',
  part: '<circle cx="12" cy="11" r="6" fill="#f5a300"/><path d="M11 26a5.5 5.5 0 0 1 .6-11 7 7 0 0 1 13 2.2A4.5 4.5 0 0 1 24 26z" fill="#fff" stroke="#5f7888" stroke-width="1.6"/>',
  cloud: `<path transform="translate(0 4)" d="${CL}" fill="#8fa4b1" stroke="#4c6373" stroke-width="1.6"/>`,
  fog: '<path d="M5 9h22M8 14.5h19M5 20h17M9 25.5h18" stroke="#6b8290" stroke-width="2.6" stroke-linecap="round"/>',
  rain: `<path d="${CL}" fill="#8fa4b1" stroke="#4c6373" stroke-width="1.6"/><path d="M11 23l-2 5M17 23l-2 5M23 23l-2 5" stroke="#1f78b4" stroke-width="2.4" stroke-linecap="round"/>`,
  snow: `<path d="${CL}" fill="#b9c8d1" stroke="#4c6373" stroke-width="1.6"/><path d="M10 24v.1M16 24v.1M22 24v.1M13 28v.1M19 28v.1" stroke="#1f78b4" stroke-width="3.2" stroke-linecap="round"/>` };
const wx = r => { const c = r.code; return c === 45 || c === 48 ? ['fog', "Niebla"] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', "Nieve"] : c >= 95 ? ['rain', "Tormenta"] : c >= 51 ? ['rain', "Lluvia"] : r.cloud == null ? ['cloud', "sin información"] : r.cloud < 25 ? ['sun', "soleado"] : r.cloud < 75 ? ['part', "parcialmente nublado"] : ['cloud', "cubierto"]; };
const GRAY = [['#d3ebfa', '#14384d'], ['#b9d3e2', '#14384d'], ['#9db5c3', '#0f2a3a'], ['#5d7584', '#fff'], ['#435866', '#fff']];
function clouds(d) { // Himmel als Schnittbild: oben hohe, unten tiefe Wolken
  if (!d.rows.length || d.rows.every(r => r.cloud == null)) return '';
  const R = d.rows, mean = R.reduce((a, r) => a + (r.cloud || 0), 0) / R.length, low = Math.max(...R.map(r => r.low || 0));
  const word = mean < 15 ? "Cielo mayormente despejado" : mean < 40 ? "Mayormente soleado" : mean < 70 ? "Nubosidad variable" : mean < 90 ? "Mayormente nublado" : "Casi todo cubierto";
  const cell = v => {
    if (v == null) return '<td class="tn">–</td>';
    const [b, f] = GRAY[v < 15 ? 0 : v < 40 ? 1 : v < 65 ? 2 : v < 88 ? 3 : 4], k = v < 5 ? 0 : .5 + v * .006; // Wolke wächst mit der Bedeckung
    return `<td style="background:${b};color:${f}"><svg class="cl" viewBox="0 0 34 20" aria-hidden="true">${k ? `<path transform="translate(${(17 - 16.2 * k).toFixed(1)} ${(10 - 11 * k).toFixed(1)}) scale(${k.toFixed(2)})" d="${CL}" fill="#fff"/>` : ''}</svg>${r0(v)}</td>`;
  };
  const row = (n, s, k) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(r => cell(r[k])).join('')}</tr>`;
  return `${fold('wolken', 'cloud', "Nubosidad", `${word}, bajas hasta ${r0(low)} %`, 'wolken', `<div class="sc"><table class="m sky2"><tr><th>Hora</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
<tr><th scope="row"><b>Tiempo</b></th>${R.map(r => { const [k, n] = wx(r); return `<td class="wx"><svg viewBox="0 0 32 32" fill="none" role="img" aria-label="${n}">${WX[k]}</svg></td>`; }).join('')}</tr>
${row("Altas", "desde 8 km", 'high')}${row("Medias", '3–8 km', 'mid')}${row("Bajas", "hasta 3 km", 'low')}
<tr><th scope="row"><b>Total</b></th>${R.map(r => `<td class="tn"><b>${r0(r.cloud)}</b></td>`).join('')}</tr>
<tr><th scope="row"><b>Base</b>aprox., metros</th>${R.map(r => `<td class="${r.probs.cloud ? 't1' : 'tn'}">${r.base == null || (r.low || 0) < 20 ? '–' : Math.round(r.base / 50) * 50}</td>`).join('')}</tr></table></div><p class="s">Nubosidad en porcentaje (ICON). Cuanto más oscuro, más nubes. Hora local.</p>`)}`;
}
function mosmix(d) { // Punktprognose neben ICON
  const R = d.rows, m = raw.mos; if (!m || !R.some(r => r.mos)) return '';
  const lv = (v, k) => v == null ? 'tn' : v <= LIM[k][0] ? 't0' : v <= LIM[k][1] ? 't1' : 't2';
  const V = R.filter(r => r.mos && r.mos.gu != null), df = V.length ? V.reduce((a, r) => a + r.mos.gu - r.gui, 0) / V.length : 0;
  const say = !V.length ? "Sin datos de rachas" : Math.abs(df) < 3 ? "Rachas parecidas a ICON" : `Rachas ${r0(Math.abs(df))} km/h ${df > 0 ? "más fuertes" : "más flojas"} que ICON`;
  const row = (n, s, f) => `<tr><th scope="row"><b>${n}</b>${s}</th>${R.map(f).join('')}</tr>`, two = (n, k, l) => row(n, 'MOSMIX', r => `<td class="${lv(r.mos && r.mos[k], l)}">${r0(r.mos && r.mos[k])}</td>`) + `<tr class="vs"><th scope="row">ICON</th>${R.map(r => `<td>${r0(r[k + 'i'])}</td>`).join('')}</tr>`;
  return `${fold('mos', 'flag', "MOSMIX en el lugar", say, 'mos', `<p class="s ld">Estación más cercana, a ${m.km < 1 ? "menos de 1" : r0(m.km)} km</p><div class="sc"><table class="m sky2"><tr><th>Hora</th>${R.map(r => `<th>${hr(r.T)}</th>`).join('')}</tr>
${two("Suelo", 'g', 'ground')}${V.length ? two("Rachas", 'gu', 'gust') : ''}${row("Lluvia", "porcentaje", r => `<td class="tn">${r0(r.mos && r.mos.pp)}</td>`)}${row("Visibilidad", 'km', r => { const v = r.mos && r.mos.vis; return `<td class="${v == null ? 'tn' : v < 1500 ? 't2' : v < 3000 ? 't1' : 'tn'}">${v == null ? '–' : v >= 10000 ? '>10' : de(v / 1000)}</td>`; })}
</table></div><button class="btn g mb" data-m="${esc(m.id)}">Gráfico en mosmix.de</button>`)}`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; const u = 'https://mosmix.de/online.html#/' + encodeURIComponent(b.dataset.m) + '/start'; native ? native.open(u) : window.open(u, '_blank', 'noopener'); });
const THN = ["Tranquilo", "Suave", "Moderada", "Fuerte"];
function calm(d) { // ein Satz: wann ist die Luft ruhig?
  const R = d.rows.filter(r => r.th != null); if (!R.length) return '';
  const hi = R.filter(r => thL(r.th) >= 1); if (!hi.length) return R.some(r => r.gu > LIM.gust[0] || r.gu - r.g > LIM.spread[0]) ? "Apenas térmica, pero movido por las rachas" : "Apenas térmica, el aire sigue tranquilo";
  const m = Math.max(...hi.map(r => thL(r.th)));
  return `Térmica ${['', "suave", "moderada", "fuerte"][m]}, movido sobre ${spans(hi.map(r => r.T))}`;
}
function thermik(d) {
  const R = d.rows; if (!R.some(r => r.th != null)) return '';
  const max = Math.max(3, ...R.map(r => r.th || 0));
  return `${fold('therm', 'therm', "Térmica", calm(d), 'therm', `<div class="sc"><div class="th">${R.map(r => { const l = r.th == null ? 'x' : thL(r.th); return `<div><b>${r.th == null ? '–' : de(r.th)}</b><span><i class="h${l}" style="height:${((r.th || 0) / max * 100).toFixed(0)}%"></i></span><em>${hr(r.T)}</em><small>${r.th == null || l === 0 ? '–' : Math.round(r.top / 100) * 100}</small></div>`; }).join('')}</div></div>
<div class="lg">${THN.map((n, i) => `<span><i class="h${i}"></i>${n}${i ? ` desde ${de(TH[i - 1])}` : ''}</span>`).join('')}</div><p class="s">Arriba: ascenso típico en m/s (GFS). Abajo: hora y hasta dónde llega aprox. la térmica, en metros sobre el suelo.</p>`)}`;
}
function compare(d) {
  const ms = Object.keys(MODELS).map(m => ({ ...(d.models.find(x => x.m === m) || { m, v: '?' }), n: MODELS[m].name, by: MODELS[m].by }));
  const sw = (m, n) => `<label class="us"><span>${USE.includes(m) ? "cuenta" : "no cuenta"}</span><input type="checkbox" role="switch" data-u="${m}" aria-label="Contar ${n}"${USE.includes(m) ? ' checked' : ''}></label>`;
  const top = Math.max(LIM.alt[1] * 1.4, ...ms.filter(x => x.alt).map(x => x.alt[1])), pc = v => Math.min(100, v / top * 100);
  return `${fold('cmp', 'layers', "Comparación de modelos", votes(d) || "Qué dice cada modelo sobre el viento", 'cmp', `<p class="s ld">Solo viento, ${d.k === 0 && d.v !== 'VORBEI' ? "resto del día" : "todo el día"}. Barras: viento a ${refT()} sobre el suelo</p>
${ms.map(x => `<div class="mo${USE.includes(x.m) ? '' : ' off'}"><div class="mt"><b>${x.n}</b><small>${x.by}</small>${x.v && x.v !== '?' ? `<em class="${x.v}">${VT[x.v]}</em>` : ''}${sw(x.m, x.n)}</div>${x.alt ? `<div class="tk">${LIM.alt.map((v, i) => `<u class="l${i}" style="left:${pc(v).toFixed(1)}%"></u>`).join('')}<i class="f${altL(x.alt[1])}" style="left:${Math.min(97, pc(x.alt[0])).toFixed(1)}%;width:${Math.max(3, pc(x.alt[1]) - pc(x.alt[0])).toFixed(1)}%"></i></div>
<div class="mv">${x.g ? `<span>Suelo <b>${range(x.g)}</b></span><span>Rachas <b>${range(x.gu)}</b></span>` : ''}<span>Altura <b>${range(x.alt)}</b></span></div>` : "<div class=\"mv\">sin datos para este día</div>"}</div>`).join('')}
${raw.mos ? `<div class="mo${USE.includes('mos') ? '' : ' off'}"><div class="mt"><b>MOSMIX</b><small>Estación DWD</small>${sw('mos', 'MOSMIX')}</div><div class="mv">Solo cuenta para suelo y rachas, a menudo más estricto</div></div>` : ''}
<p class="s" id="um" role="status">Todo en km/h. Con los interruptores eliges qué cuenta para Sí o No. Las marcas de la barra son tus límites (${LIM.alt[0]} y ${LIM.alt[1]}).</p>`)}`;
}
function sunArc(d) {
  const n = nowL(), f = (n - d.rise) / (d.sset - d.rise), on = d.k === 0 && f >= 0 && f <= 1, a = Math.PI * (1 - f), x = 160 + 130 * Math.cos(a), y = 104 - 88 * Math.sin(a);
  return `<div class="sun"><svg viewBox="0 0 320 112" role="img" aria-label="Sol de ${hm(d.rise)} a ${hm(d.sset)}"><path d="M30 104A130 88 0 0 1 290 104z" fill="#fff" opacity=".35"/><path d="M30 104A130 88 0 0 1 290 104" fill="none" stroke="#b56a00" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/><path d="M8 104H312" stroke="#8a5200" stroke-width="2" stroke-linecap="round"/>${on ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#f08a00" stroke="#fff" stroke-width="3"/>` : ''}<text x="160" y="80" text-anchor="middle" font-size="26" font-weight="700" fill="#2f1c00">${Math.floor((d.sset - d.rise) / H)} h ${Math.round((d.sset - d.rise) % H / MIN)} min</text><text x="160" y="97" text-anchor="middle" font-size="13" fill="#5a3600">Luz del día</text></svg>
<div class="st"><div>Salida<b>${hm(d.rise)}</b></div><div>Puesta<b>${hm(d.sset)}</b></div><div>+30 min<b>${hm(d.end)}</b></div><div>Crepúsculo<b>${hm(d.civil)}</b></div></div></div>`;
}
function more(d) {
  const v = d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : d.rows, R = v.length ? v : d.rows, g = k => { const a = R.map(r => r[k]).filter(x => x != null); return a.length ? [Math.min(...a), Math.max(...a)] : null; };
  const t = g('t2'), b = g('base'), rows = [];
  const add = (i, n, s, x) => rows.push(`<div>${ico(i)}<span>${n}</span><b>${x}</b>${s ? `<small>${s}</small>` : ''}</div>`);
  if (t) { add('temp', "Temperatura", '', range(t) + ' °C'); if (t[0] <= 10) { const c = 13.12 + .6215 * t[0] + (.3965 * t[0] - 11.37) * VA ** .16; add('wind', "Sensación en vuelo", `con ${r0(VA)} km/h de viento de marcha cerca del suelo`, r0(c) + ' °C'); } }
  const s = R.map(r => r.t2 != null && r.td != null ? r.t2 - r.td : null).filter(x => x != null); if (s.length) add('drop', "Dif. punto de rocío", "por debajo de 2 °C aumenta el riesgo de niebla", de(Math.min(...s)) + ' °C');
  if (g('cloud')) add('cloud', "Nubosidad", "nubes bajas: " + range(g('low')) + ' %', range(g('cloud')) + ' %');
  if (b) add('base', "Base de nubes", "estimación aproximada, imprecisa con niebla alta", `~${Math.round(b[0] / 50) * 50} m`);
  if (g('qnh')) add('gauge', 'QNH', 'hPa', range(g('qnh'))); if (g('frz')) add('snow', "Isoterma cero", "sobre el nivel del mar", Math.round(g('frz')[0] / 50) * 50 + ' m');
  if (g('cape')) add('storm', 'CAPE', "Energía de tormenta, precaución desde 200", r0(g('cape')[1]) + ' J/kg');
  return `${fold('sun', 'sun', "Sol", d.sset - d.rise > 23.9 * H ? "Sol de medianoche, no se pone" : `Salida ${hm(d.rise)}, puesta ${hm(d.sset)}`, 'sun', `<p class="s ld">Las ventanas de vuelo terminan como tarde 30 min después de la puesta de sol</p>${sunArc(d)}`)}${fold('luft', 'temp', "Aire y nubes", [t && range(t) + ' °C', g('qnh') && 'QNH ' + range(g('qnh'))].filter(Boolean).join(', ') || "Temperatura, nubes, presión", 'luft', `<p class="s ld">${d.wins.length ? "Para la ventana de vuelo" : "Para las horas mostradas"}</p><div class="gr">${rows.join('')}</div>`)}`;
}
const LINKS = () => [["Mapa de viento", 'Windy, ICON-D2', `https://www.windy.com/${LAT}/${LON}?iconD2,${LAT},${LON},10`], ["Radar de lluvia", 'Windy', `https://www.windy.com/-Weather-radar-radar?radar,${LAT},${LON},9`]];
const LI = ['map', 'radar'];
// Einmal bestätigen, danach steht der Hinweis dauerhaft bei „Vor dem Start prüfen“
const duty = () => store.get('ok') ? '' : `<section class="ask duty" id="duty"><h2>Lee esto primero</h2><p>Esta app es solo una ayuda. <b>Antes de cada vuelo debes comprobar tú mismo el tiempo</b>, también con «Sí».</p><p>Los pronósticos y cálculos pueden ser erróneos, antiguos o incompletos. Toda la información es sin garantía. Tú decides si despegas.</p><button class="btn" data-ok>Entendido</button></section>`;
document.addEventListener('click', e => { if (e.target.closest('[data-ok]')) { store.set('ok', 1); $('#duty').remove(); scrollTo(0, 0); } });
const links = () => `<section class="links">${head('check', "Comprobar antes de despegar", '', 'links')}<p class="dy"><b>Comprueba siempre el tiempo por ti mismo.</b> Toda la información de la app es sin garantía.</p><div>${LINKS().map((l, i) => `<button data-l="${i}">${ico(LI[i])}<b>${l[0]}</b><small>${l[1]}</small></button>`).join('')}</div></section>`;

function render(err) {
  if (fresh) { $('#msg').innerHTML = ''; $('#st').textContent = "Falta el lugar"; $('#app').innerHTML = "<section class=\"ask\"><h2>¿Dónde vuelas?</h2><p>Elige tu despegue. La app calcula el tiempo de vuelo para ese punto.</p><button class=\"btn\" data-w>Elegir lugar</button></section>"; return; }
  let msg = err ? `<div class="warn">${err}</div>` : ''; // err kommt nur aus trouble()
  if (!raw) { $('#msg').innerHTML = msg; $('#st').textContent = err ? "Sin datos" : "Cargando …"; return; }
  const now = nowL(), L = toLocal(raw.at), age = ((window.__now || Date.now()) - raw.at) / H, old = age > 6;
  let days; try { days = evaluate(raw, now, LIM); } catch (e) { days = null; }
  if (!days || days.every(d => d.v === '?' || d.v === 'VORBEI')) { $('#msg').innerHTML = msg + `<div class="warn">${(raw.models.icon_seamless || {}).elevation + REF > 3000 ? "Tu campo está tan alto que no hay datos de viento hasta tu altura de vuelo. Elige un lugar más bajo o restablece todo abajo en «Mis límites y mi vela»." : days && days.slice(1, 4).every(dark) ? "Ahora hay muy pocas horas de luz en tu lugar para una ventana de vuelo." : "Los datos guardados son demasiado antiguos o incompletos. Recarga, por favor."}</div>`; $('#app').innerHTML = ''; $('#st').textContent = "Sin datos actuales"; return; }
  if (old) msg += `<div class="warn old">Atención: los datos tienen ${Math.round(age)} horas. No decidas con ellos, recarga primero.</div>`;
  const miss = raw.failed.filter(m => USE.includes(m)).map(m => MODELS[m].name); if (raw.mosErr) miss.push('MOSMIX'); if (miss.length) msg += `<div class="warn">No cargado: ${esc(miss.join(', '))}. El resultado se basa en las demás fuentes.</div>`;
  $('#msg').innerHTML = msg;
  $('#st').textContent = dayStart(L) === dayStart(now) ? `Datos ${hm(L)}` : `Datos ${WD[new Date(L).getUTCDay()]} ${hm(L)}`;
  last = days; tell(days);
  const d = days[sel ?? 0];
  view = d;
  $('#app').innerHTML = duty() + alerts() + hero(d, days, old) + measured(d) + `<div class="days">${days.map(x => `<button data-d="${x.k}" aria-pressed="${x === d}">${x.k ? WD[new Date(x.day).getUTCDay()] : "Hoy"}<b>${new Date(x.day).getUTCDate()}.</b><span class="${x.v === '?' ? 'x' : x.v}">${{ JA: "Sí", VIELLEICHT: "Quizá", NEIN: "No", VORBEI: "Acabado", '?': '?' }[x.v]}</span></button>`).join('')}</div>` + ask()
    + `<div id="tq"><b>¿Te gusta la app?</b><button data-tip="kaffee"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 11.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3.5v2.5M13 3.5v2.5"/></svg>Café</button><button data-tip="mail"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H11l-4.5 4v-4H4zM8 9h8M8 12h5"/></svg>Comentarios</button></div>`
    + (d.rows.length ? `<button id="al" aria-expanded="${!!OPEN.length}"><span>${allT()}</span><svg class="cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>` + kpis(d) + hours(d) + why(d) + mosmix(d) + thermik(d) + clouds(d) + air(d) + compare(d) + more(d) : '') + links();
  if ($('#pick').open) places();
}
document.addEventListener('click', e => {
  const iq = e.target.closest('[data-i].q-i'); if (iq) { info(iq.dataset.i); return; }
  if (e.target.id === 'info' || e.target.closest('#ix')) { closeInfo(); return; }
  const b = e.target.closest('[data-d]'), q = e.target.closest('[data-h]'), l = e.target.closest('[data-l]');
  if (q && view) {
    const x = $('.hrs').scrollLeft, open = $('#air .tab').open; hour = +q.dataset.h; $('#air').outerHTML = air(view);
    $('.hrs').scrollLeft = x; $('#air .tab').open = open; $(`[data-h="${hour}"]`).focus({ preventScroll: true });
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
const ask = () => app && !cfg ? `<section class="ask"><h2>¿Te aviso cuando se pueda volar?</h2><p>A las 18 h, si puedes volar al día siguiente. Si no, el móvil se queda en silencio.</p><button class="btn" data-n="yes">Sí, por favor</button><button class="btn g" data-n="no">No</button></section>` : '';
function setNote(c) { cfg = { ...conf(), ...c }; store.set('note', cfg); showNote(); if (last) tell(last); }
function showNote(msg) {
  if (!app) return; $('#note').hidden = false; const c = conf(), ok = native.canNotify();
  $('#no').checked = c.on; $('#nm').checked = c.maybe; $('#nh').value = c.hour; $('#nd').hidden = !c.on;
  $('#nw').hidden = !c.on || ok; $('#ns').textContent = msg || '';
}
window.onNotify = ok => showNote(ok ? '' : "Los avisos están bloqueados en los ajustes del móvil.");
document.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (!b) return; setNote({ on: b.dataset.n === 'yes' }); if (cfg.on) native.askNotify(); render(''); });
$('#no').onchange = e => { setNote({ on: e.target.checked }); if (cfg.on) native.askNotify(); render(''); };
$('#nm').onchange = e => setNote({ maybe: e.target.checked }); $('#nh').onchange = e => setNote({ hour: +e.target.value });
$('#nt').onclick = () => showNote(native.notify("Prueba: así te avisa Flugwetter", "Si lees esto, los avisos llegan a tu móvil.") ? "Aviso de prueba enviado." : "Los avisos están bloqueados en los ajustes del móvil.");
$('#ne').onclick = () => native.notifySettings();
$('#nb').onclick = () => { if (!native.addWidget()) $('#wi').hidden = false; };
function limForm() {
  $('#va').value = String(VA).replace('.', DC); $('#vs').value = VS ? String(VS).replace('.', DC) : '';
  $('#lim').innerHTML = "<span></span><small>verde hasta</small><small>amarillo hasta</small>" + [['ground', "Viento en el suelo"], ['gust', "Rachas"], ['spread', "Diferencia de rachas"], ['alt', "Viento altura"]].map(([k, n]) => `<span>${n}</span>` + [0, 1].map(i => `<input inputmode="numeric" aria-label="${n} ${i ? "amarillo" : "verde"} hasta" data-k="${k}" data-i="${i}" value="${LIM[k][i]}">`).join('')).join('');
}
$('#sv').onclick = () => {
  const va = parseFloat($('#va').value.replace(',', '.')); if (!(va >= 20 && va <= 80)) { $('#le').textContent = "Introduce una velocidad propia entre 20 y 80 km/h."; return; }
  const t = $('#vs').value.trim(), vs = t ? parseFloat(t.replace(',', '.')) : 0; if (t && !(vs >= va && vs <= 90)) { $('#le').textContent = "La velocidad con trims abiertos debe ser al menos igual que con trims cerrados, como máximo 90 km/h."; return; }
  const n = { ground: [], gust: [], spread: [], alt: [] }; document.querySelectorAll('#lim input').forEach(i => { n[i.dataset.k][+i.dataset.i] = parseFloat(i.value.replace(',', '.')); });
  if (Object.values(n).some(([a, b]) => !(a > 0 && b >= a && b <= 100))) { $('#le').textContent = "Introduce números, «amarillo» al menos igual que «verde»."; return; }
  LIM = n; store.set('lim', n); VA = va; store.set('va', va); VS = vs; store.set('vs', vs); $('#le').textContent = "Guardado."; render('');
};
$('#df').onclick = () => { LIM = DEFAULT_LIM; store.set('lim', null); VA = 38; store.set('va', null); VS = 48; store.set('vs', null); setRef(REF0); store.set('ref', null); setUse(); store.set('use', null); limForm(); $('#le').textContent = "Valores estándar restablecidos."; render(''); };
window.onAppResume = () => { showNote(); if (takeShared() || fresh) return; if (!raw || Date.now() - raw.at > 20 * MIN) { sel = null; load(); } render(''); };

// ---- Ort wählen
const f5 = v => String(Math.round(v * 1e5) / 1e5), fmt = p => `${de(p.lat, 4)} / ${de(p.lon, 4)}`;
let map = null, pin = null, draft = null;
function showPlace() { $('#pn').textContent = fresh ? "Sin lugar" : place.name; $('#pc').textContent = fresh ? "Para toda Europa, más preciso en Alemania y los países vecinos" : fmt(place); $('#pb em').textContent = fresh ? "Elegir lugar" : "Cambiar lugar"; }
document.addEventListener('click', e => { if (e.target.closest('[data-w]')) openPick(); });
// ---- Meine Plätze: heute und morgen für alle gespeicherten Orte
const OV = new Map(), pk = p => f5(p.lat) + ',' + f5(p.lon), clock = () => window.__now || Date.now();
let ovJob = null;
function withPlace(p, tz, fn) { const a = [LAT, LON, TZ]; setPlace(p.lat, p.lon, tz); try { return fn(); } finally { setPlace(...a); } } // Rechnung für einen anderen Ort
const ovOk = p => { const e = OV.get(pk(p)); return e && clock() - e.at < H && (e.mosDone || !USE.includes('mos')); };
function ovDays(p) {
  if (samePlace(p, place)) return last;
  const e = ovOk(p) && OV.get(pk(p)); if (!e) return null;
  try { return withPlace(p, e.tz, () => evaluate(e, nowL(), LIM)); } catch { return null; }
}
let edit = false, gone = null; // Orte löschen: Modus und zuletzt gelöschter Ort {p, i}
function places(ps = store.get('places') || []) {
  const show = ps.length > 1 || (ps.length === 1 && (fresh || !samePlace(ps[0], place))) || !!gone; $('#pl').hidden = !show; if (!show) return;
  const miss = new Set();
  $('#pl').innerHTML = `<div class="plh"><h3>Mis campos</h3>${edit ? '' : "<span>Hoy</span><span>Mañana</span>"}</div>` + ps.map((p, i) => {
    const d = ovDays(p), cur = !fresh && samePlace(p, place), src = cur ? raw : OV.get(pk(p)); if (d && src) src.failed.filter(m => USE.includes(m)).forEach(m => miss.add(MODELS[m].name));
    const em = k => { const v = d && d[k] && d[k].v !== '?' ? d[k].v : ''; return `<em class="${v || 'x'}">${{ JA: "Sí", VIELLEICHT: "Quizá", NEIN: "No", VORBEI: "Acabado" }[v] || (!d && (cur ? busy : ovJob) ? '…' : '–')}</em>`; };
    const wd = d ? ["hoy", "mañana"].filter((_, k) => d[k] && d[k].v !== 'VORBEI' && misfit(d[k], p.dirs)) : [], sm = [cur && "seleccionado ahora", wd.length && `revisa la dirección del viento ${wd.join(" y ")}`].filter(Boolean).join(', ');
    if (edit) return `<div class="pe"><b>${esc(p.name)}${cur ? "<small>seleccionado ahora</small>" : ''}</b>${cur ? '' : `<button data-x="${i}" aria-label="Borrar ${esc(p.name)}">Borrar</button>`}</div>`;
    return `<button data-p="${i}"${cur ? ' aria-current="true"' : ''}><b>${esc(p.name)}${sm ? `<small>${sm}</small>` : ''}</b>${em(0)}${em(1)}</button>`; }).join('')
    + (edit ? '' : !ovJob && ps.some(p => !(!fresh && samePlace(p, place)) && !ovDays(p)) ? "<p class=\"s\">Un guion significa: ahora no hay datos.</p>" : miss.size ? `<p class="s">No cargado: ${esc([...miss].join(', '))}.</p>` : '');
  if (gone) $('#pl').innerHTML += `<div class="pe" role="status"><span>«${esc(gone.p.name)}» borrado</span><button id="un">Deshacer</button></div>`;
  $('#pl').innerHTML += `<button id="ed">${edit ? "Listo" : "Borrar lugares"}</button>`;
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
  const at = clock(), got = todo.map(() => ({ at, models: {}, failed: [], mos: null, mosDone: false, tz: null }));
  const all = { lat: todo.map(p => f5(p.lat)).join(','), lon: todo.map(p => f5(p.lon)).join(',') };
  ovJob = (async () => {
    await Promise.all(Object.keys(MODELS).map(async m => {
      try { const j = JSON.parse(await net(withPlace(all, null, () => modelUrl(m, 2)))), a = Array.isArray(j) ? j : [j]; if (a.length !== todo.length || a.some(x => !x.hourly || !x.hourly.time)) throw Error("sin datos"); a.forEach((x, i) => { got[i].models[m] = { elevation: x.elevation, hourly: x.hourly }; got[i].tz = got[i].tz || x.timezone; }); }
      catch { got.forEach(g => g.failed.push(m)); }
    }));
    if (USE.includes('mos')) await Promise.race([new Promise(r => setTimeout(r, 15e3)), Promise.all(todo.map(async (p, i) => {
      const g = got[i], ic = g.models.icon_seamless; if (!ic) return;
      try { const s = mosPick(JSON.parse(await net(withPlace(p, null, mosSources))).sources, ic.elevation ?? 140, at); if (s) { const w = JSON.parse(await net(mosUrl(s.src, at))).weather; g.mos = withPlace(p, g.tz, () => ({ id: s.id, km: s.km, rows: mosRows(w, s.src) })); } } catch { } // ohne Station zählen die Modelle allein
    }))]);
    todo.forEach((p, i) => { got[i].mosDone = USE.includes('mos'); if (got[i].models.icon_seamless) OV.set(pk(p), got[i]); });
  })().catch(() => { }).then(() => { ovJob = null; if ($('#pick').open) places(); });
}
function usePlace(p) {
  const first = fresh; fresh = false;
  const known = (store.get('places') || []).find(x => samePlace(x, p));
  place = { lat: +f5(p.lat), lon: +f5(p.lon), dirs: p.dirs || (known && known.dirs) || [], name: (p.name || '').trim().slice(0, 40) || "Mi marcador" };
  const all = [place, ...(store.get('places') || []).filter(x => !samePlace(x, place))].slice(0, 6);
  store.set('place', place); store.set('places', all); showPlace();
  if (!first && raw && samePlace(raw.loc || HOME, place)) { render(''); return; }
  if (raw && raw.loc) OV.set(pk(raw.loc), { ...raw, mosDone: !raw.mosErr }); // für die Übersicht aufheben
  setPlace(place.lat, place.lon); raw = null; sel = null; hour = null; $('#app').innerHTML = ''; busy = false; last = null; tell(null); render(''); load();
}
async function nameOf(p) { // Ortsname zur Markierung
  try { const j = JSON.parse(await net(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=${LANG}&lat=${f5(p.lat)}&lon=${f5(p.lon)}`)), a = j.address || {}; return a.village || a.hamlet || a.town || a.suburb || a.city || a.municipality || j.name || ''; } catch { return ''; }
}
let ddirs = []; // Windrichtungen in der Ortsauswahl
function showDirs() { $('#dw').innerHTML = DIRS.map(x => `<button type="button" data-w8="${x}" aria-pressed="${ddirs.includes(x)}">${DIRT[DIRS.indexOf(x)]}</button>`).join(''); $('#dh').textContent = ddirs.length ? "Con otro viento la app te avisa." : "Nada seleccionado significa: la dirección da igual."; }
$('#dw').onclick = e => { const b = e.target.closest('[data-w8]'); if (!b) return; const x = b.dataset.w8; ddirs = ddirs.includes(x) ? ddirs.filter(y => y !== x) : DIRS.filter(y => y === x || ddirs.includes(y)); showDirs(); $(`[data-w8="${x}"]`).focus({ preventScroll: true }); };
function setDraft(p, name, move) {
  const k = (store.get('places') || []).find(x => samePlace(x, p)), near = draft && Math.hypot(draft.lat - p.lat, (draft.lon - p.lon) * .65) < .02; // Markierung nur zurechtgeschoben: Richtungen behalten
  ddirs = p.dirs || (k && k.dirs) || (near ? ddirs : []); showDirs(); $('#pu').textContent = !fresh && samePlace(p, place) ? "Guardar" : "Usar este lugar";
  draft = { lat: p.lat, lon: p.lon }; $('#dn').value = name || ''; $('#dc').textContent = fmt(draft); $('#pu').disabled = false;
  if (pin) { pin.setLatLng([p.lat, p.lon]); if (!map.hasLayer(pin)) pin.addTo(map); } if (map && move) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 12));
  if (!name) { const d = draft; $('#dn').placeholder = "Buscando nombre …"; nameOf(p).then(n => { if (draft !== d) return; $('#dn').placeholder = "Mi marcador"; if (!$('#dn').value) $('#dn').value = n; }); }
}
function openPick(msg) {
  $('#pick').showModal(); $('#sr').innerHTML = ''; $('#sq').value = ''; $('#pm').textContent = msg || '';
  if (!map && window.L) {
    map = L.map('map', { zoomControl: false }).setView([place.lat, place.lon], 12);
    L.control.zoom({ position: 'topright', zoomInTitle: "Acercar", zoomOutTitle: "Alejar" }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: "© colaboradores de OpenStreetMap" }).addTo(map); map.attributionControl.setPrefix('');
    pin = L.marker([place.lat, place.lon], { draggable: true, alt: "Marcador", icon: L.divIcon({ className: 'pin', iconSize: [40, 48], iconAnchor: [20, 46], html: '<svg viewBox="0 0 40 48"><path d="M20 46C8 31 4 25 4 18a16 16 0 0 1 32 0c0 7-4 13-16 28z" fill="#c22f25" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="18" r="6" fill="#fff"/></svg>' }) }).addTo(map);
    map.on('click', e => { const w = e.latlng.wrap(); setDraft({ lat: w.lat, lon: w.lng }); }); pin.on('dragend', () => { const w = pin.getLatLng().wrap(); setDraft({ lat: w.lat, lon: w.lng }); });
  }
  if (map) { map.invalidateSize(); if (fresh) { map.setView([49.6, 11.5], 5); pin.remove(); } else map.setView([place.lat, place.lon], 12); }
  draft = null; ddirs = []; showDirs();
  if (fresh) { $('#pu').textContent = "Usar este lugar"; $('#dn').value = ''; $('#dn').placeholder = "Nombre del lugar"; $('#dc').textContent = "ninguno"; $('#pu').disabled = true; $('#pm').textContent = msg || ''; $('#ps').hidden = false; } else { $('#ps').hidden = true; setDraft(place, place.name); }
  edit = false; gone = null; overview(); places(); $('#pick').scrollTop = 0;
}
let seek = null; // laufende Standortsuche: die Markierung zu Beginn
function seeking(on) { $('#lo').disabled = on; $('#lo span').textContent = on ? "Buscando ubicación …" : "Usar ubicación actual"; }
window.onLocate = (lat, lon, acc, err) => {
  const s = seek; seek = null; seeking(false); if (!s || !$('#pick').open || draft !== s.draft) return; // inzwischen anders entschieden
  if (err) { $('#pm').textContent = { nein: "La app no puede ver la ubicación. Puedes permitirlo en los ajustes del móvil: Aplicaciones, Flugwetter, Permisos, Ubicación.", aus: "La ubicación está desactivada en el móvil. Actívala y toca de nuevo." }[err] || "Ubicación no encontrada. Inténtalo al aire libre o toca el mapa."; return; }
  setDraft({ lat, lon }, '', true); $('#sr').innerHTML = ''; if (acc > 500) $('#pm').textContent = `Encontrada solo de forma aproximada (unos ${acc < 1000 ? acc + ' m' : de(acc / 1000) + ' km'}). Ajusta el marcador si hace falta.`;
};
$('#lo').hidden = !(native && native.locate);
$('#lo').onclick = () => { seek = { draft }; seeking(true); $('#pm').textContent = ''; native.locate(); };
async function search(q) {
  q = q.trim(); if (!q) return; $('#pm').textContent = '';
  const c = parseCoords(q); if (c) { setDraft(c, '', true); $('#sr').innerHTML = ''; return; }
  if (/https?:\/\//.test(q)) { fromLink(q); return; }
  try {
    const j = JSON.parse(await net(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=${LANG}&name=${encodeURIComponent(q)}`)), a = j.results || [];
    $('#sr').innerHTML = a.map((x, i) => `<button data-s="${i}"><b>${esc(x.name)}</b><small>${esc([x.admin3 || x.admin2, x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('');
    $('#sr').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; const x = a[b.dataset.s]; $('#sr').innerHTML = ''; $('#sq').blur(); setDraft({ lat: x.latitude, lon: x.longitude }, x.name, true); };
    if (!a.length) $('#pm').textContent = "No se ha encontrado el lugar. Toca el mapa.";
  } catch (e) { $('#pm').textContent = "La búsqueda no ha funcionado (" + e.message + ').'; }
}
async function fromLink(text) { // geteilter Text aus Google Maps
  const url = (/https?:\/\/\S+/.exec(text) || [])[0], first = text.split('\n')[0].replace(/https?:\/\/\S+/, '').trim();
  let c = parseCoords(url || text) || parseCoords(first);
  if (!c && url && native) { const id = ++seq; try { c = parseCoords(await new Promise((a, b) => { pend[id] = [a, b]; native.resolve(id, url); })); } catch { } }
  if (c) { const n = /^(abgelegte|gesetzte|dropped|markierung)/i.test(first) || parseCoords(first) ? '' : first; if ($('#pick').open) { setDraft(c, n, true); return; } usePlace({ ...c, name: n || await nameOf(c) }); return; }
  if (!$('#pick').open) openPick(); $('#pm').textContent = "El enlace compartido no contenía coordenadas. Busca el lugar arriba o toca el mapa."; if (first) $('#sq').value = first;
}
function takeShared() { const t = native && native.takeShared ? native.takeShared() : ''; if (!t) return false; const c = parseCoords(t); render(''); if (c && !/https?:/.test(t)) nameOf(c).then(n => usePlace({ ...c, name: n })); else fromLink(t); return true; }
$('#pb').onclick = () => openPick(); $('#px').onclick = () => $('#pick').close();
$('#sf').onsubmit = e => { e.preventDefault(); search($('#sq').value); };
$('#pu').onclick = () => { $('#pick').close(); usePlace({ ...draft, dirs: ddirs, name: $('#dn').value }); };
$('#gm').onclick = () => { const u = !draft ? 'https://www.google.com/maps' : `https://www.google.com/maps/search/?api=1&query=${f5(draft.lat)}%2C${f5(draft.lon)}`; native ? native.open(u) : window.open(u, '_blank', 'noopener'); };

LIM = store.get('lim') || DEFAULT_LIM; VA = store.get('va') || 38; VS = vsOf(store.get('vs')); setRef(store.get('ref')); setUse(store.get('use')); raw = store.get('raw'); place = store.get('place');
fresh = !place; place = place || HOME;
if (raw && !samePlace(raw.loc || HOME, place)) raw = null;
setPlace(place.lat, place.lon, raw && raw.tz); limForm(); showPlace(); showNote(); render(''); if (!takeShared()) load();
