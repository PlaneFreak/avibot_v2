import { getJson } from './http.js';
import { UserError } from './util.js';

const API = 'https://aviationweather.gov/api/data';
const COVER = { FEW: 'few clouds', SCT: 'scattered', BKN: 'broken', OVC: 'overcast', CLR: 'no clouds', SKC: 'no clouds', NSC: 'no significant clouds', NCD: 'no clouds detected', CAVOK: 'CAVOK', VV: 'sky obscured', OVX: 'sky obscured' };
const WX = {
  MI: 'shallow', PR: 'partial', BC: 'patches of', DR: 'drifting', BL: 'blowing', SH: 'showery', TS: 'thunderstorm', FZ: 'freezing',
  DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', PL: 'ice pellets', GR: 'hail', GS: 'small hail', UP: 'precipitation',
  BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust', SA: 'sand', HZ: 'haze',
  PO: 'dust whirls', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'dust storm',
};
export const CATEGORY = {
  VFR: { color: 0x2ecc71, icon: '🟢' }, MVFR: { color: 0x3498db, icon: '🔵' },
  IFR: { color: 0xe74c3c, icon: '🔴' }, LIFR: { color: 0x9b59b6, icon: '🟣' },
};

export function checkIcao(code) {
  const icao = code.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{3}$/.test(icao)) throw new UserError('Please enter a 4-character ICAO code, e.g. `EDDF`.');
  return icao;
}

const first = data => Array.isArray(data) ? data[0] ?? null : null;
export const fetchMetar = async icao => first(await getJson(`${API}/metar?ids=${icao}&format=json`, 120_000));
export const fetchTaf = async icao => first(await getJson(`${API}/taf?ids=${icao}&format=json`, 300_000));

export function describeWx(code) {
  return code.split(/\s+/).filter(Boolean).map(token => {
    if (token === 'VCSH') return 'showers nearby';
    let rest = token, prefix = '';
    if (rest[0] === '-') { prefix = 'light '; rest = rest.slice(1); }
    else if (rest[0] === '+') { prefix = 'heavy '; rest = rest.slice(1); }
    let vicinity = '';
    if (rest.startsWith('VC')) { vicinity = ' nearby'; rest = rest.slice(2); }
    const parts = rest.match(/../g) ?? [];
    if (!parts.length || rest.length % 2 || parts.some(p => !WX[p])) return token; // unbekanntes lieber roh zeigen
    return `${prefix}${parts.map(p => WX[p]).join(' ')}${vicinity}`;
  }).join(', ');
}

export function describeWind({ wdir, wspd, wgst }) {
  if (wspd == null) return 'not reported';
  if (wspd === 0) return 'calm';
  const dir = wdir === 'VRB' || wdir == null ? 'variable' : `from ${String(wdir).padStart(3, '0')}°`;
  return `${dir} at ${wspd} kt${wgst ? `, gusting ${wgst} kt` : ''}`;
}

export const describeClouds = clouds => (clouds ?? [])
  .map(c => `${COVER[c.cover] ?? c.cover}${c.base != null ? ` at ${c.base} ft` : ''}${['CB', 'TCU'].includes(c.type) ? ` (${c.type})` : ''}`)
  .join(', ') || 'not reported';

/** Sichtweite in Metern, 10000 heißt "10 km oder mehr", null = unbekannt */
export function visibilityMeters(m) {
  const body = (m.rawOb ?? '').split(/\s(?:TEMPO|BECMG|NOSIG|RMK)\b/)[0];
  if (/\bCAVOK\b/.test(body)) return 10_000;
  const metric = /\s(\d{4})(?:NDV)?(?=\s|$)/.exec(body);
  if (metric) return metric[1] === '9999' ? 10_000 : Number(metric[1]);
  const miles = parseFloat(m.visib);
  return Number.isFinite(miles) ? Math.min(10_000, Math.round(miles * 1609)) : null;
}

export const describeVisibility = meters =>
  meters == null ? 'not reported' : meters >= 10_000 ? '10 km or more' : meters >= 5000 ? `${meters / 1000} km` : `${meters} m`;

/** Welche Alarmbedingungen sind gerade erfüllt? */
export function alertConditions(m, { wind, vis }) {
  const found = {};
  const speed = Math.max(m.wspd ?? 0, m.wgst ?? 0);
  if (speed >= wind) found.wind = `💨 Wind ${describeWind(m)}`;
  const meters = visibilityMeters(m);
  if (meters != null && meters <= vis) found.vis = `🌫️ Visibility only ${describeVisibility(meters)}`;
  if (/(^|\s)[-+]?(VC)?TS/.test(m.wxString ?? '')) found.ts = '⛈️ Thunderstorm reported';
  return found;
}
