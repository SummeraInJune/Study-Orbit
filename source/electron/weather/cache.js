const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const WEATHER_STALE_AFTER_MS = 6 * 60 * 60 * 1000;

function ageMs(fetchedAt, now = Date.now()) {
  if (typeof fetchedAt !== "string") return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(fetchedAt);
  if (Number.isNaN(parsed)) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - parsed);
}

function shouldRefreshWeather(fetchedAt, now = Date.now(), ttlMs = WEATHER_CACHE_TTL_MS) {
  return ageMs(fetchedAt, now) >= ttlMs;
}

function weatherIsStale(fetchedAt, now = Date.now(), staleAfterMs = WEATHER_STALE_AFTER_MS) {
  return ageMs(fetchedAt, now) >= staleAfterMs;
}

module.exports = {
  WEATHER_CACHE_TTL_MS,
  WEATHER_STALE_AFTER_MS,
  ageMs,
  shouldRefreshWeather,
  weatherIsStale,
};
