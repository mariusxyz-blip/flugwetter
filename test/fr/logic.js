// Bewertungslogik
// Zeiten: "naive" Ortszeit am gewählten Platz als UTC-Millisekunden, damit nichts von der Zeitzone des Handys abhängt.
const H = 3600e3, MIN = 60e3, HOME = { lat: 49.0094, lon: 8.4044, name: 'Karlsruhe Zentrum' };
let LAT = HOME.lat, LON = HOME.lon, TZ = 'Europe/Berlin';
function setPlace(lat, lon, tz) { LAT = lat; LON = lon; if (tz) TZ = tz; }
const REF0 = 467, REFS = [150, 300, REF0, 700, 1000, 1500]; // wählbare Flughöhe, m über Grund; Höhenwind zählt bis dorthin
let REF = REF0;
// Anzeige-Einheiten. Gerechnet und gespeichert wird immer in km/h und Metern; "km/h" in Texten ersetzt ul() durch die gewählte Einheit
const WUS = { kmh: ['km/h', 1], kn: ['kn', 1 / 1.852] }, KOMMA = typeof LANG === 'undefined' || LANG !== 'en' ? ',' : '.';
let WU = 'kmh', HU = 'm';
function setUnits(u) { WU = u === 'air' ? 'kn' : 'kmh'; HU = u === 'air' ? 'ft' : 'm'; } // air: Knoten und Fuß
const wv = v => v == null ? '–' : String(Math.round(v * WUS[WU][1]) + 0), // Wind
  wl = v => String(Math.round(v * WUS[WU][1] * 10) / 10).replace('.', KOMMA), // Grenzwert, eine Nachkommastelle wenn nötig
  hn = m => HU === 'm' ? m : Math.abs(m) < 1000 ? Math.round(m * .328084) * 10 : Math.round(m * 3.28084 / 50) * 50, hgt = m => `${hn(m)} ${HU}`, // Höhe
  ul = s => WU === 'kmh' ? s : s.replace(/km\/h/g, WUS[WU][0]);
function setRef(v) { REF = REFS.includes(v) ? v : REF0; }
const DEFAULT_LIM = { ground: [12, 15], gust: [17, 20], spread: [8, 10], alt: [20, 25] };
const base = days => `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=auto&forecast_days=${days}&wind_speed_unit=kmh`;
const PL = [1000, 975, 950, 925, 900, 850, 800, 700, 600];
// core: Grundeinstellung, welche Modelle für die Ampel zählen; wählbar über setUse
const MODELS = {
  icon_seamless: { name: 'ICON (D2/EU)', by: 'DWD', core: true },
  ecmwf_ifs025: { name: 'ECMWF IFS', by: "Europe", core: true },
  meteofrance_seamless: { name: 'AROME/ARPEGE', by: 'Météo-France', core: true },
  gfs_seamless: { name: 'GFS', by: "États-Unis", core: true },
  ukmo_seamless: { name: 'UKMO', by: "Royaume-Uni", core: false },
};
const USE0 = Object.keys(MODELS).filter(m => MODELS[m].core);
let USE = USE0; // gewählte Modelle; 'mos' zählt die Punktprognose beim Bodenwind mit
function setUse(a) { const u = (Array.isArray(a) ? a : USE0).filter(m => MODELS[m] || m === 'mos'); USE = u.some(m => MODELS[m]) ? u : USE0; }
const median = a => { const v = a.filter(x => x != null).sort((x, y) => x - y), n = v.length; return n ? (v[(n - 1) >> 1] + v[n >> 1]) / 2 : null; };
const V_SURF = ['wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m'];
const V_PL = PL.flatMap(l => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]);
const V_ICON = ['wind_speed_80m', 'wind_speed_120m', 'wind_speed_180m', 'wind_direction_80m', 'wind_direction_120m', 'wind_direction_180m',
  'precipitation', 'precipitation_probability', 'weather_code', 'cape', 'temperature_2m', 'dew_point_2m', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'pressure_msl', 'freezing_level_height'];
const V_TH = ['boundary_layer_height', 'sensible_heat_flux', 'latent_heat_flux']; // Thermik, liefert nur GFS vollständig
const V_TZ = PL.map(l => `temperature_${l}hPa`); // Temperatur in der Höhe, ICON
const VIS = ['ukmo_seamless', 'gfs_seamless']; // ICON liefert keine Sichtweite
function modelUrl(m, days = 6) {
  return `${base(days)}&models=${m}&hourly=${[...V_SURF, ...V_PL, ...(m === 'icon_seamless' ? [...V_ICON, ...V_TZ] : []), ...(m === 'gfs_seamless' ? V_TH : []), ...(VIS.includes(m) ? ['visibility'] : [])].join(',')}`;
}

