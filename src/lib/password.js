import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

// Ohne leicht verwechselbare Zeichen (0/O, 1/l/I)
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

export function generatePassword() {
  const group = () => Array.from({ length: 5 }, () => CHARS[randomInt(CHARS.length)]).join('');
  return [group(), group(), group(), group()].join('-');
}

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = (stored ?? '').split(':');
  if (!/^[0-9a-f]{32}$/.test(salt ?? '') || !/^[0-9a-f]{64}$/.test(hash ?? '')) return false;
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

/** Sperrt einen Schlüssel nach `max` Fehlversuchen für `windowMs`. */
export function createLimiter(max = 5, windowMs = 15 * 60_000, now = Date.now) {
  const fails = new Map();
  const recent = key => (fails.get(key) ?? []).filter(t => now() - t < windowMs);
  return {
    blocked: key => recent(key).length >= max,
    fail: key => fails.set(key, [...recent(key), now()]),
    reset: key => fails.delete(key),
  };
}
