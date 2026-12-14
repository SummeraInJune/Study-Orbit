const native = typeof window !== "undefined" ? window.assignmentApi : undefined;

const vaultFallback = {
  exists: false,
  hasCookies: false,
  hasCredentials: false,
  encryptionAvailable: false,
  loadError: "浏览器预览不连接 Electron 加密仓。",
};

const browserFallback = {
  getMeta: async () => ({
    platform: "browser",
    version: "0.1.0",
  }),
  openLogin: async () => {
    window.alert("浏览器预览不打开官方登录窗口；请运行 Electron 版本。");
    return false;
  },
  checkLogin: async () => ({
    loggedIn: false,
    title: "browser preview",
    error: "浏览器预览不连接学习通。",
    cookieSaved: 0,
  }),
  restoreAuth: async () => ({
    restored: 0,
    loggedIn: false,
    title: "browser preview",
    error: "浏览器预览不连接学习通。",
  }),
  getAuthStatus: async () => ({ vault: vaultFallback, loginUrl: "" }),
  saveCredentials: async () => ({ ok: false, error: "浏览器预览不支持加密仓。" }),
  clearCredentials: async () => ({ ok: true }),
  clearSession: async () => ({ ok: true }),
  deleteVault: async () => ({ ok: true }),
  listCourses: async () => [],
  listVisibleCourses: async () => [],
  refreshCourses: async () => ({ ok: false, count: 0, loginRequired: false, warning: null, error: "浏览器预览不连接学习通。" }),
  syncWorks: async () => ({ ok: false, loginRequired: false, warning: null, error: "浏览器预览不连接学习通。" }),
  readWorkTime: async () => ({ ok: false, status: "error", warnings: [], error: "浏览器预览不连接学习通。" }),
  onSyncProgress: () => () => {},
  onAuthChanged: () => () => {},
  listAssignments: async () => [],
  listVisibleAssignments: async () => [],
  getVisibilityCatalog: async () => ({
    ok: true,
    catalog: {
      courses: [],
      assignments: [],
      hiddenCourseCount: 0,
      hiddenDirectAssignmentCount: 0,
      hiddenTotalCount: 0,
    },
  }),
  setItemHidden: async () => ({ ok: false, error: "浏览器预览不保存屏蔽设置。" }),
  getAppearance: async () => ({ ok: true, appearance: { fontPercent: 100 } }),
  setAppearance: async () => ({ ok: false, error: "浏览器预览不保存外观设置。" }),
  getSyncLogs: async () => [],
  openWorkDetail: async () => ({ ok: false, error: "浏览器预览不连接学习通。" }),
  listManualTasks: async () => [],
  addManualTask: async () => ({ ok: false, error: "浏览器预览不保存任务。" }),
  updateManualTask: async () => ({ ok: false, error: "浏览器预览不保存任务。" }),
  deleteManualTask: async () => ({ ok: false, error: "浏览器预览不保存任务。" }),
  deleteManualTasks: async () => ({ ok: false, deleted: 0, missing: [], error: "浏览器预览不保存任务。" }),
  bulkTagManualTasks: async () => ({ ok: false, updated: 0, missing: [], error: "浏览器预览不保存任务。" }),
  listTodos: async () => [],
  addTodo: async () => ({ ok: false, error: "浏览器预览不保存待办。" }),
  updateTodo: async () => ({ ok: false, error: "浏览器预览不保存待办。" }),
  deleteTodo: async () => ({ ok: false, error: "浏览器预览不保存待办。" }),
  listHabits: async () => [],
  addHabit: async () => ({ ok: false, error: "浏览器预览不保存习惯。" }),
  updateHabit: async () => ({ ok: false, error: "浏览器预览不保存习惯。" }),
  listHabitHistory: async () => [],
  setHabitCheckin: async () => ({ ok: false, error: "浏览器预览不保存打卡。" }),
  openHabitManager: async () => ({ ok: false, error: "浏览器预览不连接主窗口。" }),
  getSetting: async () => null,
  setSetting: async () => false,
  getDesktopSettings: async () => ({
    ok: false,
    error: "浏览器预览不连接桌面组件。",
    widgets: null,
    startup: null,
    weather: null,
    dailySuggestions: null,
    launchSync: null,
  }),
  getWidgetState: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  setWidgetEnabled: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  updateWidgetBounds: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  moveWidget: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  resizeWidget: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  setWidgetCollapsed: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  updateWidgetView: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  changeWidgetModule: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  dismissWidgetMigration: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  setDesktopIntegration: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  retryDesktopAttach: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  restoreWidgetVisible: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  showWidget: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  hideWidget: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  openWidgetSettings: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  getStartupSettings: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  updateStartupSettings: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  getDailySettings: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  updateDailySettings: async () => ({ ok: false, error: "浏览器预览不连接桌面组件。" }),
  getWeatherSettings: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  getWeatherCities: async () => ({ ok: false, cities: [], error: "浏览器预览不连接天气服务。" }),
  getWeatherCurrent: async () => ({ ok: false, status: "disabled", weather: null, error: "浏览器预览不连接天气服务。" }),
  setWeatherEnabled: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  setWeatherLocationMode: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  setWeatherLocation: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  setWeatherCity: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  clearWeatherLocation: async () => ({ ok: false, error: "浏览器预览不连接天气服务。" }),
  onDataChanged: () => () => {},
  onWidgetsChanged: () => () => {},
  onWeatherChanged: () => () => {},
  onDesktopChanged: () => () => {},
  onDailyChanged: () => () => {},
  onAppearanceChanged: () => () => {},
  onStartupSyncState: () => () => {},
  onNavigate: () => () => {},
};

function toWorkDetailPayload(item) {
  return {
    id: String(item?.id || ""),
    detailUrl: String(item?.detailUrl || ""),
  };
}

const electronApi = native
  ? {
      ...native,
      openWorkDetail: (item) => native.openWorkDetail(toWorkDetailPayload(item)),
      onSyncProgress: (callback) => {
        try {
          return native.onSyncProgress(callback) || (() => {});
        } catch {
          return () => {};
        }
      },
      onAuthChanged: (callback) => {
        try {
          return native.onAuthChanged(callback) || (() => {});
        } catch {
          return () => {};
        }
      },
    }
  : null;

export const api = electronApi || browserFallback;
export const isElectron = Boolean(native);
