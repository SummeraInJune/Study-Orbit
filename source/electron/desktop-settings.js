// Pure settings and window-placement rules for the V2 single daily widget.
// Kept free of Electron imports so the migration and geometry rules run in Node.

const WIDGET_TYPES = Object.freeze(["daily"]);
const LEGACY_WIDGET_TYPES = Object.freeze(["gantt", "todo", "daily"]);
const DEFAULT_WIDGET_MODULES = Object.freeze(["weather", "suggestions", "todo", "timeline"]);
const WIDGET_MODULES = Object.freeze([...DEFAULT_WIDGET_MODULES, "checkins", "habits"]);
const SETTINGS_VERSION = 5;
const FONT_PERCENT_MIN = 80;
const FONT_PERCENT_MAX = 150;
const FONT_PERCENT_STEP = 10;
const DEFAULT_FONT_PERCENT = 100;

const WIDGET_META = Object.freeze({
  daily: Object.freeze({
    label: "日常组件",
    defaultWidth: 460,
    defaultHeight: 720,
    minWidth: 360,
    minHeight: 640,
    maxWidth: 900,
    maxHeight: 1200,
    collapsedHeight: 48,
    anchor: "right",
    stack: 0,
  }),
});

const LEGACY_META = Object.freeze({
  gantt: Object.freeze({ defaultWidth: 480, defaultHeight: 380, minWidth: 360, minHeight: 240, maxWidth: 1600, maxHeight: 1200 }),
  todo: Object.freeze({ defaultWidth: 340, defaultHeight: 430, minWidth: 300, minHeight: 300, maxWidth: 1200, maxHeight: 1200 }),
  daily: Object.freeze({ defaultWidth: 360, defaultHeight: 470, minWidth: 320, minHeight: 340, maxWidth: 1200, maxHeight: 1200 }),
});

const DEFAULT_WIDGET_STATE = Object.freeze({
  daily: Object.freeze({ x: null, y: null, width: 460, height: 720, collapsed: false }),
});

function defaultDesktopWidgets() {
  return {
    settingsVersion: SETTINGS_VERSION,
    enabled: { daily: true },
    state: {
      daily: { x: null, y: null, width: 460, height: 720, collapsed: false },
    },
    view: {
      todoRange: "today",
      timelineRange: "week",
      fontPercentOverride: null,
      modules: [...DEFAULT_WIDGET_MODULES],
    },
    desktopIntegration: { enabled: true },
    migrationNoticePending: false,
    legacyV1: null,
  };
}

const DEFAULT_DESKTOP_WIDGETS = Object.freeze(defaultDesktopWidgets());

const DEFAULT_STARTUP = Object.freeze({
  launchAtLogin: true,
  showMainWindowOnLaunch: false,
  syncOnLaunch: true,
  syncCourseIds: [],
  syncCourseIdsInitialized: false,
});

const DEFAULT_WEATHER = Object.freeze({
  enabled: true,
  useLocation: true,
  manualCity: null,
  lastLocation: null,
  cache: null,
  fetchedAt: null,
});

const DEFAULT_DAILY_SUGGESTIONS = Object.freeze({
  rotationEnabled: true,
  intervalSeconds: 8,
  approvedExtensions: [],
});

const DEFAULT_APPEARANCE = Object.freeze({ fontPercent: DEFAULT_FONT_PERCENT });
const DEFAULT_VISIBILITY = Object.freeze({ hiddenCourseIds: [], hiddenAssignmentIds: [] });

