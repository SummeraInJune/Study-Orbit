// Shared root-font scaling for the main window and the desktop widget.
// The stylesheets express text sizes in rem, so one root font-size controls
// every label, list and setting at 100% = the previous 16px-based design.
const BASE_PX = 16;
const MIN_PERCENT = 80;
const MAX_PERCENT = 150;

export function clampFontPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 100;
  const rounded = Math.round(number / 10) * 10;
  return Math.max(MIN_PERCENT, Math.min(MAX_PERCENT, rounded));
}

export function applyFontPercent(percent) {
  const safe = clampFontPercent(percent);
  document.documentElement.style.fontSize = `${(BASE_PX * safe) / 100}px`;
  document.documentElement.dataset.fontPercent = String(safe);
  return safe;
}
