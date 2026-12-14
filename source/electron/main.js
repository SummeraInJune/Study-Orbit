const { app, BrowserWindow, ipcMain, session, Tray, Menu, nativeImage, screen } = require("electron");
const path = require("node:path");
const { AuthVault, cookieUrl } = require("./vault");
const { checkLogin } = require("./adapters/auth");
const { LocalStore } = require("./store");
const { collectCourses } = require("./adapters/courses");
const { collectWorkList } = require("./adapters/work-list");
const { readWorkTime, extractWorkContent, isAllowedWorkUrl } = require("./adapters/work-detail");
const {
  shouldReadWorkTime,
  runWithConcurrency,
  classifyTimeError,
  TIME_READ_CONCURRENCY,
} = require("./work-time-sync");
const { normalizeTodoCreate, normalizeTodoUpdate, isTodoId } = require("./todo-utils");
const { normalizeHabitInput, normalizeSchedule, localDate, nextDate, validDate, isScheduled, validateHabitId } = require("./habit-utils");
const {
  WIDGET_TYPES,
  WIDGET_META,
  isKnownWidgetType,
  normalizeDesktopWidgets,
  normalizeStartup,
  normalizeWeather,
  normalizeWeatherCache,
  normalizeDailySuggestions,
  normalizeVisibility,
  normalizeAppearance,
  validateFontPercent,
  selectLaunchCourseIds,
  migrateDesktopWidgets,
} = require("./desktop-settings");
const {
  filterCourses,
  filterAssignments,
  buildVisibilityCatalog,
} = require("./visibility");
const { WidgetManager } = require("./widget-manager");
const { DesktopHost } = require("./desktop-host");
const {
  isAutostartArgv,
  loginItemStatus,
  setLoginItemEnabled,
  shouldShowMainWindowOnStart,
} = require("./startup");
const { OpenMeteoProvider } = require("./weather/provider");
const { listCities, findCity } = require("./weather/cities");
const { shouldRefreshWeather, weatherIsStale } = require("./weather/cache");

const devUrl = process.env.ASSIGNMENT_ASSISTANT_DEV_URL || "http://localhost:5181";
const LOGIN_URL = "https://passport2.chaoxing.com/login?fid=12&space=2";
const IS_AUTOSTART = isAutostartArgv(process.argv);
const SKIP_AUTO_LOGIN = process.env.ASSIGNMENT_ASSISTANT_SKIP_LOGIN === "1";
const SKIP_LAUNCH_SYNC = process.env.ASSIGNMENT_ASSISTANT_SKIP_LAUNCH_SYNC === "1";
const SKIP_AUTH_CHECK = process.env.ASSIGNMENT_ASSISTANT_SKIP_AUTH_CHECK === "1";

// Debug/test hook: point the app at an isolated userData directory. Unset in
// normal use, so the production %APPDATA% store is never selected by accident.
const userDataOverride = process.env.ASSIGNMENT_ASSISTANT_USER_DATA;
// Keep existing profiles and session storage across the product rename.
{
  const resolvedUserData = userDataOverride
    ? path.resolve(userDataOverride)
    : path.join(app.getPath("appData"), "学习通作业规划助手");
  app.setPath("userData", resolvedUserData);
  app.setPath("sessionData", resolvedUserData);
}

let mainWindow = null;
let loginWindow = null;
let authSession = null;
let vault = null;
let store = null;
let workWindow = null;
let tray = null;
let widgetManager = null;
let desktopSettings = null;
let desktopMigration = { migrated: false, hadLegacy: false, blocked: false, warning: null, persistenceError: null };
let quitting = false;
let authCheckInFlight = null;
let loginCheckTimer = null;
let loginClosingAfterSuccess = false;
let loginCheckCooldownUntil = 0;
let launchSyncStarted = false;
let pendingShowMain = false;
let weatherInFlight = null;
let weatherGeneration = 0;
const weatherProvider = new OpenMeteoProvider();
let launchSyncState = {
  running: false,
  completed: false,
  startedAt: null,
  finishedAt: null,
  courses: [],
  results: [],
  error: null,
};

function loadRenderer(win) {
  if (app.isPackaged) {
    win.loadFile(path.join(__dirname, "../dist/index.html"));
    return;
  }
  win.loadURL(devUrl);
}

function allAppWindows() {
  const windows = [mainWindow, loginWindow, workWindow];
  if (widgetManager) {
    for (const win of widgetManager.windows.values()) windows.push(win);
  }
  return windows.filter((win) => win && !win.isDestroyed());
}

function broadcast(channel, payload) {
  for (const win of allAppWindows()) {
    try {
      win.webContents.send(channel, payload);
    } catch {
      // A closing window should not interrupt the remaining recipients.
    }
  }
}

function notifyDataChanged(kind) {
  broadcast("data:changed", { kind });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(true);
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function navigateMain(view, options = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(true);
  }
  const send = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send("ui:navigate", { view, ...options });
    } catch {
      // The navigation hint is best effort; the window still opened.
    }
  };
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", send);
  } else {
    send();
  }
}

function openSettingsFromRenderer() {
  showMainWindow();
  navigateMain("settings");
  return true;
}

function createMainWindow(showNow = false) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (showNow) showMainWindow();
    return mainWindow;
  }
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    title: "学习帮",
    icon: path.join(__dirname, "../build/icon.ico"),
    backgroundColor: "#0b1220",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once("ready-to-show", () => {
    if (!quitting && showNow) showMainWindow();
  });
  loadRenderer(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  return mainWindow;
}

function trayIcon() {
  const ico = path.join(__dirname, "../build/icon.ico");
  const png = path.join(__dirname, "../build/icon.png");
  const image = nativeImage.createFromPath(process.platform === "win32" ? ico : png);
  if (!image.isEmpty()) return image;
  return nativeImage.createFromPath(png);
}

