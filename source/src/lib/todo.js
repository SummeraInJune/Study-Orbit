export const TODO_TITLE_MAX = 120;
export const TODO_NOTE_MAX = 2000;
export const DEFAULT_TODO_COLOR = "#8fb7ff";
export const TODO_COLOR_PRESETS = ["#8fb7ff", "#a78bfa", "#4ade80", "#fbbf24", "#fb7185", "#6ee7c8"];

export const WEEKDAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export const TODO_RANGE_OPTIONS = [
  { value: "all", label: "全部" },
  { value: "today", label: "今天" },
  { value: "future", label: "未来" },
  { value: "overdue", label: "已过期" },
  { value: "completed", label: "已完成" },
];

export const TODO_SORT_OPTIONS = [
  { value: "asc", label: "日期升序" },
  { value: "desc", label: "日期降序" },
];

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function pad2(value) {
  return String(value).padStart(2, "0");
}

export function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseLocalDateKey(value) {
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

export function isValidDateKey(value) {
  return Boolean(parseLocalDateKey(value));
}

export function unicodeLength(value) {
  return Array.from(String(value || "")).length;
}

export function isValidTodoColor(value) {
  return typeof value === "string" && COLOR_PATTERN.test(value);
}

export function normalizeTodoColor(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_TODO_COLOR;
  if (!isValidTodoColor(value)) throw new Error("颜色格式无效，请使用 #RRGGBB");
  return value.toLowerCase();
}

export function todoColor(value) {
  return isValidTodoColor(value) ? value.toLowerCase() : DEFAULT_TODO_COLOR;
}

export function todoColorSoft(value, alpha = 0.18) {
  const color = todoColor(value).slice(1);
  const red = parseInt(color.slice(0, 2), 16);
  const green = parseInt(color.slice(2, 4), 16);
  const blue = parseInt(color.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function formatDateLabel(dateKey) {
  const parsed = parseLocalDateKey(dateKey);
  if (!parsed) return String(dateKey || "");
  const date = new Date(parsed.year, parsed.month - 1, parsed.day);
  return `${parsed.year}年${parsed.month}月${parsed.day}日 ${WEEKDAY_NAMES[(date.getDay() + 6) % 7]}`;
}

export function formatMonthLabel(year, month) {
  return `${year}年${month}月`;
}

export function shiftMonth(year, month, offset) {
  const date = new Date(year, month - 1 + offset, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export function buildMonthCalendar(year, month, todayKey = localDateKey()) {
  const firstOfMonth = new Date(year, month - 1, 1);
  const offset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.max(35, Math.ceil((offset + daysInMonth) / 7) * 7);
  const start = new Date(year, month - 1, 1 - offset);
  const cells = [];
  for (let index = 0; index < totalCells; index += 1) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const dateKey = localDateKey(date);
    cells.push({
      dateKey,
      day: date.getDate(),
      inCurrentMonth: date.getFullYear() === year && date.getMonth() === month - 1,
      isToday: dateKey === todayKey,
      weekday: (date.getDay() + 6) % 7,
    });
  }
  return {
    year,
    month,
    label: formatMonthLabel(year, month),
    weekdays: WEEKDAY_NAMES,
    cells,
  };
}

function compareTodos(left, right, direction = "asc") {
  const factor = direction === "desc" ? -1 : 1;
  const byDate = String(left.date || "").localeCompare(String(right.date || ""));
  if (byDate !== 0) return factor * byDate;
  const byCreated = String(left.createdAt || "").localeCompare(String(right.createdAt || ""));
  if (byCreated !== 0) return factor * byCreated;
  return factor * String(left.id || "").localeCompare(String(right.id || ""));
}

export function sortTodos(todos, direction = "asc") {
  return [...(todos || [])].sort((left, right) => compareTodos(left, right, direction));
}

export function groupTodosByDate(todos, direction = "asc") {
  const groups = new Map();
  for (const todo of sortTodos(todos, direction)) {
    if (!groups.has(todo.date)) {
      groups.set(todo.date, { dateKey: todo.date, items: [], total: 0, unfinished: 0 });
    }
    const group = groups.get(todo.date);
    group.items.push(todo);
    group.total += 1;
    if (!todo.completed) group.unfinished += 1;
  }
  return [...groups.values()].sort((left, right) =>
    direction === "desc" ? right.dateKey.localeCompare(left.dateKey) : left.dateKey.localeCompare(right.dateKey),
  );
}

export function countTodosByDate(todos) {
  const counts = new Map();
  for (const todo of todos || []) {
    if (!todo?.date) continue;
    counts.set(todo.date, (counts.get(todo.date) || 0) + 1);
  }
  return counts;
}

export function isTodoOverdue(todo, todayKey = localDateKey()) {
  return Boolean(todo && !todo.completed && String(todo.date || "") < todayKey);
}

export function filterTodos(todos, { query = "", range = "all", todayKey = localDateKey() } = {}) {
  const terms = String(query || "")
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return (todos || []).filter((todo) => {
    if (terms.length > 0) {
      const haystack = `${todo.title || ""} ${todo.note || ""}`.toLocaleLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    if (range === "today") return todo.date === todayKey;
    if (range === "future") return String(todo.date || "") > todayKey;
    if (range === "overdue") return isTodoOverdue(todo, todayKey);
    if (range === "completed") return todo.completed === true;
    return true;
  });
}

export function noteExcerpt(value, maxLength = 60) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

export function createTodoForm(dateKey = localDateKey()) {
  return { title: "", note: "", date: dateKey, color: DEFAULT_TODO_COLOR, completed: false };
}

export function todoToForm(todo) {
  return {
    title: todo?.title || "",
    note: todo?.note || "",
    date: todo?.date || localDateKey(),
    color: todoColor(todo?.color),
    completed: todo?.completed === true,
  };
}

export function validateTodoInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("待办数据无效");
  const date = input.date;
  if (!isValidDateKey(date)) throw new Error("日期格式无效，请使用 YYYY-MM-DD 的合法日期");
  if (typeof input.title !== "string" || !input.title.trim()) throw new Error("标题不能为空");
  const title = input.title.trim();
  if (unicodeLength(title) > TODO_TITLE_MAX) throw new Error(`标题最多 ${TODO_TITLE_MAX} 字`);
  if (input.note !== undefined && input.note !== null && typeof input.note !== "string") {
    throw new Error("备注格式无效");
  }
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (unicodeLength(note) > TODO_NOTE_MAX) throw new Error(`备注最多 ${TODO_NOTE_MAX} 字`);
  const color = normalizeTodoColor(input.color);
  if (input.completed !== undefined && typeof input.completed !== "boolean") {
    throw new Error("完成状态必须是布尔值");
  }
  return { date, title, note, color, completed: input.completed === true };
}