const CITY_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const TODO_RANGES = new Set(["today", "recent"]);
const TIMELINE_RANGES = new Set(["week", "range30"]);
const WIDGET_MODULE_IDS = new Set(WIDGET_MODULES);
const MAX_HIDDEN_IDS = 5000;
const MAX_ID_LENGTH = 500;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function boolOr(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function finiteNumber(value) {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function intInRange(value, fallback, min, max) {
  const number = finiteNumber(value);
  if (number === null) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function coordinate(value, min, max) {
  const number = finiteNumber(value);
  if (number === null || number < min || number > max) return null;
  return Math.round(number * 1000) / 1000;
}

function safeString(value, maxLength = 200) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function isoOrNull(value) {
  if (typeof value !== "string" || !value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function normalizeFontPercent(value) {
  const number = finiteNumber(value);
  if (number === null) return null;
  const rounded = Math.round(number / FONT_PERCENT_STEP) * FONT_PERCENT_STEP;
  if (rounded < FONT_PERCENT_MIN || rounded > FONT_PERCENT_MAX) return null;
  return rounded;
}

// Writes reject values that are not actual percentage steps; stored history is
// normalized leniently so an old or hand-edited file still loads.
function validateFontPercent(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new Error(`字号需为 ${FONT_PERCENT_MIN}–${FONT_PERCENT_MAX} 之间、${FONT_PERCENT_STEP}% 的整数档位`);
  }
  const number = finiteNumber(value);
  if (number === null || number !== Math.round(number)) {
    throw new Error(`字号需为 ${FONT_PERCENT_MIN}–${FONT_PERCENT_MAX} 之间、${FONT_PERCENT_STEP}% 的整数档位`);
  }
  const rounded = Math.round(number / FONT_PERCENT_STEP) * FONT_PERCENT_STEP;
  if (rounded !== number || rounded < FONT_PERCENT_MIN || rounded > FONT_PERCENT_MAX) {
    throw new Error(`字号需为 ${FONT_PERCENT_MIN}–${FONT_PERCENT_MAX} 之间、${FONT_PERCENT_STEP}% 的整数档位`);
  }
  return rounded;
}

function normalizeFontPercentOverride(value) {
  if (value === null || value === undefined) return null;
  return normalizeFontPercent(value);
}

// The ordered module list expresses both visibility and order. A non-array or
// unknown-only value falls back to the default four; an explicit [] is a real
// user layout and stays empty.
function normalizeWidgetModules(value) {
  if (!Array.isArray(value)) return [...DEFAULT_WIDGET_MODULES];
  const seen = new Set();
  const result = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !WIDGET_MODULE_IDS.has(entry)) continue;
    if (seen.has(entry)) continue;
    seen.add(entry);
    result.push(entry);
  }
  return result;
}

function normalizeHiddenIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length === 0 || entry.length > MAX_ID_LENGTH) continue;
    if (seen.has(entry)) continue;
    seen.add(entry);
    result.push(entry);
    if (result.length >= MAX_HIDDEN_IDS) break;
  }
  return result;
}

function normalizeVisibility(value) {
  const input = isRecord(value) ? value : {};
  return {
    hiddenCourseIds: normalizeHiddenIds(input.hiddenCourseIds),
    hiddenAssignmentIds: normalizeHiddenIds(input.hiddenAssignmentIds),
  };
}

function normalizeAppearance(value) {
  const input = isRecord(value) ? value : {};
  return {
    fontPercent: normalizeFontPercent(input.fontPercent) ?? DEFAULT_FONT_PERCENT,
  };
}

function normalizeWidgetBounds(type, value) {
  const meta = WIDGET_META[type];
  if (!meta) throw new Error(`未知桌面组件：${String(type)}`);
  return normalizeBoundsWithMeta(meta, value);
}

function normalizeBoundsWithMeta(meta, value) {
  const input = isRecord(value) ? value : {};
  return {
    x: input.x === null || input.x === undefined || finiteNumber(input.x) === null
      ? null
      : intInRange(input.x, null, -100000, 100000),
    y: input.y === null || input.y === undefined || finiteNumber(input.y) === null
      ? null
      : intInRange(input.y, null, -100000, 100000),
    width: intInRange(input.width, meta.defaultWidth, meta.minWidth, meta.maxWidth),
    height: intInRange(input.height, meta.defaultHeight, meta.minHeight, meta.maxHeight),
    collapsed: boolOr(input.collapsed, false),
  };
}

function normalizeLegacyBounds(type, value) {
  return normalizeBoundsWithMeta(LEGACY_META[type], value);
}

