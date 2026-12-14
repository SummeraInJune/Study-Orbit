// Deterministic local rules for the daily widget. No network, model SDK or
// hidden randomness: the caller supplies the clock and local snapshots.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const SUGGESTION_LIMITS = Object.freeze({
  maxRecentTasks: 3,
  maxSuggestions: 7,
  weatherFreshMs: 3 * HOUR_MS,
  rainProbabilityThreshold: 60,
  coldApparentTemperature: 8,
  hotApparentTemperature: 33,
});

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDeadline(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const precise = /\d{1,2}:\d{2}/.test(text);
  const date = new Date(text.replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return null;
  const effectiveMs = precise
    ? date.getTime()
    : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime();
  return { date, ms: effectiveMs, precise, text };
}

export function isCompletedTask(task) {
  const status = String(task?.status || "");
  if (task?.statusKind === "completed") return true;
  return /已完成|已批阅|已通过|已提交|已取消|已撤销|已关闭/.test(status);
}

function normalizedTask(item, kind) {
  if (!item || typeof item !== "object") return null;
  const id = typeof item.id === "string" ? item.id : "";
  if (!id || isCompletedTask(item)) return null;
  const rawDeadline = kind === "manual" ? item.endTime : item.deadline;
  const deadline = parseDeadline(rawDeadline);
  if (!deadline) return null;
  return {
    id,
    title: String(item.title || "未命名事项").slice(0, 120),
    kind,
    sourceLabel: kind === "manual" ? "学习任务" : "作业",
    deadlineMs: deadline.ms,
    deadlineDate: deadline.date,
    deadlineText: deadline.precise
      ? `${deadline.date.getFullYear()}-${pad2(deadline.date.getMonth() + 1)}-${pad2(deadline.date.getDate())} ${pad2(deadline.date.getHours())}:${pad2(deadline.date.getMinutes())}`
      : `${deadline.date.getFullYear()}-${pad2(deadline.date.getMonth() + 1)}-${pad2(deadline.date.getDate())}`,
    precise: deadline.precise,
  };
}

export function normalizeDailyTask(item, kind = "work") {
  return normalizedTask(item, kind);
}

export function collectRecentItems({ assignments = [], manualTasks = [], now = Date.now(), limit = 3 } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const byId = new Map();
  for (const item of assignments) {
    const task = normalizedTask(item, "work");
    if (task && task.deadlineMs > nowMs) byId.set(task.id, task);
  }
  for (const item of manualTasks) {
    const task = normalizedTask(item, "manual");
    if (task && task.deadlineMs > nowMs) byId.set(task.id, task);
  }
  return [...byId.values()]
    .sort((left, right) => {
      if (left.deadlineMs !== right.deadlineMs) return left.deadlineMs - right.deadlineMs;
      const kindRank = { work: 0, manual: 1 };
      if (kindRank[left.kind] !== kindRank[right.kind]) return kindRank[left.kind] - kindRank[right.kind];
      const byTitle = left.title.localeCompare(right.title, "zh-CN");
      if (byTitle !== 0) return byTitle;
      return left.id.localeCompare(right.id);
    })
    .slice(0, Math.max(0, Number(limit) || 3));
}

export function todayUnfinishedTodos(todos, now = new Date()) {
  const key = localDateKey(now instanceof Date ? now : new Date(now));
  return (Array.isArray(todos) ? todos : [])
    .filter((todo) => todo && todo.completed !== true && todo.date === key)
    .sort((left, right) => {
      const byCreated = String(left.createdAt || "").localeCompare(String(right.createdAt || ""));
      if (byCreated !== 0) return byCreated;
      return String(left.id || "").localeCompare(String(right.id || ""));
    });
}

function weatherAge(weather, nowMs) {
  const fetched = Date.parse(weather?.fetchedAt || "");
  if (Number.isNaN(fetched)) return Number.POSITIVE_INFINITY;
  return Math.max(0, nowMs - fetched);
}

function finiteMetric(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

export function weatherUsable(weather, now = Date.now()) {
  if (!weather || typeof weather !== "object") return false;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (weather.stale === true) return false;
  if (!finiteMetric(weather.weatherCode) && !finiteMetric(weather.temperature)) return false;
  return weatherAge(weather, nowMs) <= SUGGESTION_LIMITS.weatherFreshMs;
}

function weatherSuggestions(weather, now, nowMs) {
  if (!weatherUsable(weather, nowMs)) return [];
  const providedAt = now.toISOString();
  const expiresAt = new Date(nowMs + SUGGESTION_LIMITS.weatherFreshMs).toISOString();
  const suggestions = [];
  const code = finiteMetric(weather.weatherCode) ? Number(weather.weatherCode) : null;
  const probability = finiteMetric(weather.precipitationProbability) ? Number(weather.precipitationProbability) : null;
  const precipitation = finiteMetric(weather.precipitation) ? Number(weather.precipitation) : null;
  if (
    (probability !== null && probability >= SUGGESTION_LIMITS.rainProbabilityThreshold)
    || (precipitation !== null && precipitation > 0)
    || RAIN_CODES.has(code)
  ) {
    suggestions.push({
      id: "local:weather:rain",
      kind: "weather",
      text: "今天有降雨可能，出门记得带伞。",
      source: "local-rule",
      status: "approved",
      generatedAt: providedAt,
      expiresAt,
      relatedItemId: null,
    });
  }
  if (SNOW_CODES.has(code)) {
    suggestions.push({
      id: "local:weather:snow",
      kind: "weather",
      text: "今天可能有雪，出行注意路滑。",
      source: "local-rule",
      status: "approved",
      generatedAt: providedAt,
      expiresAt,
      relatedItemId: null,
    });
  }
  const apparent = finiteMetric(weather.apparentTemperature) ? Number(weather.apparentTemperature) : null;
  if (apparent !== null && apparent <= SUGGESTION_LIMITS.coldApparentTemperature) {
    suggestions.push({
      id: "local:weather:cold",
      kind: "weather",
      text: "体感较冷，注意添衣。",
      source: "local-rule",
      status: "approved",
      generatedAt: providedAt,
      expiresAt,
      relatedItemId: null,
    });
  } else if (apparent !== null && apparent >= SUGGESTION_LIMITS.hotApparentTemperature) {
    suggestions.push({
      id: "local:weather:hot",
      kind: "weather",
      text: "体感炎热，注意补水和防晒。",
      source: "local-rule",
      status: "approved",
      generatedAt: providedAt,
      expiresAt,
      relatedItemId: null,
    });
  }
  return suggestions;
}

function deadlineSuggestions(tasks, now, nowMs) {
  const suggestions = [];
  const list = (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task && task.precise !== false && Number.isFinite(Number(task.deadlineMs)))
    .sort((left, right) => {
      const leftRemaining = Number(left.deadlineMs) - nowMs;
      const rightRemaining = Number(right.deadlineMs) - nowMs;
      if (leftRemaining !== rightRemaining) return leftRemaining - rightRemaining;
      return String(left.title || "").localeCompare(String(right.title || ""), "zh-CN");
    });
  for (const task of list) {
    if (isCompletedTask(task)) continue;
    const remaining = Number(task.deadlineMs) - nowMs;
    if (remaining > 24 * HOUR_MS || remaining < -24 * HOUR_MS) continue;
    const text = remaining > 0
      ? `【${String(task.title || "未命名事项").slice(0, 60)}】还有约 ${Math.ceil(remaining / HOUR_MS)} 小时截止。`
      : `【${String(task.title || "未命名事项").slice(0, 60)}】已截止。`;
    suggestions.push({
      id: `local:deadline:${task.id}`,
      kind: "deadline",
      text,
      source: "local-rule",
      status: "approved",
      generatedAt: now.toISOString(),
      expiresAt: new Date(Number(task.deadlineMs)).toISOString(),
      relatedItemId: task.id,
    });
  }
  return suggestions;
}

function todoSuggestion(todos, now) {
  if (!todos.length) return [];
  const titles = todos.slice(0, 2).map((todo) => String(todo.title || "未命名待办").slice(0, 40));
  const suffix = todos.length > titles.length ? " 等" : "";
  const text = todos.length === 1
    ? `今天有 1 项待办：${titles[0]}。`
    : `今天有 ${todos.length} 项待办：${titles.join("、")}${suffix}。`;
  const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return [{
    id: `local:todo:${localDateKey(now)}`,
    kind: "todo",
    text,
    source: "local-rule",
    status: "approved",
    generatedAt: now.toISOString(),
    expiresAt: endOfDay.toISOString(),
    relatedItemId: null,
  }];
}

export function buildDailySuggestions({
  now = new Date(),
  tasks = [],
  todos = [],
  weather = null,
  maxSuggestions = SUGGESTION_LIMITS.maxSuggestions,
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) throw new Error("建议时间无效");
  const nowMs = nowDate.getTime();
  const candidates = [
    ...deadlineSuggestions(tasks, nowDate, nowMs),
    ...weatherSuggestions(weather, nowDate, nowMs),
    ...todoSuggestion(todayUnfinishedTodos(todos, nowDate), nowDate),
  ];
  const seen = new Set();
  const unique = [];
  for (const item of candidates) {
    if (seen.has(item.text)) continue;
    seen.add(item.text);
    unique.push(item);
    if (unique.length >= Math.max(1, Number(maxSuggestions) || SUGGESTION_LIMITS.maxSuggestions)) break;
  }
  return unique;
}

export { HOUR_MS, DAY_MS };
