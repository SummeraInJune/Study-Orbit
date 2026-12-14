const DAY_MS = 24 * 60 * 60 * 1000;

// A full read is refreshed after this window. Failed, partial, or empty
// attempts wait the same period so a page that never exposes a field is not
// re-opened on every sync.
const TIME_READ_TTL_MS = DAY_MS;
const TIME_RETRY_COOLDOWN_MS = DAY_MS;
const TIME_READ_CONCURRENCY = 2;

function shouldReadWorkTime(item, stored, now = Date.now()) {
  if (!item || !item.detailUrl) return false;
  if (!stored) return true;

  const lastComplete = Date.parse(stored.timeReadAt || "");
  if (
    stored.startTime &&
    stored.deadline &&
    Number.isFinite(lastComplete) &&
    now - lastComplete < TIME_READ_TTL_MS
  ) {
    return false;
  }

  const lastAttempt = Date.parse(stored.timeAttemptAt || stored.timeReadAt || "");
  if (Number.isFinite(lastAttempt) && now - lastAttempt < TIME_RETRY_COOLDOWN_MS) {
    return false;
  }

  return true;
}

function classifyTimeError(error) {
  const code = error && error.code;
  if (code === "auth-required") return "auth-required";
  if (code === "timeout" || code === "load-failed") return "page-error";
  return "error";
}

// Run at most `limit` workers over the list. A worker may return
// { stopQueue: true } (for example on an expired session); queued items then
// stay unprocessed and appear as holes in the result array.
async function runWithConcurrency(items, limit, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const workerCount = Math.max(1, Math.min(Number(limit) || 1, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;
  let stopped = false;

  async function runLane() {
    while (!stopped) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      let result;
      try {
        result = await worker(items[index], index);
      } catch (error) {
        result = { error: error instanceof Error ? error.message : String(error) };
      }
      results[index] = result;
      if (result && result.stopQueue) stopped = true;
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runLane()));
  return results;
}

module.exports = {
  TIME_READ_TTL_MS,
  TIME_RETRY_COOLDOWN_MS,
  TIME_READ_CONCURRENCY,
  shouldReadWorkTime,
  classifyTimeError,
  runWithConcurrency,
};