function normalizeDesktopWidgets(value) {
  const input = isRecord(value) ? value : {};
  const enabledInput = isRecord(input.enabled) ? input.enabled : {};
  const stateInput = isRecord(input.state) ? input.state : {};
  const viewInput = isRecord(input.view) ? input.view : {};
  const integrationInput = isRecord(input.desktopIntegration) ? input.desktopIntegration : {};
  const legacy = isRecord(input.legacyV1)
    ? {
        enabled: { ...(isRecord(input.legacyV1.enabled) ? input.legacyV1.enabled : {}) },
        state: { ...(isRecord(input.legacyV1.state) ? input.legacyV1.state : {}) },
      }
    : null;
  return {
    settingsVersion: SETTINGS_VERSION,
    enabled: { daily: boolOr(enabledInput.daily, true) },
    state: { daily: normalizeWidgetBounds("daily", stateInput.daily) },
    view: {
      todoRange: TODO_RANGES.has(viewInput.todoRange) ? viewInput.todoRange : "today",
      timelineRange: TIMELINE_RANGES.has(viewInput.timelineRange) ? viewInput.timelineRange : "week",
      fontPercentOverride: normalizeFontPercentOverride(viewInput.fontPercentOverride),
      modules: normalizeWidgetModules(viewInput.modules),
    },
    desktopIntegration: { enabled: boolOr(integrationInput.enabled, true) },
    migrationNoticePending: boolOr(input.migrationNoticePending, false),
    legacyV1: legacy,
  };
}

function usableLegacyBounds(type, value) {
  if (!isRecord(value)) return false;
  const width = finiteNumber(value.width);
  const height = finiteNumber(value.height);
  return width !== null && width > 0 && height !== null && height > 0;
}

// V1 -> V2 and V2 -> V3 settings migration. This runs before normalization.
function migrateDesktopWidgets(rawValue) {
  if (!isRecord(rawValue)) {
    return {
      settings: normalizeDesktopWidgets(null),
      migrated: false,
      hadLegacy: false,
      blocked: false,
      warning: null,
    };
  }
  const version = Number.isInteger(rawValue.settingsVersion) ? rawValue.settingsVersion : null;
  if (version !== null && version > SETTINGS_VERSION) {
    return {
      settings: normalizeDesktopWidgets(null),
      migrated: false,
      hadLegacy: false,
      blocked: true,
      warning: `桌面组件设置版本 ${version} 高于当前支持的 ${SETTINGS_VERSION}；不会覆盖该设置。`,
    };
  }
  if (version === SETTINGS_VERSION) {
    return {
      settings: normalizeDesktopWidgets(rawValue),
      migrated: false,
      hadLegacy: false,
      blocked: false,
      warning: null,
    };
  }

  // V2–V4 already use the single daily widget. Preserve its saved geometry,
  // view ranges and integration switch; the new V5 fields take their defaults.
  // V4 users never see the V1 "three widgets merged" notice.
  if (version === 2 || version === 3 || version === 4) {
    const priorState = isRecord(rawValue.state) && isRecord(rawValue.state.daily) ? rawValue.state.daily : {};
    const settings = normalizeDesktopWidgets({
      ...rawValue,
      settingsVersion: SETTINGS_VERSION,
      state: {
        ...rawValue.state,
        daily: {
          x: priorState.x,
          y: priorState.y,
          width: priorState.width,
          height: priorState.height,
          collapsed: priorState.collapsed,
        },
      },
    });
    return { settings, migrated: true, hadLegacy: false, blocked: false, warning: null, chosenBoundsType: "daily" };
  }

  const enabledInput = isRecord(rawValue.enabled) ? rawValue.enabled : {};
  const stateInput = isRecord(rawValue.state) ? rawValue.state : {};
  const hasLegacyConfig = Object.keys(enabledInput).length > 0 || Object.keys(stateInput).length > 0
    || LEGACY_WIDGET_TYPES.some((type) => isRecord(stateInput[type]));
  const oldEnabled = {};
  for (const type of LEGACY_WIDGET_TYPES) {
    oldEnabled[type] = boolOr(enabledInput[type], true);
  }
  const dailyEnabled = oldEnabled.gantt || oldEnabled.todo || oldEnabled.daily;

  const candidateOrder = [];
  if (oldEnabled.daily && usableLegacyBounds("daily", stateInput.daily)) candidateOrder.push("daily");
  if (oldEnabled.gantt && usableLegacyBounds("gantt", stateInput.gantt)) candidateOrder.push("gantt");
  if (oldEnabled.todo && usableLegacyBounds("todo", stateInput.todo)) candidateOrder.push("todo");
  if (usableLegacyBounds("daily", stateInput.daily) && !candidateOrder.includes("daily")) candidateOrder.push("daily");

  let chosenBounds = null;
  let chosenType = null;
  for (const type of candidateOrder) {
    chosenBounds = normalizeLegacyBounds(type, stateInput[type]);
    chosenType = type;
    break;
  }
  const dailyState = normalizeWidgetBounds("daily", chosenBounds || null);

  const settings = normalizeDesktopWidgets({
    settingsVersion: SETTINGS_VERSION,
    enabled: { daily: dailyEnabled },
    state: { daily: dailyState },
    view: {
      todoRange: rawValue.view?.todoRange,
      timelineRange: rawValue.view?.timelineRange,
      fontPercentOverride: rawValue.view?.fontPercentOverride,
      modules: rawValue.view?.modules,
    },
    desktopIntegration: {
      enabled: boolOr(rawValue.desktopIntegration?.enabled, true),
    },
    migrationNoticePending: hasLegacyConfig,
    legacyV1: {
      enabled: oldEnabled,
      state: {
        gantt: stateInput.gantt || null,
        todo: stateInput.todo || null,
        daily: stateInput.daily || null,
      },
    },
  });
  return {
    settings,
    migrated: true,
    hadLegacy: hasLegacyConfig,
    blocked: false,
    warning: null,
    chosenBoundsType: chosenType,
  };
}

