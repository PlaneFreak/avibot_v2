import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dataDir = fileURLToPath(new URL('../data/', import.meta.url));
mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(process.env.AVIBOT_DB ?? `${dataDir}avibot.db`);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS settings (guild TEXT, key TEXT, value TEXT, PRIMARY KEY (guild, key));
CREATE TABLE IF NOT EXISTS warnings (id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT, user TEXT, mod TEXT, reason TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS tempbans (guild TEXT, user TEXT, until INTEGER, PRIMARY KEY (guild, user));
CREATE TABLE IF NOT EXISTS xp (guild TEXT, user TEXT, xp INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (guild, user));
CREATE TABLE IF NOT EXISTS spots (id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT, user TEXT, reg TEXT, type TEXT, place TEXT, channel TEXT, message TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS spot_ratings (spot INTEGER, user TEXT, score INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (spot, user));
CREATE TABLE IF NOT EXISTS sim_ids (guild TEXT, user TEXT, network TEXT, sim_id INTEGER, PRIMARY KEY (guild, user, network));
CREATE TABLE IF NOT EXISTS flights (id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT, host TEXT, title TEXT, dep TEXT, arr TEXT, aircraft TEXT, route TEXT, at INTEGER, channel TEXT, message TEXT, state TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS flight_pilots (flight INTEGER, user TEXT, PRIMARY KEY (flight, user));
CREATE TABLE IF NOT EXISTS weather_alerts (guild TEXT, icao TEXT, wind INTEGER, vis INTEGER, active TEXT NOT NULL DEFAULT '', PRIMARY KEY (guild, icao));
CREATE TABLE IF NOT EXISTS seen (kind TEXT, key TEXT, at INTEGER, PRIMARY KEY (kind, key));
`);
// Ältere Datenbanken nachrüsten
const spotColumns = db.prepare('PRAGMA table_info(spots)').all().map(c => c.name);
for (const column of ['file', 'caption']) {
  if (!spotColumns.includes(column)) db.exec(`ALTER TABLE spots ADD COLUMN ${column} TEXT`);
}

export const run =(sql, ...args) => db.prepare(sql).run(...args);
export const get = (sql, ...args) => db.prepare(sql).get(...args);
export const all = (sql, ...args) => db.prepare(sql).all(...args);

export const getSetting = (guild, key) => get('SELECT value FROM settings WHERE guild=? AND key=?', guild, key)?.value ?? null;
export const setSetting = (guild, key, value) =>
  run('INSERT INTO settings VALUES (?,?,?) ON CONFLICT DO UPDATE SET value=excluded.value', guild, key, String(value));

/** true, wenn der Eintrag neu ist (oder zuletzt vor mehr als maxAge gesehen wurde). */
export function markSeen(kind, key, maxAge = Infinity) {
  const row = get('SELECT at FROM seen WHERE kind=? AND key=?', kind, key);
  run('INSERT INTO seen VALUES (?,?,?) ON CONFLICT DO UPDATE SET at=excluded.at', kind, key, Date.now());
  return !row || Date.now() - row.at > maxAge;
}
