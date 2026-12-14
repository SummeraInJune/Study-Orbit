const DAY_MS = 24 * 60 * 60 * 1000;

export const GANTT_STATUS_LEGEND = [
  { key: "unfinished", label: "未完成", swatch: "pending" },
  { key: "pendingReview", label: "待批阅", swatch: "review" },
  { key: "completed", label: "已完成", swatch: "completed" },
  { key: "manual", label: "手动任务", swatch: "manual" },
  { key: "unknown", label: "时间未知", swatch: "unknown" },
];

export function parseDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value);
  }
  const date = new Date(String(value).replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function addMonths(date, months) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}

export function startOfWeek(date = new Date()) {
  const value = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - offset);
  value.setHours(0, 0, 0, 0);
  return value;
}

export function startOfHalfYear(date = new Date()) {
  const year = date.getFullYear();
  const month = date.getMonth();
  return new Date(year, month < 6 ? 0 : 6, 1, 0, 0, 0, 0);
}

export function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDateTime(date) {
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${formatDate(date)} ${hour}:${minute}`;
}

export function weekNumber(date) {
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil((((target - yearStart) / DAY_MS) + 1) / 7);
}

export function isLongTermAssignment(item) {
  const start = parseDateTime(item?.startTime);
  const end = parseDateTime(item?.deadline);
  if (!start || !end) return false;
  const oneMonthLater = new Date(
    start.getFullYear(),
    start.getMonth() + 1,
    start.getDate(),
    start.getHours(),
    start.getMinutes(),
    0,
    0,
  );
  return end.getTime() > oneMonthLater.getTime();
}

export function assignmentStatusClass(item) {
  if (item?.statusKind === "pendingReview") return "gantt-pending-review";
  if (item?.statusKind === "completed") return "gantt-completed";
  return "gantt-pending";
}

export function rangeFor(item) {
  const start = parseDateTime(item?.startTime);
  const end = parseDateTime(item?.deadline);
  return start && end ? { start, end } : null;
}

function inRange(start, end, windowStart, windowEnd) {
  return start < windowEnd && end >= windowStart;
}

function clampToWindow(start, end, windowStart, windowEnd) {
  return {
    start: start < windowStart ? new Date(windowStart) : start,
    end: end >= windowEnd ? new Date(windowEnd) : end,
  };
}

// frappe-gantt builds CSS class selectors such as `.highlight-${task.id}`.
// Real assignment IDs contain colons (`course:class:work:id`) and manual IDs
// contain `manual:`; those selectors are invalid and throw on hover/click.
// Keep a stable, selector-safe chart ID and carry the original for routing.
function chartTaskId(value, usedIds) {
  const base = String(value || "task").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "task";
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function buildWeekGantt({ assignments = [], manualTasks = [], weekStart = new Date() } = {}) {
  const start = startOfWeek(weekStart);
  const end = addDays(start, 7);
  const weekAssignments = [];
  const unknownAssignments = [];
  const weekManualTasks = [];
  const tasks = [];
  const usedIds = new Set(["__week_range__"]);

  for (const item of assignments) {
    const range = rangeFor(item);
    if (!range) {
      unknownAssignments.push(item);
      continue;
    }
    if (isLongTermAssignment(item)) continue;
    if (inRange(range.start, range.end, start, end)) weekAssignments.push(item);
  }

  for (const item of weekAssignments) {
    const range = rangeFor(item);
    const clipped = clampToWindow(range.start, range.end, start, end);
    if (clipped.end <= clipped.start) continue;
    tasks.push({
      id: chartTaskId(item.id, usedIds),
      sourceId: item.id,
      name: item.title || "未命名作业",
      start: formatDateTime(clipped.start),
      end: formatDateTime(clipped.end),
      progress: item.statusKind === "completed" ? 100 : 0,
      custom_class: assignmentStatusClass(item),
      isLongTerm: false,
    });
  }

  for (const item of manualTasks) {
    const range = rangeFor({ startTime: item.startTime, deadline: item.endTime });
    if (!range || !inRange(range.start, range.end, start, end)) continue;
    weekManualTasks.push(item);
    const clipped = clampToWindow(range.start, range.end, start, end);
    if (clipped.end <= clipped.start) continue;
    tasks.push({
      id: chartTaskId(item.id, usedIds),
      sourceId: item.id,
      name: `[${item.tag}] ${item.title}`,
      start: formatDateTime(clipped.start),
      end: formatDateTime(clipped.end),
      progress: 0,
      custom_class: "gantt-manual",
    });
  }

  if (tasks.length) {
    tasks.unshift({
      id: "__week_range__",
      name: "",
      start: formatDateTime(start),
      // frappe-gantt adds 24h to any task ending at midnight; Sunday 00 becomes
      // next Monday 00 and keeps the visible window at exactly seven days.
      end: formatDateTime(addDays(start, 6)),
      progress: 0,
      custom_class: "gantt-week-guide",
    });
  }

  return { weekStart: start, weekEnd: end, weekAssignments, weekManualTasks, unknownAssignments, tasks };
}

export function buildRangeGantt({
  assignments = [],
  manualTasks = [],
  rangeStart = new Date(),
  rangeEnd = null,
  days = 30,
} = {}) {
  const start = new Date(rangeStart);
  start.setHours(0, 0, 0, 0);
  const end = rangeEnd ? new Date(rangeEnd) : addDays(start, Math.max(1, Number(days) || 30));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error("甘特范围无效");
  }
  const tasks = [];
  const usedIds = new Set();
  const rangeAssignments = [];
  const rangeManualTasks = [];
  const unknownAssignments = [];

  for (const item of assignments) {
    const range = rangeFor(item);
    if (!range) {
      unknownAssignments.push(item);
      continue;
    }
    if (!inRange(range.start, range.end, start, end)) continue;
    const clipped = clampToWindow(range.start, range.end, start, end);
    if (clipped.end <= clipped.start) continue;
    rangeAssignments.push(item);
    tasks.push({
      id: chartTaskId(item.id, usedIds),
      sourceId: item.id,
      name: item.title || "未命名作业",
      start: formatDateTime(clipped.start),
      end: formatDateTime(clipped.end),
      progress: item.statusKind === "completed" ? 100 : 0,
      custom_class: assignmentStatusClass(item),
      isLongTerm: isLongTermAssignment(item),
    });
  }

  for (const item of manualTasks) {
    const range = rangeFor({ startTime: item.startTime, deadline: item.endTime });
    if (!range || !inRange(range.start, range.end, start, end)) continue;
    const clipped = clampToWindow(range.start, range.end, start, end);
    if (clipped.end <= clipped.start) continue;
    rangeManualTasks.push(item);
    tasks.push({
      id: chartTaskId(item.id, usedIds),
      sourceId: item.id,
      name: `[${item.tag}] ${item.title}`,
      start: formatDateTime(clipped.start),
      end: formatDateTime(clipped.end),
      progress: 0,
      custom_class: "gantt-manual",
      isLongTerm: false,
    });
  }

  return {
    rangeStart: start,
    rangeEnd: end,
    rangeAssignments,
    rangeManualTasks,
    unknownAssignments,
    tasks,
  };
}

export function buildHalfYearGantt({ assignments = [], halfYearStart = new Date() } = {}) {  const start = startOfHalfYear(halfYearStart);
  const end = addMonths(start, 6);
  const longTermAssignments = assignments.filter((item) => isLongTermAssignment(item));
  const windowAssignments = longTermAssignments.filter((item) => {
    const range = rangeFor(item);
    return range && range.start < end && range.end > start;
  });
  const tasks = [];
  const usedIds = new Set(["__half_year_range__"]);

  for (const item of windowAssignments) {
    const range = rangeFor(item);
    const left = range.start < start ? new Date(start) : range.start;
    const right = range.end > end ? new Date(end) : range.end;
    if (right <= left) continue;
    tasks.push({
      id: chartTaskId(item.id, usedIds),
      sourceId: item.id,
      name: `${item.courseName ? `[${item.courseName}] ` : ""}${item.title || "未命名作业"}`,
      start: formatDateTime(left),
      end: formatDateTime(right),
      progress: item.statusKind === "completed" ? 100 : 0,
      custom_class: assignmentStatusClass(item),
      isLongTerm: true,
    });
  }

  if (tasks.length) {
    tasks.unshift({
      id: "__half_year_range__",
      name: "",
      start: formatDateTime(start),
      end: formatDateTime(new Date(end.getTime() - 60 * 1000)),
      progress: 0,
      custom_class: "gantt-week-guide",
    });
  }

  return { halfYearStart: start, halfYearEnd: end, longTermAssignments, windowAssignments, tasks };
}