function normalizeStartup(value) {
  const input = isRecord(value) ? value : {};
  const ids = Array.isArray(input.syncCourseIds)
    ? [...new Set(input.syncCourseIds.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 300))].slice(0, 1000)
    : [];
  return {
    launchAtLogin: boolOr(input.launchAtLogin, DEFAULT_STARTUP.launchAtLogin),
    showMainWindowOnLaunch: boolOr(input.showMainWindowOnLaunch, DEFAULT_STARTUP.showMainWindowOnLaunch),
    syncOnLaunch: boolOr(input.syncOnLaunch, DEFAULT_STARTUP.syncOnLaunch),
    syncCourseIds: ids,
    syncCourseIdsInitialized: boolOr(input.syncCourseIdsInitialized, false),
  };
}

function normalizeWeatherCache(value) {
  if (!isRecord(value)) return null;
  const temperature = finiteNumber(value.temperature);
  const weatherCode = finiteNumber(value.weatherCode);
  if (temperature === null && weatherCode === null) return null;
  return {
    provider: safeString(value.provider, 40) || "open-meteo",
    condition: safeString(value.condition, 40) || "未知",
    weatherCode: weatherCode === null ? null : Math.round(weatherCode),
    temperature: temperature === null ? null : Math.round(temperature * 10) / 10,
    apparentTemperature: finiteNumber(value.apparentTemperature) === null
      ? null
      : Math.round(finiteNumber(value.apparentTemperature) * 10) / 10,
    precipitation: finiteNumber(value.precipitation) === null
      ? null
      : Math.round(finiteNumber(value.precipitation) * 100) / 100,
    precipitationProbability: finiteNumber(value.precipitationProbability) === null
      ? null
      : Math.round(finiteNumber(value.precipitationProbability)),
    isDay: typeof value.isDay === "boolean" ? value.isDay : null,
    timezone: safeString(value.timezone, 80) || null,
    observedAt: isoOrNull(value.observedAt),
    fetchedAt: isoOrNull(value.fetchedAt) || new Date().toISOString(),
  };
}

function normalizeWeather(value) {
  const input = isRecord(value) ? value : {};
  const manualCityInput = isRecord(input.manualCity) ? input.manualCity : null;
  const manualCity = manualCityInput && CITY_ID_PATTERN.test(String(manualCityInput.id || ""))
    ? {
        id: String(manualCityInput.id),
        name: safeString(manualCityInput.name, 40) || String(manualCityInput.id),
      }
    : null;
  const locationInput = isRecord(input.lastLocation) ? input.lastLocation : null;
  const latitude = locationInput ? coordinate(locationInput.latitude, -90, 90) : null;
  const longitude = locationInput ? coordinate(locationInput.longitude, -180, 180) : null;
  return {
    enabled: boolOr(input.enabled, DEFAULT_WEATHER.enabled),
    useLocation: boolOr(input.useLocation, DEFAULT_WEATHER.useLocation),
    manualCity,
    lastLocation: latitude === null || longitude === null ? null : { latitude, longitude },
    cache: normalizeWeatherCache(input.cache),
    fetchedAt: isoOrNull(input.fetchedAt),
  };
}

