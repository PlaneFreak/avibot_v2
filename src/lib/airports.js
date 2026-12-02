import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { request } from './http.js';

const BASE = 'https://davidmegginson.github.io/ourairports-data/';
const MAX_AGE = 30 * 86_400_000;

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function load(name) {
  const file = fileURLToPath(new URL(`../../data/${name}.csv`, import.meta.url));
  if (!existsSync(file) || Date.now() - statSync(file).mtimeMs > MAX_AGE) {
    try {
      const text = await (await request(`${BASE}${name}.csv`)).text();
      writeFileSync(`${file}.tmp`, text);
      renameSync(`${file}.tmp`, file);
    } catch (err) {
      if (!existsSync(file)) throw err; // sonst mit den alten Daten weiterarbeiten
    }
  }
  return parseCsv(readFileSync(file, 'utf8'));
}

let ready;
/** Lädt die OurAirports-Daten einmal; nach einem Fehler wird beim nächsten Aufruf neu versucht. */
export function airportData() {
  ready ??= build().catch(err => { ready = null; throw err; });
  return ready;
}

async function build() {
  const [airports, runways, freqs] = await Promise.all(['airports', 'runways', 'airport-frequencies'].map(load));
  const byId = new Map(), byCode = new Map();
  for (const a of airports) {
    if (a.type === 'closed') continue;
    const airport = {
      icao: a.icao_code || a.gps_code || a.ident, iata: a.iata_code, name: a.name, city: a.municipality,
      country: a.iso_country, lat: +a.latitude_deg, lon: +a.longitude_deg, elev: a.elevation_ft,
      size: a.type, scheduled: a.scheduled_service === 'yes', runways: [], freqs: [],
    };
    byId.set(a.id, airport);
    byCode.set(a.ident, airport);
  }
  // Echte ICAO- und IATA-Codes haben Vorrang vor internen Kennungen
  for (const a of airports) if (a.icao_code && byId.has(a.id)) byCode.set(a.icao_code, byId.get(a.id));
  for (const a of byId.values()) if (a.iata && (a.scheduled || !byCode.has(a.iata))) byCode.set(a.iata, a);
  for (const r of runways) {
    if (r.closed === '1') continue;
    byId.get(r.airport_ref)?.runways.push({
      length: +r.length_ft || 0, width: +r.width_ft || 0, surface: r.surface,
      ends: [[r.le_ident, r.le_heading_degT], [r.he_ident, r.he_heading_degT]]
        .filter(([id]) => id)
        .map(([id, hdg]) => ({ id, heading: hdg !== '' ? +hdg : headingFromIdent(id) })),
    });
  }
  for (const f of freqs) byId.get(f.airport_ref)?.freqs.push({ type: f.type, mhz: f.frequency_mhz, name: f.description });
  return {
    find: code => byCode.get(code.trim().toUpperCase()) ?? null,
    major: [...byId.values()].filter(a => a.scheduled && /^[A-Z]{4}$/.test(a.icao) && ['large_airport', 'medium_airport'].includes(a.size)),
  };
}

const headingFromIdent = id => /^\d{2}/.test(id) ? (Number(id.slice(0, 2)) * 10) % 360 : null;

export function distanceNm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(h));
}

/** Gegenwind (negativ = Rückenwind) und Seitenwind in Knoten */
export function windComponents(heading, dir, speed) {
  const angle = (dir - heading) * Math.PI / 180;
  const cross = speed * Math.sin(angle);
  return { head: Math.round(speed * Math.cos(angle)), cross: Math.round(Math.abs(cross)), side: cross >= 0 ? 'right' : 'left' };
}
