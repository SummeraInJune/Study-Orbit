const ID_RE = /^habit:[0-9a-f-]{36}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = new Set([1, 2, 3, 4, 5, 6, 7]);

function validDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00`);
  return !Number.isNaN(date.getTime())
    && `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` === value;
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nextDate(date) {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + 1);
  return localDate(value);
}

function normalizeSchedule(input, effectiveFrom) {
  if (!input || !["daily", "weekly"].includes(input.frequency)) throw new Error("重复日程无效");
  const weekdays = input.frequency === "weekly" ? [...new Set(input.weekdays || [])].sort((a, b) => a - b) : [];
  if (input.frequency === "weekly" && (!weekdays.length || weekdays.some((day) => !WEEKDAYS.has(day)))) {
    throw new Error("每周日程至少选择一个有效星期");
  }
  return { effectiveFrom, frequency: input.frequency, weekdays };
}

function normalizeHabitInput(input, today = localDate()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("习惯内容无效");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!title || [...title].length > 80) throw new Error("习惯名称必填且不能超过 80 个字符");
  if ([...note].length > 500) throw new Error("备注不能超过 500 个字符");
  const startDate = input.startDate || today;
  if (!validDate(startDate) || startDate < today) throw new Error("开始日期无效或早于今天");
  return { title, note, schedule: normalizeSchedule(input.schedule, startDate), startDate };
}

function scheduleForDate(habit, date) {
  const versions = [...(habit.scheduleVersions || [])].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return versions.filter((version) => version.effectiveFrom <= date).at(-1) || null;
}

function isScheduled(habit, date) {
  if (!validDate(date) || date < (habit.scheduleVersions?.[0]?.effectiveFrom || "9999-12-31")) return false;
  if ((habit.archivePeriods || []).some((period) => period.from <= date && (period.to == null || date < period.to))) return false;
  if (habit.archivedFromDate && date >= habit.archivedFromDate) return false;
  const schedule = scheduleForDate(habit, date);
  if (!schedule) return false;
  if (schedule.frequency === "daily") return true;
  const weekday = new Date(`${date}T12:00:00`).getDay() || 7;
  return schedule.weekdays.includes(weekday);
}

function validateHabitId(id) {
  return typeof id === "string" && ID_RE.test(id);
}

module.exports = { validDate, localDate, nextDate, normalizeSchedule, normalizeHabitInput, scheduleForDate, isScheduled, validateHabitId };
