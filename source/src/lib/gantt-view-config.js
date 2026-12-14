export const WEEK_COLUMN_COUNT = 21;
export const WEEK_MIN_COLUMN_WIDTH = 24;
export const HALF_YEAR_COLUMN_COUNT = 6;
export const HALF_YEAR_MIN_COLUMN_WIDTH = 80;

function periodLabel(date) {
  return String(date.getHours() + 8);
}

export function ganttColumnWidth(mode, hostWidth) {
  const width = Math.max(1, Number(hostWidth) || 900);
  if (mode === "half-year") return Math.max(HALF_YEAR_MIN_COLUMN_WIDTH, width / HALF_YEAR_COLUMN_COUNT);
  return Math.max(WEEK_MIN_COLUMN_WIDTH, width / WEEK_COLUMN_COUNT);
}

export function buildGanttView(mode, columnWidth) {
  if (mode === "half-year") {
    return {
      name: "HalfYear",
      padding: "0d",
      step: "1m",
      date_format: "YYYY-MM",
      column_width: columnWidth,
      lower_text: (current) => `${current.getMonth() + 1}月`,
      upper_text: (current, previous) =>
        !previous || current.getFullYear() !== previous.getFullYear() ? `${current.getFullYear()}年` : "\u00A0",
      thick_line: (current) => current.getMonth() === 0,
    };
  }
  return {
    name: "WeekPeriods",
    padding: "0d",
    step: "8h",
    date_format: "YYYY-MM-DD HH",
    column_width: columnWidth,
    lower_text: (current) => periodLabel(current),
    upper_text: (current) => {
      if (current.getHours() !== 0) return "\u00A0";
      return `${current.getMonth() + 1}/${current.getDate()}`;
    },
    thick_line: (current) => current.getHours() === 0,
  };
}

export function buildGanttOptions({ mode, columnWidth, onTaskClick }) {
  const halfYear = mode === "half-year";
  return {
    view_mode: halfYear ? "HalfYear" : "WeekPeriods",
    view_modes: [buildGanttView(mode, columnWidth)],
    column_width: columnWidth,
    infinite_padding: false,
    readonly: true,
    bar_height: 24,
    padding: 18,
    on_click: onTaskClick,
    popup: false,
    // Both views fit the full range, so scrolling is unnecessary. Avoid
    // frappe's scroll_to "today" path: it looks up an upper-text element by
    // text, which is empty for non-midnight slots in the 8h week view.
    scroll_to: "start",
    today_button: false,
  };
}