function normalizeDailySuggestions(value) {
  const input = isRecord(value) ? value : {};
  const approved = Array.isArray(input.approvedExtensions)
    ? [...new Set(input.approvedExtensions.filter((entry) => typeof entry === "string" && entry.length <= 400))].slice(0, 100)
    : [];
  return {
    rotationEnabled: boolOr(input.rotationEnabled, DEFAULT_DAILY_SUGGESTIONS.rotationEnabled),
    intervalSeconds: intInRange(input.intervalSeconds, DEFAULT_DAILY_SUGGESTIONS.intervalSeconds, 4, 60),
    approvedExtensions: approved,
  };
}

function isKnownWidgetType(type) {
  return WIDGET_TYPES.includes(type);
}

function displayWorkArea(display) {
  const area = display && (display.workArea || display.bounds);
  if (!area || !Number.isFinite(area.width) || !Number.isFinite(area.height)) return null;
  return area;
}

function intersectionSize(left, right) {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  return { width, height };
}

// Resolve persisted widget geometry against the displays that exist right now.
// The saved position selects the target display first (largest intersection),
// then the desired DIP size is limited by that display's workArea. A workArea
// smaller than the widget minimum may temporarily shrink the client area; the
// saved expanded size stays untouched and returns on a larger display. A
// display removed since the last run falls back to the primary display.
function resolveWidgetBounds(type, state, displays, primaryDisplayId = null) {
  if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
  const meta = WIDGET_META[type];
  const safeState = normalizeWidgetBounds(type, state);
  const list = Array.isArray(displays)
    ? displays.filter((display) => displayWorkArea(display))
    : [];
  const primary = list.find((display) => display.id === primaryDisplayId) || list[0] || null;
  const fallbackArea = primary ? displayWorkArea(primary) : { x: 0, y: 0, width: 1280, height: 800 };

  if (!list.length) {
    const width = Math.max(1, Math.min(safeState.width, fallbackArea.width));
    const height = Math.max(1, Math.min(safeState.height, fallbackArea.height));
    const x = meta.anchor === "right"
      ? fallbackArea.x + fallbackArea.width - width - 24
      : fallbackArea.x + 24;
    return {
      x: Math.round(Math.max(fallbackArea.x, Math.min(x, fallbackArea.x + fallbackArea.width - width))),
      y: Math.round(Math.max(fallbackArea.y, Math.min(fallbackArea.y + 24, fallbackArea.y + fallbackArea.height - height))),
      width: Math.round(width),
      height: Math.round(height),
      collapsed: safeState.collapsed,
    };
  }

  const desired = { width: safeState.width, height: safeState.height };
  let area = fallbackArea;
  let useSavedPosition = safeState.x !== null && safeState.y !== null;
  if (useSavedPosition) {
    const candidate = { x: safeState.x, y: safeState.y, width: desired.width, height: desired.height };
    let best = null;
    let bestArea = 0;
    for (const display of list) {
      const displayArea = displayWorkArea(display);
      const overlap = intersectionSize(candidate, displayArea);
      const areaSize = overlap.width * overlap.height;
      if (areaSize > bestArea) {
        best = displayArea;
        bestArea = areaSize;
      }
    }
    const visibleEnough = best
      && intersectionSize(candidate, best).width >= Math.min(80, desired.width)
      && intersectionSize(candidate, best).height >= Math.min(48, desired.height);
    if (visibleEnough) area = best;
    else useSavedPosition = false;
  }
  if (!useSavedPosition) area = fallbackArea;

  // Shrink only when the target work area is smaller than the preference.
  const width = Math.max(1, Math.min(desired.width, area.width));
  const height = Math.max(1, Math.min(desired.height, area.height));
  let x;
  let y;
  if (useSavedPosition) {
    x = safeState.x;
    y = safeState.y;
  } else {
    x = meta.anchor === "right" ? area.x + area.width - width - 24 : area.x + 24;
    y = area.y + 24;
  }
  const maxX = area.x + Math.max(0, area.width - width);
  const maxY = area.y + Math.max(0, area.height - height);
  return {
    x: Math.round(Math.min(Math.max(x, area.x), maxX)),
    y: Math.round(Math.min(Math.max(y, area.y), maxY)),
    width: Math.round(width),
    height: Math.round(height),
    collapsed: safeState.collapsed,
  };
}

function displayRect(display) {
  const rect = display && (display.bounds || display.workArea);
  if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)
    || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return null;
  return rect;
}