// MOSMIX: Punktprognose des DWD, statistisch an Messungen der Station angepasst; als JSON über Bright Sky
const MOS = 'https://api.brightsky.dev';
const mosSources = () => `${MOS}/sources?lat=${LAT.toFixed(2)}&lon=${LON.toFixed(2)}&max_dist=30000`;
const mosUrl = (id, ms) => { const d = k => new Date(ms + k * 864e5).toISOString().slice(0, 10); return `${MOS}/weather?source_id=${id}&date=${d(-1)}&last_date=${d(7)}&units=dwd`; };
function mosPick(list, elev, ms) { // nächste aktuelle Station in ähnlicher Höhe
  const ok = (list || []).filter(s => s.observation_type === 'forecast' && s.wmo_station_id && Date.parse(s.last_record) > ms + 2 * 864e5 && Math.abs(s.height - elev) <= 150).sort((a, b) => a.distance - b.distance)[0];
  return ok ? { src: ok.id, id: ok.wmo_station_id, name: ok.station_name.toLowerCase().replace(/(^|[\s/.(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()), km: ok.distance / 1000 } : null;
}
function mosRows(list, src) { // Einheiten "dwd": km/h, m, %
  const out = {};
  for (const w of list) if (w.source_id === src) out[toLocal(Date.parse(w.timestamp))] = { g: w.wind_speed, gu: w.wind_gust_speed, dir: w.wind_direction, vis: w.visibility, cloud: w.cloud_cover, pp: w.precipitation_probability };
  return out;
}

// Messwert der nächsten DWD-Station mit Wind und amtliche Warnungen, beides über Bright Sky
const curUrl = () => `${MOS}/current_weather?lat=${LAT.toFixed(2)}&lon=${LON.toFixed(2)}&max_dist=30000`, alertUrl = () => `${MOS}/alerts?lat=${LAT.toFixed(2)}&lon=${LON.toFixed(2)}`;
function nowPick(j, elev) { // null: keine Station mit Winddaten in vergleichbarer Höhe
  const w = j && j.weather; if (!w || w.wind_speed_10 == null) return null;
  const id = (w.fallback_source_ids || {}).wind_speed_10 || w.source_id, s = (j.sources || []).find(x => x.id === id); if (!s) return null;
  const at = Date.parse(w.timestamp), dz = Math.round(s.height - elev); if (!at || Math.abs(dz) > 300) return null;
  const gu = [w.wind_gust_speed_10, w.wind_gust_speed_30, w.wind_gust_speed_60].filter(x => x != null);
  return { at, g: w.wind_speed_10, gu: gu.length ? Math.max(...gu) : null, d: w.wind_direction_10, name: String(s.station_name || 'Station'), km: s.distance / 1000, dz };
}
const DWL = typeof LANG === 'undefined' || LANG === 'de' ? 'de' : 'en'; // der DWD warnt auf Deutsch und Englisch
const SEV = { minor: 0, moderate: 1, severe: 2, extreme: 2 };
const alertPick = j => { if (!j || !Array.isArray(j.alerts)) throw Error("Réponse inutilisable"); return j.alerts.filter(a => a.category !== 'health').map(a => ({ e: String(a['event_' + DWL] || a.event_de || "alerte météo"), t: String(a['description_' + DWL] || a.description_de || '').slice(0, 500), s: SEV[a.severity] ?? 1, a: Date.parse(a.onset || a.effective), b: a.expires ? Date.parse(a.expires) : null })).sort((x, y) => y.s - x.s || x.a - y.a); };
// Vergleich Messung und ICON für jetzt: 1 stärker, -1 schwächer, 0 passt, null nicht vergleichbar
function nowCheck(m, raw, ms) {
  const h = raw.models.icon_seamless.hourly, t = toLocal(ms), k = h.time.findIndex(x => parseT(x) === Math.floor(t / H) * H); if (k < 0 || Math.abs(m.dz) > 150) return null;
  const a = at(h, 'wind_speed_10m', k), b = at(h, 'wind_speed_10m', k + 1) ?? a, gs = [at(h, 'wind_gusts_10m', k), at(h, 'wind_gusts_10m', k + 1)].filter(x => x != null); if (a == null || !gs.length) return null;
  const g = a + (b - a) * (t % H) / H, gu = Math.max(...gs), hi = m.g - g >= 8 || (m.gu != null && m.gu - gu >= 10), lo = g - m.g >= 8 || (m.gu != null && gu - m.gu >= 10);
  return { g, gu, c: hi ? 1 : lo ? -1 : 0 };
}
// Scherwind: starke Zunahme oder Drehung vom Boden bis 300 m
function shear(h, i, elev, g) {
  const d0 = at(h, 'wind_direction_10m', i); let best = null;
  for (const z of [80, 120, 150, 200, 300]) { const w = profile(h, i, elev, z); if (!w) continue; const up = w.v - g; if (up >= (z <= 150 ? 15 : 20) && (!best || up > best.v - g + 2)) best = { z, v: w.v }; }
  if (best) return best;
  const w = profile(h, i, elev, 150), turn = w && w.d != null && d0 != null ? Math.abs((w.d - d0 + 540) % 360 - 180) : 0;
  return turn >= 60 && g >= 8 && w.v >= 8 ? { z: 150, v: w.v, from: d0, to: w.d } : null;
}

const parseT = s => Date.parse(s + (s.length === 16 ? ':00Z' : 'Z'));
function toLocal(ms) { // echte UTC-ms -> naive Berliner Zeit
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms)) p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}
const dayStart = t => Math.floor(t / 864e5) * 864e5;
const hr = t => new Date(t).getUTCHours();
const hm = t => new Date(t).toISOString().slice(11, 16);

function sun(day, alt) { // NOAA-Näherung, liefert [morgens, abends]
  const rad = Math.PI / 180, calc = sign => {
    let t = 12;
    for (let i = 0; i < 3; i++) {
      const n = (day + t * H - Date.UTC(2000, 0, 1, 12)) / 864e5;
      const L = ((280.460 + 0.9856474 * n) % 360) * rad, g = ((357.528 + 0.9856003 * n) % 360) * rad;
      const lam = L + (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad, eps = (23.439 - 4e-7 * n) * rad;
      const dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
      const eot = ((((L - ra) / rad + 180) % 360) + 360) % 360 - 180;
      const c = (Math.sin(alt * rad) - Math.sin(LAT * rad) * Math.sin(dec)) / (Math.cos(LAT * rad) * Math.cos(dec));
      t = 12 - LON / 15 - eot / 15 + sign * Math.acos(Math.max(-1, Math.min(1, c))) / rad / 15;
    }
    return toLocal(day + t * H + 30e3);
  };
  return [calc(-1), calc(1)];
}

// Typisches Steigen in m/s (konvektive Geschwindigkeit w*, Deardorff) aus Wärmefluss am Boden (W/m²) und Höhe der Mischungsschicht (m)
const TH = [0.8, 1.4, 2]; // ab hier leichte, mäßige, starke Thermik
function lift(sens, lat, top, t) {
  if (sens == null || top == null) return null;
  const f = sens + 0.07 * Math.max(0, lat || 0);
  return f <= 0 ? 0 : Math.cbrt(9.81 / (273 + (t ?? 15)) * f / 1200 * top);
}
const thL = w => TH.filter(x => w >= x).length;
const POS = {}, pos = k => POS[k] ??= /^(wind_|precip|cape|visib|cloud|weather_code)/.test(k); // Werte, die nie negativ sind
const at = (h, k, i) => { const v = h[k] ? h[k][i] : null; return typeof v === 'number' && isFinite(v) && !(v < 0 && pos(k)) ? v : null; }; // Unbrauchbares gilt als fehlend, nie als 0
function interp(pts, z) { // Windvektor linear zwischen zwei Höhen
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    if (a.z <= z && z <= b.z && b.z > a.z) {
      const f = (z - a.z) / (b.z - a.z), r = Math.PI / 180;
      const v = a.v + (b.v - a.v) * f;
      if (a.d == null || b.d == null) return { v, d: a.d ?? b.d };
      const x = (1 - f) * a.v * Math.sin(a.d * r) + f * b.v * Math.sin(b.d * r), y = (1 - f) * a.v * Math.cos(a.d * r) + f * b.v * Math.cos(b.d * r);
      return { v, d: (Math.atan2(x, y) / r + 360) % 360 };
    }
  }
  return null;
}
function plPoints(h, i) {
  return PL.map(l => ({ z: at(h, `geopotential_height_${l}hPa`, i), v: at(h, `wind_speed_${l}hPa`, i), d: at(h, `wind_direction_${l}hPa`, i) }))
    .filter(p => p.z != null && p.v != null).sort((a, b) => a.z - b.z);
}
function windRef(h, i, elev, z = REF) { // Druckflächen im Boden weglassen, unten mit dem 10-m-Wind abschließen
  const g = at(h, 'wind_speed_10m', i), up = plPoints(h, i).filter(p => p.z > elev + 20);
  return interp(g == null ? up : [{ z: elev + 10, v: g, d: at(h, 'wind_direction_10m', i) }, ...up], elev + z);
}
function profile(h, i, elev, agl) { // ICON: bodennahe Stufen + Druckflächen, Höhe über Grund
  const near = [10, 80, 120, 180].map(z => ({ z, v: at(h, `wind_speed_${z}m`, i), d: at(h, `wind_direction_${z}m`, i) })).filter(p => p.v != null);
  const top = near.length ? near[near.length - 1].z : 0;
  return interp([...near, ...plPoints(h, i).map(p => ({ ...p, z: p.z - elev })).filter(p => p.z > top + 20)], agl);
}

// Temperatur über Grund aus 2 m und den Druckflächen. Die 80- bis 180-m-Werte bleiben weg, sie stammen am Ende der Vorhersage aus einem anderen Modell
function tempAt(h, i, elev, agl) {
  const t0 = at(h, 'temperature_2m', i), P = PL.map(l => ({ z: at(h, `geopotential_height_${l}hPa`, i), t: at(h, `temperature_${l}hPa`, i) })).filter(p => p.z != null && p.t != null).map(p => ({ z: p.z - elev, t: p.t })).filter(p => p.z > 50).sort((a, b) => a.z - b.z);
  if (t0 == null || !P.length) return null; if (agl <= 2) return t0;
  for (let k = 0, a = { z: 2, t: t0 }; k < P.length; a = P[k++]) if (agl <= P[k].z) return a.t + (P[k].t - a.t) * (agl - a.z) / (P[k].z - a.z);
  return null;
}
// Inversion: zusammenhängender Bereich, in dem es nach oben um mindestens 1 Grad wärmer wird. rows: [Höhe, Grad] von unten nach oben
function inversion(rows) {
  let best = null, a = null;
  for (const [k, [z, t]] of rows.entries()) { if (t == null) { a = null; continue; } if (!a || !(t > rows[k - 1][1])) a = { z, t }; if (t - a.t >= 1 && (!best || t - a.t > best.dt)) best = { from: a.z, to: z, dt: t - a.t }; }
  return best;
}

// raw: { models: {id: Open-Meteo-Antwort}, mos }
function evaluate(raw, now, LIM = DEFAULT_LIM) {
  const lvl = (v, k) => v <= LIM[k][0] ? 0 : v <= LIM[k][1] ? 1 : 2;
  const icon = raw.models.icon_seamless, h = icon.hourly, elev = icon.elevation ?? 140, today = dayStart(now);
  const idx = {};
  for (const m in raw.models) idx[m] = new Map(raw.models[m].hourly.time.map((t, i) => [parseT(t), i]));

  function rowAt(T, i) {
    const gi = at(h, 'wind_speed_10m', i), gui = at(h, 'wind_gusts_10m', i), mos = raw.mos && raw.mos.rows[T] || null;
    if (gi == null || gui == null) return null;
    const sel = USE.filter(m => raw.models[m]).map(m => [raw.models[m].hourly, idx[m].get(T)]).filter(x => x[1] != null), ic = USE.includes('icon_seamless');
    // Bodenwind: ICON, wenn gewählt, sonst Mittelwert der gewählten Modelle; MOSMIX zählt nur, wenn es mehr Wind erwartet
    let g = ic ? gi : median(sel.map(([x, j]) => at(x, 'wind_speed_10m', j))), gu = ic ? gui : median(sel.map(([x, j]) => at(x, 'wind_gusts_10m', j)));
    if (g == null) return null;
    if (gu == null) gu = Math.max(g, gui); // Modell ohne Böen: ICON
    if (mos && USE.includes('mos')) { g = Math.max(g, mos.g ?? 0); gu = Math.max(gu, mos.gu ?? 0, g); }
    const src = {};
    for (const m in raw.models) {
      const j = idx[m].get(T), w = j == null ? null : windRef(raw.models[m].hourly, j, elev);
      if (w) src[m] = w.v;
    }
    const all = USE.filter(m => src[m] != null).map(m => src[m]), ref = median(all);
    if (ref == null) return null;
    const alt = !ic ? Math.max(ref, ...[150, 300, 500, 700, 1000, 1250].filter(z => z < REF).map(z => median(sel.map(([x, j]) => (windRef(x, j, elev, z) || {}).v)) ?? 0)) : Math.max(ref, ...[80, 120, 180].filter(z => z <= REF).map(z => at(h, `wind_speed_${z}m`, i) ?? 0),
      ...[300, 500, 700, 1000, 1250].filter(z => z < REF).map(z => (profile(h, i, elev, z) || { v: 0 }).v)); // stärkster Wind auf dem Weg nach oben
    const pr0 = at(h, 'precipitation', i), pp0 = at(h, 'precipitation_probability', i), code0 = at(h, 'weather_code', i), cap = at(h, 'cape', i), pr = pr0 || 0, pp = pp0 || 0, code = code0 || 0, cape = cap || 0;
    const vis = VIS.map(m => { const j = raw.models[m] && idx[m].get(T); return j == null ? null : at(raw.models[m].hourly, 'visibility', j); }).find(x => x != null) ?? null, t2 = at(h, 'temperature_2m', i), td = at(h, 'dew_point_2m', i), low = at(h, 'cloud_cover_low', i);
    const base = t2 != null && td != null ? Math.max(0, 125 * (t2 - td)) : null;
    const gf = raw.models.gfs_seamless, gj = gf ? idx.gfs_seamless.get(T) : null, gv = k => gj == null ? null : at(gf.hourly, k, gj);
    const top = gv('boundary_layer_height'), th = lift(gv('sensible_heat_flux'), gv('latent_heat_flux'), top, t2);
    const probs = {};
    for (const [k, v] of [['alt', alt], ['gust', gu], ['spread', gu - g], ['ground', g]]) if (lvl(v, k)) probs[k] = [lvl(v, k), v];
    if (pr > 0.1 || pp >= 30) probs.rain = [pr > 0.1 || pp >= 60 ? 2 : 1, pp];
    if (code >= 95 || cape > 200) probs.storm = [code >= 95 || cape > 500 ? 2 : 1, cape];
    if (pr0 == null && !probs.rain) probs.norain = [1, null]; // fehlende Werte: höchstens Vielleicht
    if ((code0 == null || cap == null) && !probs.storm) probs.nostorm = [1, null];
    if (ic && !probs.gust) { // ICON ruhig, aber mindestens zwei und die Hälfte der anderen Modelle melden zu starke Böen
      const o = USE.filter(m => m !== 'icon_seamless' && raw.models[m]).map(m => [raw.models[m].hourly, idx[m].get(T)]).filter(x => x[1] != null).map(([x, j]) => at(x, 'wind_gusts_10m', j)).filter(x => x != null), up = o.filter(x => lvl(x, 'gust') === 2);
      if (up.length >= 2 && up.length * 2 >= o.length) probs.gdis = [1, Math.max(...up)];
    }
    if (thL(th || 0) === 3) probs.therm = [1, th];
    // Zusatz gegenüber der Mail: Nebel/Sicht und tiefe Wolken
    const fog = code === 45 || code === 48;
    if (fog || (vis != null && vis < 3000)) probs.vis = [fog || vis < 1500 ? 2 : 1, vis];
    if (low != null && low >= 60 && base != null && base < 200) probs.cloud = [1, base];
    return { T, i, g, gu, gi, gui, alt, pr, pp: pp0, code, cape, cap, vis, t2, td, low, base, dir: at(h, 'wind_direction_10m', i), cloud: at(h, 'cloud_cover', i), mid: at(h, 'cloud_cover_mid', i), high: at(h, 'cloud_cover_high', i),
      qnh: at(h, 'pressure_msl', i), frz: at(h, 'freezing_level_height', i), th, top, src, mos, probs, sh: shear(h, i, elev, gi),
      L: Math.max(0, ...Object.values(probs).map(p => p[0])), lo: all.length ? Math.min(...all) : alt, hi: all.length ? Math.max(...all) : alt };
  }
  function windows(rows, ok, start, end) {
    const out = []; let cur = null;
    for (const r of [...rows, null]) {
      const good = r && r.L <= ok;
      if (good && cur && r.T - cur[1] === H) { cur[1] = r.T; continue; }
      if (cur) {
        const a = Math.max(cur[0], start), b = Math.min(cur[1] + H, end);
        if (b - a >= 2 * H || (cur[1] + H > end && b - a >= H)) out.push([a, b]);
      }
      cur = good ? [r.T, r.T] : null;
    }
    return out;
  }
  const score = r => Math.max(r.alt / LIM.alt[0], r.gu / LIM.gust[0], (r.gu - r.g) / LIM.spread[0], r.g / LIM.ground[0], (r.pp || 0) / 30, (r.th || 0) / 1.4);

  const days = [];
  for (let k = 0; k < 6; k++) {
    const day = today + k * 864e5, [rise, sset] = sun(day, -0.833), [dawn, civil] = sun(day, -6);
    let start = rise - 30 * MIN; const end = sset + 30 * MIN;
    const inDay = T => dayStart(T) === day && T + 30 * MIN >= start && T < end - 10 * MIN;
    const all = [];
    h.time.forEach((t, i) => { const T = parseT(t); if (inDay(T)) { const r = rowAt(T, i); if (r) all.push(r); } });
    // Einzelurteil je Modell: nur Wind, ganzer Tag
    const models = Object.keys(MODELS).filter(m => raw.models[m]).map(m => {
      const mh = raw.models[m].hourly, rr = [];
      mh.time.forEach((t, i) => {
        const T = parseT(t); if (!inDay(T) || (k === 0 && T + H <= now)) return;
        const g = at(mh, 'wind_speed_10m', i), gu = at(mh, 'wind_gusts_10m', i), w = windRef(mh, i, elev);
        if (g == null || !w) return;
        rr.push({ T, g, gu, alt: w.v, L: Math.max(lvl(g, 'ground'), lvl(w.v, 'alt'), gu == null ? 0 : Math.max(lvl(gu, 'gust'), lvl(gu - g, 'spread'))) });
      });
      if (!rr.length) return { m, v: '?' };
      const s0 = k === 0 ? Math.max(start, now) : start, w0 = windows(rr, 0, s0, end), w1 = windows(rr, 1, s0, end);
      const gs = rr.filter(r => r.gu != null).map(r => r.gu), rng = a => a.length ? [Math.min(...a), Math.max(...a)] : null;
      return { m, v: w0.length ? 'JA' : w1.length ? 'VIELLEICHT' : 'NEIN', wins: w0.length ? w0 : w1, g: rng(rr.map(r => r.g)), gu: rng(gs), alt: rng(rr.map(r => r.alt)) };
    });
    if (k === 0) start = Math.max(start, now);
    let rows = all.filter(r => r.T + H > start), v, wins = [];
    const good = windows(rows, 0, start, end), maybe = windows(rows, 1, start, end);
    if (k === 0 && end - start < H) { v = 'VORBEI'; rows = all; }
    else if (all.length < 6) v = '?';
    else if (good.length) { v = 'JA'; wins = good; }
    else if (maybe.length) { v = 'VIELLEICHT'; wins = maybe; }
    else v = 'NEIN';
    const fl = rows.filter(r => wins.some(([a, b]) => r.T + H > a && r.T < b)), green = fl.filter(r => !r.L).map(score), ms = green.length ? Math.min(...green) : 9;
    for (const r of rows) r.tier = r.L === 2 ? 'no' : !fl.includes(r) ? 'short' : r.L === 1 ? 'marg' : score(r) <= Math.max(0.7, ms + 0.1) ? 'best' : 'mid';
    for (const r of rows) r.show = r.tier === 'short' && r.L === 1 && maybe.some(([a, b]) => r.T + H > a && r.T < b) ? 'marg' : r.tier; // nur Anzeige: grenzwertig neben dem grünen Fenster, kein zu kurzes Fenster
    days.push({ k, day, v, wins, rows, rise, sset, dawn, civil, end, models, elev, unsure: fl.some(r => r.hi - r.lo >= 8),
      sure: k <= 2 ? '' : k === 3 ? "une tendance" : "une tendance approximative" });
  }
  return days;
}
function spans(ts) {
  const out = [];
  for (const t of ts) { const x = hr(t), l = out[out.length - 1]; if (l && x === l[1] + 1) l[1] = x; else out.push([x, x]); }
  return out.map(([a, b]) => `${a}–${b + 1}`).join(', ') + " h";
}
const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'], DIRT = "N NE E SE S SO O NO".split(' '), dirK = d => DIRS[Math.round(d / 45) % 8], dirN = d => d == null ? '' : DIRT[Math.round(d / 45) % 8]; // DIRS wird gespeichert, DIRT angezeigt
// Hin und zurück: V eigenes Tempo, W Wind, t Flugzeit in Stunden. r(x): Entfernung im Winkel x zum Wind; tail/head: Stunden bis zum Umkehren, wenn es zuerst mit oder gegen den Wind geht.
// lo: schwächster Wind. Gegen den Wind zählt er, denn lässt der Wind nach, fehlt auf dem Heimweg der Rückenwind
const reach = (V, W, t, lo = 0) => W >= V ? null : { r: x => t * (V * V - W * W) / (2 * Math.sqrt(V * V - (W * Math.sin(x)) ** 2)), tail: t * (V - W) / (2 * V), head: t * (V + Math.min(W, Math.max(0, lo))) / (2 * V) };
// ---- Flug zu einem Ziel und zurück
const RAD = Math.PI / 180, ZH = [150, 200, 300, 400, 500, 600, 800, 1000, 1250, 1500], CLIMB = 5400, EXTRA = 1.1; // m je Stunde (1,5 m/s); 10 % Zuschlag für Kurven und Umwege
const distKm = (a, b) => 12742 * Math.asin(Math.min(1, Math.sqrt(Math.sin((b.lat - a.lat) * RAD / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin((b.lon - a.lon) * RAD / 2) ** 2)));
const course = (a, b) => (Math.atan2(Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD), Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD)) / RAD + 360) % 360;
function mixW(a, b, f) { // Windvektor zwischen zwei Orten
  if (!a || !b) return null; if (a.d == null || b.d == null) return { v: Math.max(a.v, b.v), d: null };
  const x = (1 - f) * a.v * Math.sin(a.d * RAD) + f * b.v * Math.sin(b.d * RAD), y = (1 - f) * a.v * Math.cos(a.d * RAD) + f * b.v * Math.cos(b.d * RAD); return { v: Math.hypot(x, y), d: (Math.atan2(x, y) / RAD + 360) % 360 };
}
// Tempo über Grund auf Kurs c mit Vorhaltewinkel. Ohne Windrichtung gilt voller Gegenwind
function overG(V, w, c) { if (w.d == null) return V - w.v; const a = (w.d - c) * RAD, q = w.v * Math.sin(a); return Math.abs(q) >= V ? 0 : Math.sqrt(V * V - q * q) - w.v * Math.cos(a); }
// Ein Abschnitt in kleinen Schritten, samt Steigen auf die Höhe z. g: km, crs, wind(Anteil der Strecke, Stunden seit Start, Höhe). null: keine Winddaten, t null: nicht machbar
function leg(o, g, t0, z, h0) {
  const n = 40, ds = g.km / n; let t = 0, h = h0, mx = 0;
  for (let i = 0; i < n; i++) {
    const w = g.wind((i + .5) / n, t0 + t, Math.max(10, h)); if (!w) return null;
    const v = overG(o.V, w, g.crs); mx = Math.max(mx, w.v); if (!(v >= 10)) return { z, t: null, mx };
    const dt = ds / v * EXTRA; t += dt; h += Math.sign(z - h) * Math.min(Math.abs(z - h), CLIMB * dt);
  }
  return { z, t: mx > o.lim[1] ? null : t, mx, climb: Math.max(0, z - h0) / CLIMB };
}
// Ganze Route. o: V, lo, hi, lim, legs[{km, crs, wind, land, stop}] (land: am Ende landen, stop: Pause in Stunden).
// Beste Höhe je Abschnitt: am schnellsten, bei weniger als einer Minute Unterschied die niedrigere. bad: Abschnitt, der nicht geht
function route(o) {
  const L = ZH.filter(z => z >= o.lo && z <= o.hi), legs = []; let t = 0, h = 0, air = 0, u = 0, uh = 0, ua = 0;
  for (const [i, g] of o.legs.entries()) {
    const list = L.map(z => leg(o, g, t, z, h)); if (list.some(x => !x)) return null;
    const ok = list.filter(x => x.t != null && (x.z === o.lo || x.climb <= x.t / 2)), m = Math.min(...ok.map(x => x.t)), best = ok.find(x => x.t <= m + 1 / 60) || null;
    legs.push({ list, best, t0: t }); if (!best) return { legs, bad: i };
    const stop = g.land ? g.stop : 0; air += best.t; t += best.t; legs[i].t1 = t; t += stop; legs[i].off = t; h = g.land ? 0 : best.z;
    if (u != null) { const x = leg(o, g, u, o.lo, uh); if (x && x.t != null) { ua += x.t; u += x.t + stop; uh = g.land ? 0 : o.lo; } else u = null; } // Vergleich: alles auf Mindesthöhe
  }
  return { legs, air, all: t, save: u == null ? null : ua - air };
}
// Spätester Punkt, von dem es noch direkt nach Hause reicht: mit Reserve, vor dem Dunkelwerden und bei erlaubtem Wind.
// o: V, lo, lim, legs und x wie bei route, fuel[i] Liter zu Beginn des Abschnitts, use, res, end (Stunden seit Start), pos(i, f) → {km, crs} nach Hause, hw(h, z) Wind zu Hause
function turnBack(o) {
  let km = 0, last = null; const n = 20;
  for (const [i, l] of o.x.legs.entries()) {
    const g = o.legs[i], h0 = i && !o.legs[i - 1].land ? o.x.legs[i - 1].best.z : 0;
    for (let k = 0; k <= n; k++) {
      const f = k / n, t = l.t0 + l.best.t * f, p = o.pos(i, f), b = p.km < .5 ? { t: 0 } : leg(o, { ...p, wind: (q, h, z) => mixW(g.wind(f, h, z), o.hw(h, z), q) }, t, o.lo, k ? l.best.z : h0); if (!b) return null;
      const why = b.t == null ? 'wind' : !(o.fuel[i] - (l.best.t * f + b.t) * o.use >= o.res - 1e-9) ? 'fuel' : t + b.t > o.end ? 'dark' : ''; // warum es ab hier nicht mehr reicht
      if (why) return { all: false, why, ...last };
      last = { i, f, t, km: km + g.km * f };
    }
    km += g.km;
  }
  return { all: true };
}
const inWin = d => d.wins.length ? d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)) : [];
// Stunden, in denen der Wind nicht zum Platz passt. dirs: erlaubte Richtungen, leer = egal; unter 4 km/h spielt die Richtung keine Rolle
const wrongDir = (r, dirs) => !!(dirs && dirs.length) && r.dir != null && r.g >= 4 && !dirs.includes(dirK(r.dir));
function misfit(d, dirs) {
  const W = inWin(d), bad = W.filter(r => wrongDir(r, dirs)); if (!bad.length) return null;
  return { from: [...new Set(bad.map(r => dirN(r.dir)))].join('/'), all: bad.length === W.length, when: bad.length === W.length ? '' : spans(bad.map(r => r.T)) };
}
// Kurzfassung eines Tages für Widget und Meldung
const span = (a, b) => `${hr(a)}${a % H ? ':' + hm(a).slice(3) : ''}–${hr(b)}${b % H ? ':' + hm(b).slice(3) : ''}`;
function brief(d, dirs) {
  const x = misfit(d, dirs);
  return { day: d.day, v: d.v, end: d.wins.length ? d.wins[d.wins.length - 1][1] : d.k === 0 ? d.end : 0, t: d.wins.length ? d.wins.slice(0, 2).map(w => span(...w)).join(', ') + " h" + (x ? ` (vent de ${x.from})` : '') : '' };
}
// Entscheidet über eine Meldung: abends für morgen, morgens nur bei Änderung für heute.
// sent: zuletzt gemeldeter Tag { day, v, lat, lon }
const NOTE = { on: false, maybe: false, hour: 18 };
function notice(days, now, cfg, sent, name, models = 4, total = 4, dirs = []) {
  const h = hr(now), eve = h >= cfg.hour && h < cfg.hour + 4, d = eve ? days[1] : h >= 7 && h < 12 ? days[0] : null;
  if (!cfg.on || !d || d.v === '?' || d.v === 'VORBEI') return null;
  const was = sent && sent.day === d.day && sent.lat === LAT && sent.lon === LON ? sent.v : null, good = d.v === 'JA' || (cfg.maybe && d.v === 'VIELLEICHT'), day = eve ? "Demain" : "Auj.";
  if (d.v === was || (!was && !good)) return null;
  const b = brief(d), W = d.rows.filter(r => ['best', 'mid', 'marg'].includes(r.tier)), best = W.filter(r => r.tier === 'best'), mx = k => wv(Math.max(...W.map(r => r[k])));
  const title = d.v === 'JA' ? `${day} volable : ${b.t}` : d.v === 'NEIN' ? `${day} finalement non volable` : `${day} ${was ? "désormais " : ''}peut-être : ${b.t}`;
  const x = misfit(d, dirs);
  const text = `${name}. ` + (x ? `Attention, le vent de ${x.from} ne convient pas au site${x.when && ` (${x.when})`}. ` : '') + (W.length ? `${best.length ? `Idéal ${spans(best.map(r => r.T))}. ` : ''}Au maximum ${mx('g')} km/h au sol, rafales ${mx('gu')}, vent en altitude ${mx('alt')}.` : "La prévision s'est dégradée.") + (models < total ? ` Seulement ${models} modèles sur ${total} chargés.` : '') + " Vérifie toi-même avant le décollage.";
  return { title, text: ul(text), sent: { day: d.day, v: d.v, lat: LAT, lon: LON } };
}
// Koordinaten aus Text: Google-Maps-Links, "49.1, 8.1", geo:-Links, Grad/Minuten/Sekunden
function parseCoords(text) {
  let s = String(text || ''); try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch { }
  const N = '(-?\\d{1,2}(?:\\.\\d+)?)', E = '(-?\\d{1,3}(?:\\.\\d+)?)', ok = m => { if (!m) return null; const lat = +m[1], lon = +m[2]; return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 && (lat || lon) ? { lat, lon } : null; };
  for (const re of [`!3d${N}!4d${E}`, `[?&](?:q|query|ll|center|destination)=(?:loc:)?\\s*${N}\\s*,\\s*${E}`, `/(?:search|place|dir)/\\s*${N}\\s*,\\s*${E}`, `@${N},${E}`, `^\\s*geo:${N},${E}`]) { const r = ok(new RegExp(re).exec(s)); if (r) return r; }
  const d = /(\d{1,2})[°º]\s*(\d{1,2})['′’]\s*([\d.,]+)?["″”]?\s*([NS])[\s,]*(\d{1,3})[°º]\s*(\d{1,2})['′’]\s*([\d.,]+)?["″”]?\s*([EWO])/i.exec(s);
  if (d) { const f = (a, b, c, neg) => (+a + b / 60 + parseFloat((c || '0').replace(',', '.')) / 3600) * (neg ? -1 : 1); return { lat: f(d[1], d[2], d[3], /s/i.test(d[4])), lon: f(d[5], d[6], d[7], /w/i.test(d[8])) }; }
  return ok(new RegExp(`^\\s*\\(?${N}\\s*[,;\\s]\\s*${E}\\)?\\s*$`).exec(s)) || ok(/^\s*(-?\d{1,2},\d+)[;\s]+(-?\d{1,3},\d+)\s*$/.exec(s)?.map(x => x.replace(',', '.')));
}
if (typeof module !== 'undefined') module.exports = { tempAt, inversion, route, turnBack, leg, overG, distKm, course, mixW, EXTRA, reach, setUnits, wv, wl, hgt, ul, curUrl, alertUrl, nowPick, alertPick, nowCheck, shear, misfit, dirN, setUse, USE0, setRef, REFS, REF0, mosPick, mosRows, mosUrl, mosSources, lift, thL, TH, brief, notice, NOTE, parseCoords, setPlace, evaluate, sun, toLocal, spans, hm, hr, profile, modelUrl, MODELS, DEFAULT_LIM, dayStart, PL, interp };