function rebuildTrayMenu() {
  if (!tray) return;
  let enabled = true;
  let widgetError = null;
  let widgetVisible = false;
  if (widgetManager) {
    const snapshot = widgetManager.snapshot();
    enabled = snapshot.enabled.daily === true;
    widgetError = snapshot.errors.daily || null;
    widgetVisible = snapshot.visible.daily === true;
  }
  const dailyItem = enabled
    ? {
        label: `${widgetVisible ? "隐藏" : "显示"}日常组件${widgetError ? "（异常）" : ""}`,
        click: () => {
          try {
            if (widgetVisible) widgetManager.hide("daily");
            else widgetManager.show("daily");
            widgetManager.flushBounds();
          } catch (error) {
            console.error("[widgets:tray]", error.message);
          }
          rebuildTrayMenu();
        },
      }
    : {
        label: "日常组件已关闭（去设置启用）",
        click: () => {
          showMainWindow();
          navigateMain("settings");
        },
      };
  const menu = Menu.buildFromTemplate([
    { label: "打开主窗口", click: () => showMainWindow() },
    dailyItem,
    {
      label: "设置",
      click: () => {
        showMainWindow();
        navigateMain("settings");
      },
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        quitApplication();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  if (tray) return;
  const image = trayIcon();
  if (image.isEmpty()) {
    console.error("[tray] 图标资源为空，无法创建系统托盘");
    return;
  }
  tray = new Tray(image);
  tray.setToolTip("学习帮");
  tray.on("click", () => showMainWindow());
  rebuildTrayMenu();
}

function quitApplication() {
  if (quitting) return;
  quitting = true;
  if (widgetManager) {
    widgetManager.flushBounds();
    widgetManager.destroyAll();
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  app.quit();
}

function loadDesktopSettings() {
  const rawWidgets = store.getSetting("desktopWidgets", null);
  const migration = migrateDesktopWidgets(rawWidgets);
  desktopMigration = {
    migrated: migration.migrated,
    hadLegacy: migration.hadLegacy,
    blocked: migration.blocked,
    warning: migration.warning,
    persistenceError: null,
  };
  let memoryWidgets = migration.settings;
  if (migration.migrated && !migration.blocked) {
    try {
      store.setSetting("desktopWidgets", migration.settings);
    } catch (error) {
      desktopMigration.persistenceError = error.message;
      memoryWidgets = { ...migration.settings, migrationNoticePending: false };
    }
  }
  return {
    desktopWidgets: memoryWidgets,
    startup: normalizeStartup(store.getSetting("startup", null)),
    weather: normalizeWeather(store.getSetting("weather", null)),
    dailySuggestions: normalizeDailySuggestions(store.getSetting("dailySuggestions", null)),
    appearance: normalizeAppearance(store.getSetting("appearance", null)),
    visibility: normalizeVisibility(store.getSetting("visibility", null)),
  };
}

function persistDomain(domain, value) {
  store.setSetting(domain, value);
  desktopSettings[domain] = value;
  return value;
}

function saveWidgetSettings(next) {
  if (desktopMigration.blocked) throw new Error(desktopMigration.warning || "桌面组件设置版本不兼容，未写入。");
  const normalized = normalizeDesktopWidgets(next);
  persistDomain("desktopWidgets", normalized);
  return normalized;
}

function publicWeatherSettings() {
  const weather = desktopSettings.weather;
  return {
    enabled: weather.enabled,
    useLocation: weather.useLocation,
    manualCity: weather.manualCity,
    hasLocation: Boolean(weather.lastLocation),
    cache: weather.cache,
    fetchedAt: weather.fetchedAt,
  };
}

function publicStartupSettings() {
  return {
    settings: desktopSettings.startup,
    loginItem: loginItemStatus(app),
    platform: process.platform,
    autostartLaunch: IS_AUTOSTART,
  };
}

function broadcastDesktopState() {
  broadcast("desktop:changed", {
    widgets: widgetManager ? widgetManager.snapshot() : null,
    weather: publicWeatherSettings(),
    launchSync: launchSyncState,
  });
}

function fillCredentialsScript(username, password) {
  return `(() => {
    const visible = Array.prototype.slice.call(document.querySelectorAll("input")).filter((input) => {
      return input.offsetParent !== null && !input.disabled && input.type !== "hidden";
    });
    const passwordInput = visible.find((input) => input.type === "password");
    const usernameInput = visible.find((input) => input.type === "text" || input.type === "tel" || input.type === "email" || !input.type);
    if (!passwordInput || !usernameInput) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(usernameInput, ${JSON.stringify(username)});
    setter.call(passwordInput, ${JSON.stringify(password)});
    usernameInput.dispatchEvent(new Event("input", { bubbles: true }));
    usernameInput.dispatchEvent(new Event("change", { bubbles: true }));
    passwordInput.dispatchEvent(new Event("input", { bubbles: true }));
    passwordInput.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`;
}

function openWorkDetailWindow(item) {
  if (!item || typeof item !== "object" || !item.id || !isAllowedWorkUrl(item.detailUrl)) {
    return { ok: false, error: "只允许打开课程作业详情地址" };
  }
  if (!workWindow || workWindow.isDestroyed()) {
    workWindow = new BrowserWindow({
      width: 1180,
      height: 860,
      minWidth: 960,
      minHeight: 640,
      title: "作业详情 - 内置浏览器",
      icon: path.join(__dirname, "../build/icon.ico"),
      autoHideMenuBar: true,
      parent: mainWindow || undefined,
      webPreferences: {
        session: authSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
  }
  const win = workWindow;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    try {
      const parsed = new URL(url);
      if (!["mooc1.chaoxing.com", "mooc2-ans.chaoxing.com", "passport2.chaoxing.com"].includes(parsed.hostname)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
  return new Promise((resolve) => {
    let settled = false;
    let started = false;
    let closed = false;
    const complete = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const cancel = () => complete({ ok: false, canceled: true, tag: "closed", error: null });
    const finish = async (tag) => {
      if (settled) return;
      if (closed || win.isDestroyed()) {
        cancel();
        return;
      }
      if (started) return;
      started = true;
      try {
        const content = await extractWorkContent(win.webContents);
        if (closed || win.isDestroyed()) {
          cancel();
          return;
        }
        const updated = store.updateAssignment(item.id, {
          contentText: content.contentText,
          contentSource: content.contentSource,
          contentReadAt: content.contentReadAt,
          images: content.images,
          attachments: content.attachments,
          detailUrl: win.webContents.getURL() || item.detailUrl,
        });
        complete({ ok: true, tag, item: updated, warnings: content.warnings, error: null });
      } catch (error) {
        if (closed || win.isDestroyed()) cancel();
        else complete({ ok: false, tag, canceled: false, error: error.message });
      }
    };
    win.once("closed", () => {
      closed = true;
      if (workWindow === win) workWindow = null;
      cancel();
    });
    win.webContents.once("did-finish-load", () => finish("finished"));
    win.webContents.once("did-fail-load", () => finish("failed"));
    win.loadURL(item.detailUrl).catch(() => finish("load-error"));
  });
}

function closeLoginAfterSuccess() {
  if (!loginWindow || loginWindow.isDestroyed()) return;
  loginClosingAfterSuccess = true;
  loginWindow.close();
}

function stopLoginPolling() {
  if (loginCheckTimer) clearInterval(loginCheckTimer);
  loginCheckTimer = null;
}

function scheduleLoginCheck(delayMs = 900) {
  if (quitting || !loginWindow || loginWindow.isDestroyed()) return;
  if (Date.now() < loginCheckCooldownUntil) return;
  loginCheckCooldownUntil = Date.now() + 2500;
  setTimeout(() => {
    if (quitting || !loginWindow || loginWindow.isDestroyed()) return;
    checkAuthAfterLogin().then((result) => {
      if (result?.loggedIn) {
        closeLoginAfterSuccess();
        maybeRunLaunchSync();
      }
    });
  }, delayMs);
}

function openLoginWindow() {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show();
    loginWindow.focus();
    return true;
  }
  loginWindow = new BrowserWindow({
    width: 1060,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: "学习通官方登录",
    icon: path.join(__dirname, "../build/icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      session: authSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  loginWindow.loadURL(LOGIN_URL);
  loginWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let filled = false;
  loginWindow.webContents.on("did-finish-load", async () => {
    if (filled) return;
    filled = true;
    const credentials = vault.loadCredentials();
    if (!credentials) return;
    try {
      await loginWindow.webContents.executeJavaScript(
        fillCredentialsScript(credentials.username, credentials.password),
        true,
      );
    } catch {
      // Auto-fill is best effort; the official page remains usable manually.
    }
  });
  loginWindow.webContents.on("did-navigate", () => scheduleLoginCheck(1200));
  loginWindow.webContents.on("did-finish-load", () => scheduleLoginCheck(1200));
  stopLoginPolling();
  loginCheckTimer = setInterval(() => scheduleLoginCheck(300), 8000);
  loginWindow.on("closed", () => {
    loginWindow = null;
    stopLoginPolling();
    const shouldCheck = !loginClosingAfterSuccess;
    loginClosingAfterSuccess = false;
    if (shouldCheck) {
      checkAuthAfterLogin().then((result) => {
        if (result?.loggedIn) maybeRunLaunchSync();
      });
    }
  });
  return true;
}

async function restoreCookies() {
  const cookies = vault.loadCookies();
  if (!cookies.length) return { restored: 0, error: null };
  let restored = 0;
  const errors = [];
  for (const cookie of cookies) {
    try {
      const { url: _ignored, ...rest } = cookie;
      await authSession.cookies.set({
        ...rest,
        url: cookieUrl(cookie),
      });
      restored += 1;
    } catch (error) {
      errors.push(error.message);
    }
  }
  return {
    restored,
    error: errors.length ? `部分 Cookie 恢复失败：${errors[0]}` : null,
  };
}

async function checkAuth() {
  const result = await checkLogin(authSession);
  if (!result.loggedIn) return { ...result, cookieSaved: 0, cookieSaveError: null };
  try {
    const cookies = await authSession.cookies.get({});
    const saved = vault.saveCookies(cookies);
    return { ...result, cookieSaved: saved, cookieSaveError: null };
  } catch (error) {
    return { ...result, cookieSaved: 0, cookieSaveError: error.message };
  }
}

function notifyAuthChanged(payload) {
  broadcast("auth:changed", payload);
}

// Closing the official login window is the clearest success signal available
// without inspecting account data. Save cookies once, without overlapping with
// another background check.
function checkAuthAfterLogin() {
  if (quitting) return Promise.resolve(null);
  if (authCheckInFlight) return authCheckInFlight;
  authCheckInFlight = (async () => {
    try {
      const result = await checkAuth();
      if (result.loggedIn) {
        notifyAuthChanged({
          loggedIn: true,
          cookieSaved: result.cookieSaved || 0,
          error: result.cookieSaveError || null,
        });
      }
      return result;
    } catch (error) {
      return { loggedIn: false, error: error.message };
    } finally {
      authCheckInFlight = null;
    }
  })();
  return authCheckInFlight;
}

function clearLiveSession() {
  return Promise.all([authSession.clearStorageData(), authSession.clearCache()]);
}

function persistWeather(next) {
  const normalized = normalizeWeather(next);
  persistDomain("weather", normalized);
  broadcast("weather:changed", { settings: publicWeatherSettings() });
  broadcastDesktopState();
  return normalized;
}

function weatherTarget(weather) {
  if (weather.useLocation) {
    if (!weather.lastLocation) return { type: "needs-location" };
    return {
      type: "location",
      latitude: weather.lastLocation.latitude,
      longitude: weather.lastLocation.longitude,
    };
  }
  if (weather.manualCity) {
    const city = findCity(weather.manualCity.id);
    if (city) return { type: "city", city };
  }
  return { type: "needs-city" };
}

async function getCurrentWeather({ force = false } = {}) {
  const weather = desktopSettings.weather;
  if (!weather.enabled) {
    return { status: "disabled", weather: weather.cache, settings: publicWeatherSettings(), error: null };
  }
  const target = weatherTarget(weather);
  if (target.type === "needs-location" || target.type === "needs-city") {
    return { status: target.type, weather: null, settings: publicWeatherSettings(), error: null };
  }
  const fetchedAt = weather.cache?.fetchedAt || weather.fetchedAt;
  if (!force && weather.cache && !shouldRefreshWeather(fetchedAt)) {
    const stale = weatherIsStale(fetchedAt);
    return { status: "ok", weather: { ...weather.cache, stale }, settings: publicWeatherSettings(), error: null };
  }
  const generation = weatherGeneration;
  if (weatherInFlight && weatherInFlight.generation === generation) return weatherInFlight.promise;
  let task;
  task = (async () => {
    try {
      const current = target.type === "city"
        ? await weatherProvider.getCurrentByCity(target.city)
        : await weatherProvider.getCurrentByCoordinates({
            latitude: target.latitude,
            longitude: target.longitude,
          });
      if (generation !== weatherGeneration) {
        return {
          status: "superseded",
          weather: desktopSettings.weather.cache,
          settings: publicWeatherSettings(),
          error: "天气位置已更新，请刷新。",
        };
      }
      const cache = normalizeWeatherCache(current);
      persistWeather({
        ...desktopSettings.weather,
        cache,
        fetchedAt: cache.fetchedAt,
      });
      return {
        status: "ok",
        weather: { ...cache, stale: false },
        settings: publicWeatherSettings(),
        error: null,
      };
    } catch (error) {
      const cached = desktopSettings.weather.cache;
      return {
        status: cached ? "stale" : "error",
        weather: cached ? { ...cached, stale: true } : null,
        settings: publicWeatherSettings(),
        error: error?.message || "天气获取失败",
      };
    } finally {
      if (weatherInFlight?.promise === task) weatherInFlight = null;
    }
  })();
  weatherInFlight = { generation, promise: task };
  return task;
}

function setWeatherLocationMode(useLocation, consent) {
  const enabled = useLocation === true;
  if (enabled && consent !== true) {
    return { ok: false, error: "请先确认定位数据用途，再开启定位。" };
  }
  weatherGeneration += 1;
  weatherInFlight = null;
  const current = desktopSettings.weather;
  const keepCache = enabled
    ? current.useLocation && Boolean(current.lastLocation)
    : !current.useLocation;
  const next = normalizeWeather({
    ...current,
    useLocation: enabled,
    lastLocation: enabled ? current.lastLocation : null,
    cache: keepCache ? current.cache : null,
    fetchedAt: keepCache ? current.fetchedAt : null,
  });
  persistWeather(next);
  return { ok: true, settings: publicWeatherSettings() };
}

function setWeatherCity(cityId) {
  if (typeof cityId !== "string") return { ok: false, error: "城市参数无效" };
  const city = findCity(cityId);
  if (!city) return { ok: false, error: "未知城市，请从列表中选择" };
  weatherGeneration += 1;
  weatherInFlight = null;
  persistWeather({
    ...desktopSettings.weather,
    useLocation: false,
    manualCity: { id: city.id, name: city.name },
    lastLocation: null,
    cache: null,
    fetchedAt: null,
  });
  return getCurrentWeather({ force: true }).then((result) => ({ ok: true, ...result }));
}

function setWeatherLocation(latitude, longitude) {
  if (!desktopSettings.weather.useLocation) {
    return { ok: false, error: "定位已关闭，请先开启定位或选择城市。" };
  }
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { ok: false, error: "定位坐标无效" };
  }
  weatherGeneration += 1;
  weatherInFlight = null;
  persistWeather({
    ...desktopSettings.weather,
    lastLocation: { latitude: lat, longitude: lon },
    cache: null,
    fetchedAt: null,
  });
  return getCurrentWeather({ force: true }).then((result) => ({ ok: true, ...result }));
}

function clearWeatherLocation() {
  weatherGeneration += 1;
  weatherInFlight = null;
  const current = desktopSettings.weather;
  persistWeather({
    ...current,
    useLocation: false,
    lastLocation: null,
    cache: null,
    fetchedAt: null,
  });
  return { ok: true, settings: publicWeatherSettings() };
}

function setWeatherEnabled(enabled) {
  weatherGeneration += 1;
  weatherInFlight = null;
  persistWeather({ ...desktopSettings.weather, enabled: enabled === true });
  return { ok: true, settings: publicWeatherSettings() };
}

function normalizeManualTask(input) {
  if (!input || typeof input !== "object") throw new Error("任务数据无效");
  const title = String(input.title || "").trim().slice(0, 120);
  const tag = String(input.tag || "").trim().slice(0, 20);
  const note = String(input.note || "").trim().slice(0, 2000);
  const startTime = String(input.startTime || "").trim();
  const endTime = String(input.endTime || "").trim();
  const start = Date.parse(startTime.replace(" ", "T"));
  const end = Date.parse(endTime.replace(" ", "T"));
  if (!title) throw new Error("任务名称不能为空");
  if (!tag) throw new Error("标签不能为空");
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("起止时间格式无效");
  if (end < start) throw new Error("截止时间不能早于开始时间");
  return { title, tag, note, startTime, endTime, color: String(input.color || "#a78bfa").slice(0, 30) };
}

function normalizeManualTaskIds(value) {
  if (!Array.isArray(value)) throw new Error("任务 ID 列表无效");
  const ids = [...new Set(value)];
  if (ids.length === 0) throw new Error("未选择任务");
  if (ids.length > 1000) throw new Error("一次最多处理 1000 条任务");
  if (ids.some((id) => typeof id !== "string" || !id.startsWith("manual:"))) throw new Error("任务 ID 无效");
  return ids;
}

function normalizeManualTag(value) {
  const tag = String(value ?? "").trim();
  if (!tag) throw new Error("标签不能为空");
  if (tag.length > 20) throw new Error("标签最多 20 字");
  return tag;
}

// Converts a detail read into a store patch. Empty fields are omitted so a
// failed refresh never erases a previously known higher-priority time.
function timeAttemptPatch(detail) {
  const at = new Date().toISOString();
  const status = detail.status || "empty";
  const patch = { timeAttemptAt: at, timeAttemptStatus: status, timeAttemptError: null };
  if (detail.startTime) patch.startTime = detail.startTime;
  if (detail.deadline) patch.deadline = detail.deadline;
  if (detail.startTime && detail.deadline && detail.timeSource) patch.timeSource = detail.timeSource;
  if (status === "complete") patch.timeReadAt = at;
  return patch;
}

function courseUrlError(course) {
  if (!course || typeof course.url !== "string" || typeof course.id !== "string") return "课程参数无效";
  let parsed;
  try {
    parsed = new URL(course.url);
  } catch {
    return "课程地址无效";
  }
  const allowedHosts = new Set(["mooc1.chaoxing.com", "mooc2-ans.chaoxing.com"]);
  if (!allowedHosts.has(parsed.hostname) || !/\/visit\/stucoursemiddle|\/mooc2-ans\/mycourse\/stu/.test(parsed.pathname)) {
    return "只允许读取课程页地址";
  }
  return null;
}

async function performCourseSync(course, onProgress = () => {}) {
  const syncStartedAt = Date.now();
  const emitProgress = (payload) => {
    try {
      onProgress(payload);
    } catch {
      // Progress is best effort; the final summary is returned anyway.
    }
  };
  try {
    const maxWorks = Math.max(1, Number(store.getSetting("maxWorksPerCourse", 50)) || 50);
    const result = await collectWorkList(authSession, course.url, course.id, { maxWorks });
    if (result.loginRequired) {
      return {
        ok: false,
        loginRequired: true,
        warning: result.warning,
        stage: result.stage || null,
        timings: result.timings || null,
        error: null,
      };
    }
    const listMs = result.timings?.totalMs ?? Date.now() - syncStartedAt;
    const merged = store.mergeAssignments(course, result.items);

    const timeStats = { complete: 0, partial: 0, empty: 0, "auth-required": 0, "page-error": 0, error: 0 };
    const timeWarnings = [];
    let timeRead = 0;
    let timeSkipped = 0;
    let timeAttempts = 0;
    let timeNotAttempted = 0;
    let timeLoginRequired = false;
    let detailWallMs = 0;

    if (store.getSetting("autoReadWorkTime", true) !== false) {
      const stored = new Map(store.listAssignments(course.id).map((item) => [item.id, item]));
      const candidates = [];
      for (const item of result.items) {
        if (!item.detailUrl) continue;
        const current = stored.get(item.id) || null;
        if (shouldReadWorkTime(item, current)) candidates.push({ item, current });
        else timeSkipped += 1;
      }

      const total = candidates.length;
      let done = 0;
      const sendProgress = (value) => {
        emitProgress({ courseId: course.id, phase: "details", done: value, total });
      };
      if (total > 0) sendProgress(0);
      const detailStartedAt = Date.now();
      const outcomes = await runWithConcurrency(candidates, TIME_READ_CONCURRENCY, async ({ item, current }) => {
        const startedAt = Date.now();
        let outcome;
        try {
          const detail = await readWorkTime(authSession, item.detailUrl, {
            deadline: item.deadline || current?.deadline,
            startTime: item.startTime || current?.startTime,
            collectedAt: item.collectedAt || current?.collectedAt,
          });
          outcome = {
            ok: true,
            detail,
            elapsedMs: Date.now() - startedAt,
            stopQueue: detail.status === "auth-required",
          };
        } catch (error) {
          const status = classifyTimeError(error);
          outcome = {
            ok: false,
            status,
            message: error.message,
            elapsedMs: Date.now() - startedAt,
            stopQueue: status === "auth-required",
          };
        }
        done += 1;
        sendProgress(done);
        return outcome;
      });
      detailWallMs = Date.now() - detailStartedAt;

      for (let index = 0; index < candidates.length; index += 1) {
        const outcome = outcomes[index];
        if (!outcome) {
          timeNotAttempted += 1;
          continue;
        }
        const item = candidates[index].item;
        timeAttempts += 1;
        const status = outcome.ok ? outcome.detail.status : outcome.status;
        const bucket = Object.prototype.hasOwnProperty.call(timeStats, status) ? status : "error";
        timeStats[bucket] += 1;

        if (outcome.ok) {
          try {
            store.updateAssignment(item.id, timeAttemptPatch(outcome.detail));
          } catch (error) {
            timeWarnings.push(`本地数据写入失败：${error.message}`);
          }
          if (status === "complete") timeRead += 1;
          if (status === "auth-required") timeLoginRequired = true;
          for (const warning of outcome.detail.warnings) {
            timeWarnings.push(`${item.title || "未命名作业"}：${warning}`);
          }
        } else {
          try {
            store.updateAssignment(item.id, {
              timeAttemptAt: new Date().toISOString(),
              timeAttemptStatus: bucket,
              timeAttemptError: String(outcome.message || "").slice(0, 200),
            });
          } catch {
            // Keep the sync summary usable even if the local store is read-only.
          }
          if (status === "auth-required") timeLoginRequired = true;
          timeWarnings.push(`${item.title || "未命名作业"}：${outcome.message}`);
        }
      }
    }

    const timeFailed = timeStats.empty + timeStats["page-error"] + timeStats.error;
    const warnings = [];
    if (result.truncated) warnings.push(`本次按上限读取 ${maxWorks} 条，另有 ${result.truncated} 条未读取。`);
    if (result.warning) warnings.push(result.warning);
    if (timeLoginRequired) warnings.push("登录已失效，已停止读取剩余作业时间。");

    const timings = {
      listMs,
      detailMs: detailWallMs,
      totalMs: Date.now() - syncStartedAt,
      rows: result.items.length,
      candidates: timeAttempts + timeNotAttempted,
      attempts: timeAttempts,
      skipped: timeSkipped,
      notAttempted: timeNotAttempted,
      concurrency: TIME_READ_CONCURRENCY,
      timeStatus: timeStats,
      list: result.timings || null,
    };
    console.info(
      `[works:sync] list=${timings.listMs}ms detail=${timings.detailMs}ms total=${timings.totalMs}ms rows=${timings.rows} candidates=${timings.candidates} attempts=${timings.attempts} skipped=${timings.skipped} status=${JSON.stringify(timeStats)}`,
    );

    return {
      ok: true,
      ...merged,
      timeRead,
      timeFailed,
      timeSkipped,
      timeStats,
      timeWarnings: timeWarnings.slice(0, 20),
      timeLoginRequired,
      loginRequired: Boolean(timeLoginRequired),
      truncated: result.truncated || 0,
      stage: result.stage || null,
      timings,
      warning: warnings.length ? warnings.join(" ") : null,
      error: null,
    };
  } catch (error) {
    return { ok: false, loginRequired: false, warning: null, error: error.message };
  }
}

async function maybeRunLaunchSync() {
  if (launchSyncStarted || quitting || SKIP_LAUNCH_SYNC) return launchSyncState;
  if (!desktopSettings.startup.syncOnLaunch) return launchSyncState;
  launchSyncStarted = true;
  launchSyncState = {
    running: true,
    completed: false,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    courses: [],
    results: [],
    error: null,
  };
  broadcast("startup:sync-state", JSON.parse(JSON.stringify(launchSyncState)));
  try {
    const coursesResult = await collectCourses(authSession);
    if (coursesResult.loginRequired) {
      launchSyncState.error = "登录已失效，启动同步已跳过。";
      return launchSyncState;
    }
    if (coursesResult.items?.length) store.mergeCourses(coursesResult.items);
    const courses = store.listCourses();
    if (courses.length === 0) {
      launchSyncState.error = coursesResult.warning || "当前没有可同步的课程，启动同步已跳过。";
      return launchSyncState;
    }
    const selection = selectLaunchCourseIds(courses, desktopSettings.startup);
    if (selection.changed) {
      persistDomain("startup", normalizeStartup({
        ...desktopSettings.startup,
        syncCourseIds: selection.ids,
        syncCourseIdsInitialized: true,
      }));
    }
    const selectedIds = new Set(selection.ids);
    const selected = courses.filter((course) => selectedIds.has(course.id));
    launchSyncState.courses = selected.map((course) => ({ id: course.id, title: course.title }));
    for (const course of selected) {
      if (quitting) break;
      const invalid = courseUrlError(course);
      if (invalid) {
        launchSyncState.results.push({ courseId: course.id, ok: false, error: invalid });
        continue;
      }
      const result = await performCourseSync(course, (payload) => {
        broadcast("works:sync-progress", payload);
      });
      launchSyncState.results.push({
        courseId: course.id,
        ok: Boolean(result.ok),
        added: result.added || 0,
        updated: result.updated || 0,
        loginRequired: Boolean(result.loginRequired),
        error: result.error || result.warning || null,
      });
      if (result.ok) notifyDataChanged("assignments");
      if (result.loginRequired) {
        launchSyncState.error = "登录已失效，启动同步提前停止。";
        break;
      }
    }
    return launchSyncState;
  } catch (error) {
    launchSyncState.error = error?.message || "启动同步失败";
    return launchSyncState;
  } finally {
    launchSyncState.running = false;
    launchSyncState.completed = true;
    launchSyncState.finishedAt = new Date().toISOString();
    broadcast("startup:sync-state", JSON.parse(JSON.stringify(launchSyncState)));
    broadcastDesktopState();
  }
}

function registerIpc() {
  ipcMain.handle("app:get-meta", (event) => {
    if (!isMainSender(event)) return null;
    return {
      platform: process.platform,
      version: app.isPackaged ? app.getVersion() : (require("./../package.json").displayVersion || app.getVersion()),
      storePath: store.filePath,
      storeWarning: store.loadError || null,
    };
  });

  ipcMain.handle("auth:open-login", (event) => {
    if (!isMainSender(event)) return false;
    return openLoginWindow();
  });

  ipcMain.handle("work:open-detail", (event, item) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口打开作业详情" };
    return openWorkDetailWindow(item);
  });

  ipcMain.handle("courses:list", (event) => {
    if (!isMainSender(event)) return [];
    return store.listCourses();
  });

  ipcMain.handle("courses:refresh", async (event) => {
    if (!isMainSender(event)) return { ok: false, count: 0, loginRequired: false, warning: null, error: "只允许主窗口刷新课程" };
    try {
      const result = await collectCourses(authSession);
      if (result.loginRequired) {
        return { ok: false, count: 0, loginRequired: true, warning: result.warning, error: null };
      }
      const merged = store.mergeCourses(result.items);
      return {
        ok: true,
        count: result.items.length,
        added: merged.added,
        updated: merged.updated,
        total: merged.total,
        loginRequired: false,
        warning: result.warning,
        error: null,
      };
    } catch (error) {
      return { ok: false, count: 0, loginRequired: false, warning: null, error: error.message };
    }
  });

  ipcMain.handle("works:sync", async (event, course) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口同步作业" };
    const invalid = courseUrlError(course);
    if (invalid) return { ok: false, error: invalid };
    const result = await performCourseSync(course, (payload) => {
      try {
        if (!event.sender.isDestroyed()) event.sender.send("works:sync-progress", payload);
      } catch {
        // Progress is best effort; the final summary is returned anyway.
      }
    });
    if (result.ok) notifyDataChanged("assignments");
    return result;
  });

  ipcMain.handle("works:read-time", async (event, payload) => {
    if (!isMainSender(event)) return { ok: false, status: "error", warnings: [], error: "只允许主窗口读取作业时间" };
    const id = typeof payload === "string" ? payload : payload?.id;
    if (typeof id !== "string" || !id) {
      return { ok: false, status: "error", warnings: [], error: "作业参数无效" };
    }
    const current = store.getAssignment(id);
    if (!current) return { ok: false, status: "error", warnings: [], error: "作业不存在" };
    if (!isAllowedWorkUrl(current.detailUrl)) {
      return { ok: false, status: "error", warnings: [], error: "作业缺少可读取的详情地址" };
    }
    const startedAt = Date.now();
    try {
      const detail = await readWorkTime(authSession, current.detailUrl, {
        deadline: current.deadline,
        startTime: current.startTime,
        collectedAt: current.collectedAt,
      });
      const updated = store.updateAssignment(id, timeAttemptPatch(detail));
      return {
        ok: true,
        status: detail.status,
        item: updated,
        warnings: detail.warnings,
        elapsedMs: Date.now() - startedAt,
        error: null,
      };
    } catch (error) {
      const status = classifyTimeError(error);
      try {
        store.updateAssignment(id, {
          timeAttemptAt: new Date().toISOString(),
          timeAttemptStatus: status,
          timeAttemptError: String(error.message || "").slice(0, 200),
        });
      } catch {
        // The caller still receives the read error below.
      }
      return { ok: false, status, warnings: [], elapsedMs: Date.now() - startedAt, error: error.message };
    }
  });

  ipcMain.handle("assignments:list", (event, courseId = null) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return [];
    return store.listAssignments(courseId);
  });

  ipcMain.handle("courses:list-visible", (event) => {
    if (!isMainSender(event)) return [];
    return filterCourses(store.listCourses(), desktopSettings.visibility);
  });

  ipcMain.handle("assignments:list-visible", (event, courseId = null) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return [];
    return filterAssignments(store.listAssignments(courseId), desktopSettings.visibility, courseId);
  });

  ipcMain.handle("visibility:get-catalog", (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口读取屏蔽清单" };
    return {
      ok: true,
      catalog: buildVisibilityCatalog(
        store.listCourses(),
        store.listAssignments(),
        desktopSettings.visibility,
      ),
    };
  });

  ipcMain.handle("visibility:set-item", (event, payload) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改屏蔽" };
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { ok: false, error: "屏蔽参数无效" };
    }
    const { kind, id, hidden } = payload;
    if (kind !== "course" && kind !== "assignment") return { ok: false, error: "未知的屏蔽类型" };
    if (typeof id !== "string" || id.length === 0 || id.length > 500) {
      return { ok: false, error: "屏蔽条目 ID 无效" };
    }
    if (typeof hidden !== "boolean") return { ok: false, error: "屏蔽状态无效" };
    const current = desktopSettings.visibility;
    const key = kind === "course" ? "hiddenCourseIds" : "hiddenAssignmentIds";
    const set = new Set(current[key]);
    if (hidden) set.add(id);
    else set.delete(id);
    const next = normalizeVisibility({ ...current, [key]: [...set] });
    try {
      persistDomain("visibility", next);
    } catch (error) {
      return { ok: false, error: error.message, visibility: current };
    }
    // Visibility is a local display preference: the raw records, sync scope and
    // sync logs are untouched. The broadcast only invalidates renderer caches.
    notifyDataChanged("visibility");
    return { ok: true, visibility: next };
  });

  ipcMain.handle("sync:logs", (event) => (isMainSender(event) ? store.listSyncLogs() : []));

  ipcMain.handle("manual:list", (event) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return [];
    return store.listManualTasks();
  });

  ipcMain.handle("manual:add", (event, input) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") return { ok: false, error: "该组件无权新增学习任务" };
    try {
      const item = store.addManualTask(normalizeManualTask(input));
      notifyDataChanged("manual");
      return { ok: true, item, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("manual:update", (event, id, input) => {
    if (!isMainSender(event)) return { ok: false, error: "日常组件未开放学习任务编辑" };
    try {
      if (typeof id !== "string") throw new Error("任务 ID 无效");
      const item = store.updateManualTask(id, normalizeManualTask(input));
      if (item) notifyDataChanged("manual");
      return item ? { ok: true, item, error: null } : { ok: false, error: "任务不存在" };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("manual:delete", (event, id) => {
    if (!isMainSender(event)) return { ok: false, error: "日常组件未开放学习任务删除" };
    if (typeof id !== "string") return { ok: false, error: "任务 ID 无效" };
    try {
      store.deleteManualTask(id);
      notifyDataChanged("manual");
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("manual:delete-many", (event, ids) => {
    if (!isMainSender(event)) return { ok: false, deleted: 0, missing: [], error: "日常组件未开放学习任务批量删除" };
    try {
      const list = normalizeManualTaskIds(ids);
      const result = store.deleteManualTasks(list);
      if (result.deleted > 0) notifyDataChanged("manual");
      return { ok: true, ...result, error: null };
    } catch (error) {
      return { ok: false, deleted: 0, missing: [], error: error.message };
    }
  });

  ipcMain.handle("manual:bulk-tag", (event, ids, tag) => {
    if (!isMainSender(event)) return { ok: false, updated: 0, missing: [], error: "日常组件未开放学习任务批量修改" };
    try {
      const list = normalizeManualTaskIds(ids);
      const nextTag = normalizeManualTag(tag);
      const result = store.bulkTagManualTasks(list, nextTag);
      if (result.updated > 0) notifyDataChanged("manual");
      return { ok: true, ...result, error: null };
    } catch (error) {
      return { ok: false, updated: 0, missing: [], error: error.message };
    }
  });

  ipcMain.handle("todos:list", (event) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return [];
    return store.listTodos();
  });

  ipcMain.handle("todos:add", (event, input) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return { ok: false, error: "该组件无权新增待办" };
    try {
      const item = store.addTodo(normalizeTodoCreate(input));
      notifyDataChanged("todos");
      return { ok: true, item, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("todos:update", (event, id, input) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return { ok: false, error: "该组件无权修改待办" };
    try {
      if (!isTodoId(id)) throw new Error("待办 ID 无效");
      const value = normalizeTodoUpdate(input);
      const item = store.updateTodo(id, value);
      if (item) notifyDataChanged("todos");
      return item ? { ok: true, item, error: null } : { ok: false, error: "待办不存在" };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("todos:delete", (event, id) => {
    const type = senderWidgetType(event);
    if (!isMainSender(event) && type !== "daily") return { ok: false, error: "该组件无权删除待办" };
    try {
      if (!isTodoId(id)) throw new Error("待办 ID 无效");
      const deleted = store.deleteTodo(id);
      if (deleted) notifyDataChanged("todos");
      return deleted ? { ok: true, error: null } : { ok: false, error: "待办不存在" };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  const canUseHabits = (event) => isMainSender(event) || senderWidgetType(event) === "daily";
  ipcMain.handle("habits:list", (event) => (canUseHabits(event) ? store.listHabits() : []));
  ipcMain.handle("habits:history", (event, habitId, from, to) => {
    if (!canUseHabits(event) || !validateHabitId(habitId)) return [];
    const today = localDate();
    const start = validDate(from) ? from : today;
    const end = validDate(to) ? to : today;
    if (start > end || Date.parse(`${end}T00:00:00`) - Date.parse(`${start}T00:00:00`) > 366 * 86400000) return [];
    return store.listHabitCheckins(habitId, start, end);
  });
  ipcMain.handle("habits:add", (event, input) => {
    if (!canUseHabits(event)) return { ok: false, error: "调用窗口无权管理习惯" };
    try {
      if (!input || typeof input !== "object" || Array.isArray(input)
        || Object.keys(input).some((key) => !["title", "note", "startDate", "schedule"].includes(key))) {
        throw new Error("习惯包含无效字段");
      }
      const value = normalizeHabitInput(input);
      const item = store.addHabit({
        title: value.title, note: value.note, scheduleVersions: [value.schedule],
      });
      notifyDataChanged("habits");
      return { ok: true, item };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle("habits:update", (event, id, input) => {
    if (!canUseHabits(event)) return { ok: false, error: "调用窗口无权管理习惯" };
    if (!validateHabitId(id) || !input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some((key) => !["title", "note", "schedule", "archived"].includes(key))) return { ok: false, error: "习惯参数无效" };
    if (input.archived !== undefined && typeof input.archived !== "boolean") return { ok: false, error: "归档状态无效" };
    try {
      const current = store.listHabits().find((item) => item.id === id);
      if (!current) return { ok: false, error: "习惯不存在" };
      const patch = {};
      if (input.title !== undefined || input.note !== undefined) {
        const normalized = normalizeHabitInput({
          title: input.title ?? current.title, note: input.note ?? current.note,
          startDate: localDate(), schedule: current.scheduleVersions.at(-1),
        });
        patch.title = normalized.title;
        patch.note = normalized.note;
      }
      if (input.schedule !== undefined) {
        const schedule = normalizeSchedule(input.schedule, nextDate(localDate()));
        const versions = [...current.scheduleVersions];
        const latest = versions.at(-1);
        if (latest.frequency !== schedule.frequency || latest.weekdays.join(",") !== schedule.weekdays.join(",")) {
          const existing = versions.findIndex((entry) => entry.effectiveFrom === schedule.effectiveFrom);
          if (existing >= 0) versions[existing] = schedule;
          else versions.push(schedule);
          versions.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
          patch.scheduleVersions = versions;
        }
      }
      if (input.archived === true && !current.archivedFromDate) {
        const from = nextDate(localDate());
        patch.archivedFromDate = from;
        patch.archivePeriods = [...(current.archivePeriods || []), { from, to: null }];
      }
      if (input.archived === false && current.archivedFromDate) {
        const to = nextDate(localDate());
        patch.archivedFromDate = null;
        patch.archivePeriods = (current.archivePeriods || []).map((period, index, periods) =>
          index === periods.length - 1 && period.to == null ? { ...period, to } : period,
        );
      }
      const item = store.updateHabit(id, patch);
      notifyDataChanged("habits");
      return { ok: true, item };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle("habits:set-checkin", (event, habitId, date, completed) => {
    if (!canUseHabits(event)) return { ok: false, error: "调用窗口无权打卡" };
    const today = localDate();
    const habit = store.listHabits().find((item) => item.id === habitId);
    if (!validateHabitId(habitId) || !habit || date !== today || !validDate(date) || typeof completed !== "boolean" || !isScheduled(habit, today)) {
      return { ok: false, error: "该习惯今天不可打卡" };
    }
    try {
      const item = store.setHabitCheckin(habitId, today, completed);
      notifyDataChanged("habits");
      return { ok: true, item };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle("habits:open-manager", (event) => {
    if (senderWidgetType(event) !== "daily") return { ok: false, error: "仅日常组件可打开习惯管理" };
    showMainWindow();
    navigateMain("gantt", { openHabitManager: true });
    return { ok: true };
  });

  ipcMain.handle("settings:get", (event, key) => {
    if (!isMainSender(event)) return null;
    if (typeof key !== "string" || key.length === 0) return null;
    return store.getSetting(key, null);
  });

  ipcMain.handle("settings:set", (event, key, value) => {
    if (!isMainSender(event)) return false;
    if (typeof key !== "string" || key.length === 0) return false;
    if (["desktopWidgets", "startup", "weather", "dailySuggestions", "visibility", "appearance"].includes(key)) return false;
    try {
      return store.setSetting(key, value);
    } catch (error) {
      console.error("[settings] 保存失败", error.message);
      return false;
    }
  });

  function isMainSender(event) {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
  }

  function senderWidgetType(event) {
    return widgetManager ? widgetManager.typeForSender(event) : null;
  }

  function canManageWidgets(event) {
    return isMainSender(event) || Boolean(senderWidgetType(event));
  }

  function canUseWeather(event) {
    return isMainSender(event) || senderWidgetType(event) === "daily";
  }

  ipcMain.handle("desktop:get-settings", (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口读取设置" };
    return {
      ok: true,
      widgets: widgetManager ? widgetManager.snapshot() : null,
      startup: publicStartupSettings(),
      weather: publicWeatherSettings(),
      dailySuggestions: desktopSettings.dailySuggestions,
      appearance: desktopSettings.appearance,
      visibility: desktopSettings.visibility,
      migration: desktopMigration,
      launchSync: launchSyncState,
    };
  });

  function canReadAppearance(event) {
    return isMainSender(event) || senderWidgetType(event) === "daily";
  }

  ipcMain.handle("appearance:get", (event) => {
    if (!canReadAppearance(event)) return { ok: false, error: "调用窗口无权读取外观设置" };
    return { ok: true, appearance: desktopSettings.appearance };
  });

  ipcMain.handle("appearance:set", (event, patch) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改软件字号" };
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      return { ok: false, error: "外观设置参数无效" };
    }
    for (const key of Object.keys(patch)) {
      if (key !== "fontPercent") return { ok: false, error: `不支持的外观字段：${key}` };
    }
    let fontPercent;
    try {
      fontPercent = validateFontPercent(patch.fontPercent);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    const next = normalizeAppearance({ ...desktopSettings.appearance, fontPercent });
    try {
      persistDomain("appearance", next);
    } catch (error) {
      return { ok: false, error: error.message, appearance: desktopSettings.appearance };
    }
    broadcast("appearance:changed", { appearance: next });
    return { ok: true, appearance: next };
  });

  ipcMain.handle("widgets:get-state", (event) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    const snapshot = widgetManager.snapshot();
    const type = senderWidgetType(event);
    if (type) {
      return {
        ok: true,
        type,
        settingsVersion: snapshot.settingsVersion,
        enabled: snapshot.enabled[type],
        state: snapshot.state[type],
        liveBounds: widgetManager.liveBounds(type),
        view: snapshot.view,
        appearance: desktopSettings.appearance,
        desktopIntegration: snapshot.desktopIntegration,
        integration: snapshot.integration,
        migrationNoticePending: snapshot.migrationNoticePending,
        error: snapshot.errors[type] || null,
      };
    }
    if (!isMainSender(event)) return { ok: false, error: "调用窗口无权读取组件状态" };
    return { ok: true, ...snapshot, appearance: desktopSettings.appearance };
  });

  ipcMain.handle("widgets:set-enabled", (event, type, enabled) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改组件开关" };
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type) || typeof enabled !== "boolean") return { ok: false, error: "组件参数无效" };
    try {
      widgetManager.setEnabled(type, enabled);
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:update-bounds", (event, type, bounds) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type)) return { ok: false, error: "组件参数无效" };
    const owner = senderWidgetType(event);
    if (owner !== type && !isMainSender(event)) return { ok: false, error: "无权修改其他组件窗口" };
    try {
      return { ok: widgetManager.updateBounds(type, bounds), error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:move", (event, type, bounds, commit = false) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type)) return { ok: false, error: "组件参数无效" };
    if (!bounds || typeof bounds !== "object") return { ok: false, error: "窗口位置参数无效" };
    const owner = senderWidgetType(event);
    if (owner !== type && !isMainSender(event)) return { ok: false, error: "无权移动其他组件窗口" };
    try {
      widgetManager.moveBounds(type, bounds, Boolean(commit));
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:resize", (event, type, bounds, commit = false) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type)) return { ok: false, error: "组件参数无效" };
    if (!bounds || typeof bounds !== "object") return { ok: false, error: "窗口尺寸参数无效" };
    const owner = senderWidgetType(event);
    if (owner !== type && !isMainSender(event)) return { ok: false, error: "无权修改其他组件窗口" };
    try {
      widgetManager.resizeBounds(type, bounds, Boolean(commit));
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:set-collapsed", (event, type, collapsed) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type) || typeof collapsed !== "boolean") return { ok: false, error: "组件参数无效" };
    const owner = senderWidgetType(event);
    if (owner !== type && !isMainSender(event)) return { ok: false, error: "无权修改其他组件窗口" };
    try {
      widgetManager.setCollapsed(type, collapsed);
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:show", (event, type) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type)) return { ok: false, error: "组件参数无效" };
    const owner = senderWidgetType(event);
    if (owner && owner !== type) return { ok: false, error: "无权显示其他组件窗口" };
    if (!owner && !isMainSender(event)) return { ok: false, error: "调用窗口无权显示组件" };
    try {
      widgetManager.show(type);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:hide", (event, type) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    if (!isKnownWidgetType(type)) return { ok: false, error: "组件参数无效" };
    const owner = senderWidgetType(event);
    if (owner !== type && !isMainSender(event)) return { ok: false, error: "无权隐藏其他组件窗口" };
    widgetManager.hide(type);
    return { ok: true };
  });

  ipcMain.handle("widgets:open-settings", (event) => {
    if (!canManageWidgets(event)) return { ok: false, error: "调用窗口无权打开设置" };
    return { ok: true, opened: openSettingsFromRenderer() };
  });

  ipcMain.handle("widgets:update-view", (event, patch) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    const owner = senderWidgetType(event);
    if (!isMainSender(event) && owner !== "daily") return { ok: false, error: "无权修改组件视图" };
    try {
      widgetManager.updateView(patch);
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:change-module", (event, payload) => {
    if (!widgetManager) return { ok: false, error: "桌面组件尚未初始化" };
    const owner = senderWidgetType(event);
    if (!isMainSender(event) && owner !== "daily") return { ok: false, error: "无权修改组件布局" };
    try {
      widgetManager.changeWidgetModule(payload);
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message, state: widgetManager.snapshot() };
    }
  });

  ipcMain.handle("widgets:dismiss-migration-notice", (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口关闭迁移提示" };
    try {
      widgetManager.dismissMigrationNotice();
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:set-desktop-integration", (event, enabled) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改桌面适配" };
    if (typeof enabled !== "boolean") return { ok: false, error: "桌面适配参数无效" };
    try {
      widgetManager.setDesktopIntegration(enabled);
      return { ok: true, state: widgetManager.snapshot() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:retry-desktop-attach", (event) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "无权重试桌面挂载" };
    }
    try {
      return { ok: true, integration: widgetManager.retryDesktopAttach() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("widgets:restore-visible", (event) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "无权恢复组件位置" };
    }
    try {
      return { ok: true, ...widgetManager.restoreVisible() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("startup:get-settings", (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口读取启动设置" };
    return { ok: true, ...publicStartupSettings() };
  });

  ipcMain.handle("startup:update-settings", (event, patch) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改启动设置" };
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { ok: false, error: "启动设置参数无效" };
    const current = desktopSettings.startup;
    const nextInput = { ...current };
    if (Object.prototype.hasOwnProperty.call(patch, "launchAtLogin")) nextInput.launchAtLogin = patch.launchAtLogin;
    if (Object.prototype.hasOwnProperty.call(patch, "showMainWindowOnLaunch")) nextInput.showMainWindowOnLaunch = patch.showMainWindowOnLaunch;
    if (Object.prototype.hasOwnProperty.call(patch, "syncOnLaunch")) nextInput.syncOnLaunch = patch.syncOnLaunch;
    if (Object.prototype.hasOwnProperty.call(patch, "syncCourseIds")) {
      nextInput.syncCourseIds = patch.syncCourseIds;
      nextInput.syncCourseIdsInitialized = true;
    }
    const next = normalizeStartup(nextInput);
    if (next.launchAtLogin !== current.launchAtLogin) {
      const applied = setLoginItemEnabled(app, next.launchAtLogin);
      if (!applied.ok) {
        return {
          ok: false,
          error: applied.error,
          startup: publicStartupSettings(),
          settings: current,
        };
      }
    }
    try {
      persistDomain("startup", next);
    } catch (error) {
      return { ok: false, error: error.message, startup: publicStartupSettings(), settings: current };
    }
    broadcastDesktopState();
    return { ok: true, startup: publicStartupSettings() };
  });

  ipcMain.handle("daily:get-settings", (event) => {
    if (!canUseWeather(event)) return { ok: false, error: "调用窗口无权读取日常提示设置" };
    return { ok: true, settings: desktopSettings.dailySuggestions };
  });

  ipcMain.handle("daily:update-settings", (event, patch) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改日常提示设置" };
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { ok: false, error: "日常提示参数无效" };
    const next = normalizeDailySuggestions({ ...desktopSettings.dailySuggestions, ...patch });
    try {
      persistDomain("dailySuggestions", next);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    broadcast("daily:changed", { settings: next });
    broadcastDesktopState();
    return { ok: true, settings: next };
  });

  ipcMain.handle("weather:get-settings", (event) => {
    if (!canUseWeather(event)) return { ok: false, error: "调用窗口无权读取天气设置" };
    return { ok: true, settings: publicWeatherSettings() };
  });

  ipcMain.handle("weather:get-cities", (event) => {
    if (!canUseWeather(event)) return { ok: false, error: "调用窗口无权读取城市列表" };
    return { ok: true, cities: listCities() };
  });

  ipcMain.handle("weather:get-current", async (event, options) => {
    if (!canUseWeather(event)) return { ok: false, status: "error", error: "调用窗口无权读取天气" };
    const force = Boolean(options && options.force);
    return { ok: true, ...(await getCurrentWeather({ force })) };
  });

  ipcMain.handle("weather:set-enabled", (event, enabled) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口修改天气开关" };
    if (typeof enabled !== "boolean") return { ok: false, error: "天气开关参数无效" };
    return setWeatherEnabled(enabled);
  });

  ipcMain.handle("weather:set-location-mode", (event, useLocation, consent) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "调用窗口无权修改定位设置" };
    }
    if (typeof useLocation !== "boolean") return { ok: false, error: "定位开关参数无效" };
    return setWeatherLocationMode(useLocation, consent);
  });

  ipcMain.handle("weather:set-location", (event, latitude, longitude) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "调用窗口无权提交定位" };
    }
    return setWeatherLocation(latitude, longitude);
  });

  ipcMain.handle("weather:set-city", (event, cityId) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "调用窗口无权选择城市" };
    }
    return setWeatherCity(cityId);
  });

  ipcMain.handle("weather:clear-location", (event) => {
    if (!isMainSender(event) && senderWidgetType(event) !== "daily") {
      return { ok: false, error: "调用窗口无权清除定位" };
    }
    return clearWeatherLocation();
  });


  ipcMain.handle("auth:check", async (event) => {
    if (!isMainSender(event)) return { loggedIn: false, title: "", url: "", error: "只允许主窗口检查登录", cookieSaved: 0, cookieSaveError: null };
    try {
      return await checkAuth();
    } catch (error) {
      return { loggedIn: false, title: "", url: "", error: error.message, cookieSaved: 0, cookieSaveError: null };
    }
  });

  ipcMain.handle("auth:restore", async (event) => {
    if (!isMainSender(event)) return { restored: 0, error: "只允许主窗口恢复登录", loggedIn: false };
    try {
      const restored = await restoreCookies();
      const result = await checkAuth();
      return { ...restored, ...result };
    } catch (error) {
      return { restored: 0, error: error.message, loggedIn: false };
    }
  });

  ipcMain.handle("auth:get-status", (event) => {
    if (!isMainSender(event)) return { vault: { exists: false, hasCookies: false, hasCredentials: false, encryptionAvailable: false, loadError: "只允许主窗口读取" }, loginUrl: "" };
    return {
      vault: vault.status(),
      loginUrl: LOGIN_URL,
    };
  });

  ipcMain.handle("auth:save-credentials", (event, username, password) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口保存账密" };
    try {
      vault.saveCredentials(username, password);
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("auth:clear-credentials", (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口删除账密" };
    vault.clearCredentials();
    return { ok: true };
  });

  ipcMain.handle("auth:clear-session", async (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口清除会话" };
    try {
      await clearLiveSession();
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("auth:delete-vault", async (event) => {
    if (!isMainSender(event)) return { ok: false, error: "只允许主窗口删除加密仓" };
    try {
      await clearLiveSession();
      vault.clear();
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
}

function configurePermissions() {
  const weatherPermissionAllowed = () =>
    desktopSettings.weather.enabled && desktopSettings.weather.useLocation;
  try {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(permission === "geolocation" && weatherPermissionAllowed());
    });
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      return permission === "geolocation" && weatherPermissionAllowed();
    });
  } catch (error) {
    console.error("[permissions] 无法配置定位权限", error.message);
  }
}

function applyLaunchAtLoginAtStartup() {
  const status = loginItemStatus(app);
  if (!status.supported) return;
  const desired = desktopSettings.startup.launchAtLogin;
  if (status.openAtLogin === desired) return;
  const applied = setLoginItemEnabled(app, desired);
  if (applied.ok) return;
  desktopSettings.startup = normalizeStartup({
    ...desktopSettings.startup,
    launchAtLogin: status.openAtLogin,
  });
  try {
    persistDomain("startup", desktopSettings.startup);
  } catch (error) {
    console.error("[startup] 开机启动设置回写失败", error.message);
  }
}

async function bootstrapApplication() {
  app.setAppUserModelId("com.xuexitong.assignment-assistant");
  authSession = session.fromPartition("persist:assignment-assistant-auth");
  vault = new AuthVault(path.join(app.getPath("userData"), "auth-vault.json"));
  store = new LocalStore(path.join(app.getPath("userData"), "assignment-assistant-store.json"));
  desktopSettings = loadDesktopSettings();
  configurePermissions();

  const desktopHost = new DesktopHost();
  widgetManager = new WidgetManager({
    BrowserWindow,
    screen,
    desktopHost,
    preloadPath: path.join(__dirname, "preload.js"),
    distDir: app.isPackaged ? path.join(__dirname, "../dist") : null,
    devUrl,
    getWidgets: () => desktopSettings.desktopWidgets,
    persistWidgets: (next) => {
      saveWidgetSettings(next);
    },
    onStateChanged: () => {
      rebuildTrayMenu();
      if (widgetManager) broadcast("widgets:changed", widgetManager.snapshot());
      broadcastDesktopState();
    },
    log: (message, error) => console.error(`[widgets] ${message}`, error?.message || error || ""),
  });

  registerIpc();
  createTray();
  applyLaunchAtLoginAtStartup();
  const showMain = shouldShowMainWindowOnStart({
    autostart: IS_AUTOSTART,
    startupSettings: desktopSettings.startup,
  });
  createMainWindow(showMain);
  widgetManager.syncEnabled();
  widgetManager.startHostWatch();
  let clampWidgetsTimer = null;
  const clampWidgets = () => {
    // display-metrics-changed can fire in bursts (DPI change, resolution,
    // work-area). Merge them into one correction pass.
    if (clampWidgetsTimer) clearTimeout(clampWidgetsTimer);
    clampWidgetsTimer = setTimeout(() => {
      clampWidgetsTimer = null;
      try {
        widgetManager.clampToDisplays();
      } catch (error) {
        console.error("[widgets] 显示器变化后修正窗口位置失败", error.message);
      }
    }, 120);
  };
  screen.on("display-added", clampWidgets);
  screen.on("display-removed", clampWidgets);
  screen.on("display-metrics-changed", clampWidgets);
  if (pendingShowMain) {
    pendingShowMain = false;
    showMainWindow();
  }

  try {
    await restoreCookies();
  } catch {
    // Startup must continue; the UI can still open login.
  }

  let authResult = null;
  if (SKIP_AUTH_CHECK) {
    authResult = { loggedIn: false, error: "debug: auth check skipped", cookieSaved: 0, cookieSaveError: null };
  } else {
    try {
      authResult = await checkAuth();
    } catch (error) {
      authResult = { loggedIn: false, error: error.message };
    }
  }
  if (quitting) return;
  if (authResult?.loggedIn) {
    notifyAuthChanged({
      loggedIn: true,
      cookieSaved: authResult.cookieSaved || 0,
      error: authResult.cookieSaveError || null,
    });
    maybeRunLaunchSync();
  } else if (!authResult?.error && !SKIP_AUTO_LOGIN) {
    openLoginWindow();
  }

  app.on("activate", () => {
    showMainWindow();
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (app.isReady() && desktopSettings) showMainWindow();
    else pendingShowMain = true;
  });
  app.whenReady().then(bootstrapApplication).catch((error) => {
    console.error("[startup] 应用启动失败", error);
  });
}

app.on("before-quit", () => {
  quitting = true;
  stopLoginPolling();
  if (widgetManager) {
    widgetManager.flushBounds();
    widgetManager.destroyAll();
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on("window-all-closed", () => {
  if (quitting) app.quit();
});