function chooseSnapDisplay(bounds, displays) {
  const list = Array.isArray(displays) ? displays.map(displayRect).filter(Boolean) : [];
  if (!list.length) return null;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  let containing = null;
  let containingArea = 0;
  let best = null;
  let bestArea = 0;
  for (const display of list) {
    const overlap = intersectionSize(bounds, display);
    const area = overlap.width * overlap.height;
    if (area > bestArea) {
      best = display;
      bestArea = area;
    }
    if (centerX >= display.x && centerX <= display.x + display.width
      && centerY >= display.y && centerY <= display.y + display.height
      && area >= containingArea) {
      containing = display;
      containingArea = area;
    }
  }
  return containing || best;
}

// Snap only when the release position is already close to a display edge.
// display.bounds is used deliberately (not workArea) so the taskbar is part of
// the desktop boundary.
function snapBoundsToDisplay(bounds, displays, threshold = 12) {
  if (!isRecord(bounds) || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)
    || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return { ...bounds };
  const limit = Math.max(0, Number.isFinite(Number(threshold)) ? Number(threshold) : 12);
  const display = chooseSnapDisplay(bounds, displays);
  if (!display) return { ...bounds };
  const xCandidates = [
    { edge: "left", distance: Math.abs(bounds.x - display.x), value: display.x },
    { edge: "right", distance: Math.abs(display.x + display.width - (bounds.x + bounds.width)), value: display.x + display.width - bounds.width },
  ].sort((left, right) => left.distance - right.distance || (left.edge === "left" ? -1 : 1));
  const yCandidates = [
    { edge: "top", distance: Math.abs(bounds.y - display.y), value: display.y },
    { edge: "bottom", distance: Math.abs(display.y + display.height - (bounds.y + bounds.height)), value: display.y + display.height - bounds.height },
  ].sort((left, right) => left.distance - right.distance || (left.edge === "top" ? -1 : 1));
  const result = { ...bounds };
  if (xCandidates[0].distance <= limit) result.x = Math.round(xCandidates[0].value);
  if (yCandidates[0].distance <= limit) result.y = Math.round(yCandidates[0].value);
  return result;
}

function clampBoundsToDisplay(bounds, displays) {
  if (!isRecord(bounds) || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)
    || !Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return { ...bounds };
  const display = chooseSnapDisplay(bounds, displays);
  if (!display) return { ...bounds };
  const width = Math.min(bounds.width, display.width);
  const height = Math.min(bounds.height, display.height);
  return {
    x: Math.round(Math.min(Math.max(bounds.x, display.x), display.x + display.width - width)),
    y: Math.round(Math.min(Math.max(bounds.y, display.y), display.y + display.height - height)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

// First launch selection: an uninitialized empty list means "all known
// courses", while an initialized empty list is an explicit user choice.
function selectLaunchCourseIds(courses, startup) {
  const settings = normalizeStartup(startup);
  const allIds = [...new Set((Array.isArray(courses) ? courses : [])
    .map((course) => (course && typeof course.id === "string" ? course.id : ""))
    .filter(Boolean))];
  if (!settings.syncCourseIdsInitialized) {
    return { ids: allIds, initialized: true, changed: true };
  }
  const selected = new Set(settings.syncCourseIds);
  return {
    ids: allIds.filter((id) => selected.has(id)),
    initialized: true,
    changed: false,
  };
}

module.exports = {
  WIDGET_TYPES,
  LEGACY_WIDGET_TYPES,
  WIDGET_MODULES,
  SETTINGS_VERSION,
  FONT_PERCENT_MIN,
  FONT_PERCENT_MAX,
  FONT_PERCENT_STEP,
  DEFAULT_FONT_PERCENT,
  WIDGET_META,
  DEFAULT_DESKTOP_WIDGETS,
  DEFAULT_STARTUP,
  DEFAULT_WEATHER,
  DEFAULT_DAILY_SUGGESTIONS,
  DEFAULT_APPEARANCE,
  DEFAULT_VISIBILITY,
  isKnownWidgetType,
  normalizeWidgetBounds,
  normalizeDesktopWidgets,
  normalizeWidgetModules,
  normalizeVisibility,
  normalizeAppearance,
  normalizeFontPercent,
  normalizeFontPercentOverride,
  validateFontPercent,
  normalizeStartup,
  normalizeWeather,
  normalizeWeatherCache,
  normalizeDailySuggestions,
  resolveWidgetBounds,
  clampBoundsToDisplay,
  snapBoundsToDisplay,
  selectLaunchCourseIds,
  migrateDesktopWidgets,
};
