const TODO_TITLE_MAX = 120;
const TODO_NOTE_MAX = 2000;
const DEFAULT_TODO_COLOR = "#8fb7ff";
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function pad2(value) {
  return String(value).padStart(2, "0");
}

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseLocalDateKey(value) {
  if (typeof value !== "string") return null;
  const match = value.match(DATE_KEY_PATTERN);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { year, month, day };
}

function isValidDateKey(value) {
  return Boolean(parseLocalDateKey(value));
}

function unicodeLength(value) {
  return Array.from(String(value || "")).length;
}

function isTodoId(value) {
  return typeof value === "string" && value.startsWith("todo:") && value.length > 5;
}

function normalizeTitle(value) {
  if (typeof value !== "string") throw new Error("标题不能为空");
  const title = value.trim();
  if (!title) throw new Error("标题不能为空");
  if (unicodeLength(title) > TODO_TITLE_MAX) throw new Error(`标题最多 ${TODO_TITLE_MAX} 字`);
  return title;
}

function normalizeNote(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error("备注格式无效");
  const note = value.trim();
  if (unicodeLength(note) > TODO_NOTE_MAX) throw new Error(`备注最多 ${TODO_NOTE_MAX} 字`);
  return note;
}

function normalizeDate(value) {
  if (!isValidDateKey(value)) throw new Error("日期格式无效，请使用 YYYY-MM-DD 的合法日期");
  return value;
}

function normalizeTodoColor(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_TODO_COLOR;
  if (typeof value !== "string" || !COLOR_PATTERN.test(value)) throw new Error("颜色格式无效，请使用 #RRGGBB");
  return value.toLowerCase();
}

function normalizeTodoCreate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("待办数据无效");
  return {
    date: normalizeDate(input.date),
    title: normalizeTitle(input.title),
    note: normalizeNote(input.note),
    color: normalizeTodoColor(input.color),
    completed: false,
  };
}

function normalizeTodoUpdate(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("待办数据无效");
  const next = {};
  if (Object.prototype.hasOwnProperty.call(input, "date")) next.date = normalizeDate(input.date);
  if (Object.prototype.hasOwnProperty.call(input, "title")) next.title = normalizeTitle(input.title);
  if (Object.prototype.hasOwnProperty.call(input, "note")) next.note = normalizeNote(input.note);
  if (Object.prototype.hasOwnProperty.call(input, "color")) next.color = normalizeTodoColor(input.color);
  if (Object.prototype.hasOwnProperty.call(input, "completed")) {
    if (typeof input.completed !== "boolean") throw new Error("完成状态必须是布尔值");
    next.completed = input.completed;
  }
  if (Object.keys(next).length === 0) throw new Error("没有可更新的待办字段");
  return next;
}

function compareTodos(left, right) {
  const byDate = String(left.date || "").localeCompare(String(right.date || ""));
  if (byDate !== 0) return byDate;
  const byCreated = String(left.createdAt || "").localeCompare(String(right.createdAt || ""));
  if (byCreated !== 0) return byCreated;
  return String(left.id || "").localeCompare(String(right.id || ""));
}

module.exports = {
  TODO_TITLE_MAX,
  TODO_NOTE_MAX,
  DEFAULT_TODO_COLOR,
  localDateKey,
  parseLocalDateKey,
  isValidDateKey,
  unicodeLength,
  isTodoId,
  normalizeTodoColor,
  normalizeTodoCreate,
  normalizeTodoUpdate,
  compareTodos,
};
