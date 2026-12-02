const UA = 'AviBot/1.0 (Discord bot)';
const cache = new Map();

export async function request(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} responded with HTTP ${res.status}`);
  return res;
}

/** JSON mit kurzem Cache, damit die freien Dienste nicht unnötig belastet werden. */
export async function getJson(url, ttl = 60_000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  for (const [key, entry] of cache) if (Date.now() - entry.at > 10 * 60_000) cache.delete(key);
  const value = (async () => {
    // aviationweather.gov liefert bei "nichts gefunden" einen leeren Body
    const text = await (await request(url)).text();
    return text ? JSON.parse(text) : [];
  })();
  cache.set(url, { at: Date.now(), value });
  value.catch(() => cache.delete(url));
  return value;
}
