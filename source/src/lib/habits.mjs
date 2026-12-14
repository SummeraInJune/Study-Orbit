export function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function habitScheduledOn(habit, date) {
  if ((habit.archivePeriods || []).some((period) => period.from <= date && (period.to == null || date < period.to))) return false;
  if (habit.archivedFromDate && date >= habit.archivedFromDate) return false;
  const version = [...(habit.scheduleVersions || [])].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    .filter((item) => item.effectiveFrom <= date).at(-1);
  if (!version) return false;
  if (version.frequency === "daily") return true;
  const weekday = new Date(`${date}T12:00:00`).getDay() || 7;
  return version.weekdays.includes(weekday);
}

export function habitProgress(habit, checkins, today = localDateKey()) {
  const done = new Set(checkins.filter((item) => item.habitId === habit.id).map((item) => item.date));
  const dayAt = (value) => new Date(`${value}T12:00:00`);
  const shift = (value, amount) => {
    const date = dayAt(value);
    date.setDate(date.getDate() + amount);
    return localDateKey(date);
  };
  let streak = 0;
  let cursor = done.has(today) ? today : shift(today, -1);
  for (let count = 0; count < 366; count += 1) {
    if (habitScheduledOn(habit, cursor)) {
      if (!done.has(cursor)) break;
      streak += 1;
    }
    cursor = shift(cursor, -1);
  }
  let planned = 0;
  let completed = 0;
  for (let offset = 1; offset <= 30; offset += 1) {
    const date = shift(today, -offset);
    if (habitScheduledOn(habit, date)) {
      planned += 1;
      if (done.has(date)) completed += 1;
    }
  }
  return { streak, planned, completed, rate: planned ? Math.round((completed / planned) * 100) : null };
}
