function pad2(value) {
  return String(value).padStart(2, "0");
}

export function formatDateTime(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatPicker(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function parseStored(value) {
  if (!value) return null;
  const date = new Date(String(value).replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function parseManual(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[ T](\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function createEmptyManualTaskForm() {
  const start = new Date();
  start.setHours(start.getHours() + 1, 0, 0, 0);
  const end = new Date(start);
  end.setHours(end.getHours() + 1);
  return {
    title: "",
    tag: "",
    startPicker: formatPicker(start),
    endPicker: formatPicker(end),
    startText: formatDateTime(start),
    endText: formatDateTime(end),
    note: "",
  };
}

export function manualTaskToForm(task) {
  const start = parseStored(task?.startTime) || new Date();
  const end = parseStored(task?.endTime) || new Date(start.getTime() + 60 * 60 * 1000);
  return {
    title: task?.title || "",
    tag: task?.tag || "",
    startPicker: formatPicker(start),
    endPicker: formatPicker(end),
    startText: formatDateTime(start),
    endText: formatDateTime(end),
    note: task?.note || "",
  };
}

export function readManualTaskTimes(timeMode, form) {
  const start = timeMode === "picker" ? parseStored(form.startPicker) : parseManual(form.startText);
  const end = timeMode === "picker" ? parseStored(form.endPicker) : parseManual(form.endText);
  if (!start || !end) throw new Error("时间格式无效，请使用 YYYY-MM-DD HH:mm 或选择器。");
  if (end < start) throw new Error("截止时间不能早于开始时间。");
  return { startTime: formatDateTime(start), endTime: formatDateTime(end) };
}

export function buildManualTaskPayload(form, times) {
  return {
    title: form.title,
    tag: form.tag,
    note: form.note,
    ...times,
    color: "#a78bfa",
  };
}
