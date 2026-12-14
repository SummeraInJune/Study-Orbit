const path = require("node:path");
const {
  WIDGET_META,
  WIDGET_MODULES,
  WIDGET_TYPES,
  isKnownWidgetType,
  normalizeDesktopWidgets,
  normalizeWidgetBounds,
  resolveWidgetBounds,
  clampBoundsToDisplay,
  snapBoundsToDisplay,
  validateFontPercent,
} = require("./desktop-settings");

const SAVE_DEBOUNCE_MS = 160;
const SNAP_THRESHOLD_DIP = 12;
const VIEW_UPDATE_KEYS = new Set(["todoRange", "timelineRange", "fontPercentOverride"]);
const MODULE_OPS = new Set(["add", "remove", "move"]);

class WidgetManager {
  constructor(options) {
    this.BrowserWindow = options.BrowserWindow;
    this.screen = options.screen;
    this.preloadPath = options.preloadPath;
    this.distDir = options.distDir || null;
    this.devUrl = options.devUrl;
    this.getWidgets = options.getWidgets;
    this.persistWidgets = options.persistWidgets;
    this.onStateChanged = typeof options.onStateChanged === "function" ? options.onStateChanged : () => {};
    this.log = typeof options.log === "function" ? options.log : () => {};

    this.windows = new Map();
    this.owners = new Map();
    this.timers = new Map();
    this.suppressBoundsUntil = 0;
    this.resizing = false;
    this.moving = false;
    this.errors = new Map();
    this.userHidden = new Set();
    this.initialShowDone = new WeakSet();
    this.quitting = false;
    this.traceEnabled = process.env.ASSIGNMENT_ASSISTANT_WIDGET_TRACE === "1";
    this.desktopHost = options.desktopHost || null;
    // Last automatically constrained client size. While it matches the live
    // bounds, persistence keeps the user's saved expanded size so a smaller
    // work area or a hidden window cannot overwrite the preference.
    this.autoConstrained = new Map();
    this.hostState = this.desktopHost && typeof this.desktopHost.state === "function"
      ? this.desktopHost.state()
      : {
          mode: "unsupported",
          code: "unsupported",
          detail: "桌面层适配不可用",
          retryable: false,
        };
  }

  trace(event, data) {
    if (!this.traceEnabled) return;
    const payload = data && typeof data === "object" ? data : {};
    console.log(`[widgets-trace] ${event} ${JSON.stringify(payload)}`);
  }

  settings() {
    return normalizeDesktopWidgets(this.getWidgets());
  }

  loadWidget(win, type) {
    if (this.distDir) {
      return win.loadFile(path.join(this.distDir, "widget.html"), { query: { type } });
    }
    const url = new URL("widget.html", `${this.devUrl.replace(/\/?$/, "/")}`);
    url.searchParams.set("type", type);
    return win.loadURL(url.toString());
  }

  create(type) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const existing = this.windows.get(type);
    if (existing && !existing.isDestroyed()) return existing;

    const meta = WIDGET_META[type];
    const settings = this.settings();
    const state = settings.state[type] || normalizeWidgetBounds(type, null);
    const displays = this.screen.getAllDisplays();
    const primary = this.screen.getPrimaryDisplay();
    const bounds = resolveWidgetBounds(type, state, displays, primary?.id);
    const collapsed = Boolean(state.collapsed);
    const targetDisplay = typeof this.screen.getDisplayMatching === "function"
      ? this.screen.getDisplayMatching(bounds)
      : primary;
    const minimum = this.effectiveMinimum(type, targetDisplay);
    this.suppressBoundsUntil = Date.now() + 1500;
    const win = new this.BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: collapsed ? meta.collapsedHeight : bounds.height,
      minWidth: minimum.width,
      minHeight: collapsed ? Math.min(meta.collapsedHeight, minimum.height) : minimum.height,
      maxWidth: meta.maxWidth,
      maxHeight: collapsed ? meta.collapsedHeight : meta.maxHeight,
      frame: false,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      skipTaskbar: true,
      autoHideMenuBar: true,
      title: meta.label,
      icon: path.join(__dirname, "../build/icon.ico"),
      backgroundColor: "#0b1220",
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    this.windows.set(type, win);
    this.trace("create", {
      type,
      bounds,
      collapsed,
      displays: displays.map((display) => ({
        id: display.id,
        scaleFactor: display.scaleFactor,
        bounds: display.bounds,
        workArea: display.workArea,
      })),
      primaryId: primary?.id,
    });
    this.owners.set(win.webContents.id, type);
    this.errors.delete(type);
    const webContentsId = win.webContents.id;

    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.on("render-process-gone", (_event, details) => {
      this.errors.set(type, `组件渲染进程已退出：${details.reason || "未知原因"}`);
      this.onStateChanged();
    });
    win.webContents.on("did-fail-load", (_event, code, description, failedUrl, isMainFrame) => {
      if (isMainFrame === false || code === -3) return;
      this.errors.set(type, `组件页面加载失败（${code} ${description}）：${failedUrl}`);
      this.onStateChanged();
    });
    win.webContents.on("did-finish-load", () => {
      this.errors.delete(type);
      this.onStateChanged();
    });

    win.on("move", () => this.queueBoundsSave(type));
    win.on("resize", () => this.queueBoundsSave(type));
    win.on("close", (event) => {
      if (this.quitting) return;
      event.preventDefault();
      this.userHidden.add(type);
      win.hide();
      this.flushBounds(type);
    });
    win.on("closed", () => {
      this.owners.delete(webContentsId);
      if (this.windows.get(type) === win) this.windows.delete(type);
      const timer = this.timers.get(type);
      if (timer) clearTimeout(timer);
      this.timers.delete(type);
    });

    win.once("ready-to-show", () => {
      this.finishInitialShow(type, win);
      this.onStateChanged();
    });
    this.loadWidget(win, type).catch((error) => {
      this.errors.set(type, `组件页面加载失败：${error.message}`);
      this.onStateChanged();
      this.finishInitialShow(type, win);
    });
    return win;
  }

  scheduleAttachedBoundsReapply(type, win, delay = 80) {
    if (!win || win.isDestroyed()) return;
    this.attachReapplyToken = (this.attachReapplyToken || 0) + 1;
    const token = this.attachReapplyToken;
    setTimeout(() => {
      if (token !== this.attachReapplyToken) return;
      if (!win || win.isDestroyed() || this.quitting) return;
      if (this.moving || this.resizing) return;
      const settings = this.settings();
      if (!settings.enabled[type]) return;
      const state = settings.state[type];
      const displays = this.screen.getAllDisplays();
      const primary = this.screen.getPrimaryDisplay();
      const resolved = resolveWidgetBounds(type, state, displays, primary?.id);
      this.trace("bounds-reapply", { type, mode: this.hostState.mode, resolved, live: this.liveBounds(type) });
      this.suppressBoundsUntil = Date.now() + 500;
      this.applyResolvedBounds(type, resolved, Boolean(state.collapsed));
    }, delay);
  }

  finishInitialShow(type, win) {
    if (!win || win.isDestroyed() || this.initialShowDone.has(win)) return false;
    this.initialShowDone.add(win);
    if (this.quitting || !this.settings().enabled[type] || this.userHidden.has(type)) return false;
    if (type === "daily") this.maybeAttach(type, win);
    this.trace("initial-show", { type, hostMode: this.hostState.mode, hostCode: this.hostState.code || null, visible: win.isVisible() });
    if (!win.isVisible()) win.showInactive();
    if (this.traceEnabled) {
      for (const delay of [1000, 5000, 11000]) {
        setTimeout(() => {
          if (win.isDestroyed()) return;
          this.trace(`post-show-${delay}`, {
            native: this.desktopHost ? this.desktopHost.state() : null,
            visible: win.isVisible(),
            electronBounds: win.getBounds(),
          });
        }, delay);
      }
    }
    return true;
  }

  queueBoundsSave(type) {
    if (this.resizing || this.moving || Date.now() < this.suppressBoundsUntil) return;
    if (this.timers.has(type)) clearTimeout(this.timers.get(type));
    const timer = setTimeout(() => {
      this.timers.delete(type);
      this.finalizeBounds(type);
    }, SAVE_DEBOUNCE_MS);
    this.timers.set(type, timer);
  }

  persistWindowBounds(type) {
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    const current = this.liveBounds(type);
    if (!current) return false;
    const settings = this.settings();
    const previous = settings.state[type];
    const constrained = this.autoConstrained.get(type);
    const keepSavedSize = !previous.collapsed
      && constrained
      && Math.round(current.width) === constrained.width
      && Math.round(current.height) === constrained.height;
    const nextState = {
      ...previous,
      x: Math.round(current.x),
      y: Math.round(current.y),
      width: keepSavedSize ? previous.width : Math.round(current.width),
      height: previous.collapsed
        ? previous.height
        : (keepSavedSize ? previous.height : Math.round(current.height)),
    };
    const next = {
      ...settings,
      state: { ...settings.state, [type]: normalizeWidgetBounds(type, nextState) },
    };
    this.trace("persist-bounds", { type, saved: nextState, hostMode: this.hostState.mode });
    return this.save(next);
  }

  flushBounds(type) {
    if (type) {
      const timer = this.timers.get(type);
      if (timer) clearTimeout(timer);
      this.timers.delete(type);
      this.persistWindowBounds(type);
      return;
    }
    for (const typeName of WIDGET_TYPES) this.flushBounds(typeName);
  }

  save(next) {
    try {
      this.persistWidgets(next);
      this.onStateChanged();
      return true;
    } catch (error) {
      this.log("widget settings save failed", error);
      return false;
    }
  }

  setEnabled(type, enabled) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const settings = this.settings();
    const next = {
      ...settings,
      enabled: { ...settings.enabled, [type]: Boolean(enabled) },
    };
    this.persistWidgets(next);
    if (enabled) {
      this.userHidden.delete(type);
      this.show(type);
    } else {
      this.destroy(type);
    }
    this.onStateChanged();
    return this.settings();
  }

  setCollapsed(type, collapsed) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const meta = WIDGET_META[type];
    const settings = this.settings();
    const previous = settings.state[type];
    const win = this.windows.get(type);
    const live = win && !win.isDestroyed() ? this.liveBounds(type) : null;
    const constrained = this.autoConstrained.get(type);
    const liveWidth = Math.round(live?.width ?? previous.width);
    const liveHeight = Math.round(live?.height ?? previous.height);
    // While the live size is an automatic work-area constraint, keep the
    // preference instead of writing the temporary size into the store.
    const width = constrained && liveWidth === constrained.width
      ? previous.width
      : Math.max(meta.minWidth, liveWidth);
    const expandedHeight = previous.collapsed
      ? previous.height
      : constrained && liveHeight === constrained.height
        ? previous.height
        : Math.max(meta.minHeight, liveHeight);
    const nextState = normalizeWidgetBounds(type, {
      ...previous,
      x: Math.round(live?.x ?? previous.x ?? 0),
      y: Math.round(live?.y ?? previous.y ?? 0),
      width,
      height: expandedHeight,
      collapsed: Boolean(collapsed),
    });
    const next = {
      ...settings,
      state: { ...settings.state, [type]: nextState },
    };
    this.persistWidgets(next);

    if (win && !win.isDestroyed()) {
      const liveForDisplay = this.liveBounds(type);
      const display = liveForDisplay && typeof this.screen.getDisplayMatching === "function"
        ? this.screen.getDisplayMatching(liveForDisplay)
        : this.screen.getPrimaryDisplay();
      const minimum = this.effectiveMinimum(type, display);
      win.setResizable(false);
      win.setMinimumSize(minimum.width, collapsed ? Math.min(meta.collapsedHeight, minimum.height) : minimum.height);
      win.setMaximumSize(meta.maxWidth, collapsed ? meta.collapsedHeight : meta.maxHeight);
      const liveNow = this.liveBounds(type);
      if (collapsed) {
        this.autoConstrained.delete(type);
        this.applyWindowBounds({
          x: liveNow?.x ?? nextState.x ?? 0,
          y: liveNow?.y ?? nextState.y ?? 0,
          width,
          height: meta.collapsedHeight,
        });
      } else {
        const displays = this.screen.getAllDisplays();
        const primary = this.screen.getPrimaryDisplay();
        const resolved = resolveWidgetBounds(
          type,
          {
            ...nextState,
            x: liveNow?.x ?? nextState.x,
            y: liveNow?.y ?? nextState.y,
            width: nextState.width,
            height: nextState.height,
            collapsed: false,
          },
          displays,
          primary?.id,
        );
        this.applyResolvedBounds(type, resolved, false);
      }
    }
    this.onStateChanged();
    return this.settings();
  }

  // The manager, persistence and fallback windows use global DIP everywhere.
  // The attached host exposes its client area in screen physical pixels, so
  // conversion happens exactly once, here, with a null window (the rectangle's
  // own display decides the scale; a source-window scale is wrong across DPI).
  toDipRect(rect) {
    if (!rect) return null;
    const value = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    try {
      return this.screen.screenToDipRect(null, value);
    } catch {
      return value;
    }
  }

  toPhysicalRect(rect) {
    const value = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    try {
      return this.screen.dipToScreenRect(null, value);
    } catch {
      return value;
    }
  }

  liveBounds(type) {
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return null;
    if (this.hostState.mode === "attached" && this.desktopHost) {
      const physical = this.desktopHost.getClientScreenBounds();
      if (physical) return this.toDipRect(physical);
    }
    return win.getBounds();
  }

  applyLiveBounds(type, bounds) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    const settings = this.settings();
    if (settings.state[type].collapsed) {
      return this.applyWindowBounds({ ...bounds, height: WIDGET_META[type].collapsedHeight });
    }
    const next = normalizeWidgetBounds(type, {
      ...settings.state[type],
      ...bounds,
      collapsed: false,
    });
    this.resizing = true;
    this.applyWindowBounds(next);
    return true;
  }

  resizeBounds(type, bounds, commit = false) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    if (!bounds || typeof bounds !== "object") throw new Error("窗口尺寸参数无效");
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    const settings = this.settings();
    if (settings.state[type].collapsed) return false;
    // A user resize defines the new preference, so any automatic work-area
    // constraint marker must be cleared before the commit is persisted.
    this.autoConstrained.delete(type);
    const current = this.liveBounds(type) || win.getBounds();
    const next = normalizeWidgetBounds(type, {
      x: Number.isFinite(bounds.x) ? bounds.x : current.x,
      y: Number.isFinite(bounds.y) ? bounds.y : current.y,
      width: Number.isFinite(bounds.width) ? bounds.width : current.width,
      height: Number.isFinite(bounds.height) ? bounds.height : current.height,
      collapsed: false,
    });
    this.resizing = true;
    this.applyWindowBounds(next);
    if (commit) {
      this.resizing = false;
      this.finalizeBounds(type);
    }
    return true;
  }

  finalizeBounds(type) {
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    const settings = this.settings();
    const current = this.liveBounds(type) || win.getBounds();
    const displays = this.screen.getAllDisplays();
    const primary = this.screen.getPrimaryDisplay();
    const collapsed = settings.state[type].collapsed;
    let resolved = clampBoundsToDisplay(
      { x: current.x, y: current.y, width: current.width, height: current.height },
      displays,
    );
    const snapped = snapBoundsToDisplay(resolved, displays, SNAP_THRESHOLD_DIP);
    resolved = clampBoundsToDisplay(snapped, displays);
    this.trace("finalize-bounds", { type, current, resolved, collapsed });
    this.suppressBoundsUntil = Date.now() + 120;
    this.applyWindowBounds({
      x: resolved.x,
      y: resolved.y,
      width: resolved.width,
      height: collapsed ? WIDGET_META[type].collapsedHeight : resolved.height,
    });
    this.resizing = false;
    return this.persistWindowBounds(type);
  }


  updateBounds(type, bounds) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    if (!bounds || typeof bounds !== "object") throw new Error("窗口位置参数无效");
    const current = this.liveBounds(type) || win.getBounds();
    const next = normalizeWidgetBounds(type, {
      ...this.settings().state[type],
      x: Number.isFinite(bounds.x) ? bounds.x : current.x,
      y: Number.isFinite(bounds.y) ? bounds.y : current.y,
      width: current.width,
      height: this.settings().state[type].collapsed ? this.settings().state[type].height : current.height,
      collapsed: this.settings().state[type].collapsed,
    });
    this.applyWindowBounds({
      x: next.x,
      y: next.y,
      width: next.width,
      height: next.collapsed ? WIDGET_META[type].collapsedHeight : next.height,
    });
    return this.finalizeBounds(type);
  }

  moveBounds(type, bounds, commit = false) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    if (!bounds || typeof bounds !== "object") throw new Error("窗口位置参数无效");
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return false;
    const settings = this.settings();
    const state = settings.state[type];
    const meta = WIDGET_META[type];
    const displays = this.screen.getAllDisplays();
    const primary = this.screen.getPrimaryDisplay();
    const current = this.liveBounds(type) || win.getBounds();
    const collapsed = Boolean(state.collapsed);
    const requested = {
      ...state,
      x: Math.round(Number.isFinite(bounds.x) ? bounds.x : current.x),
      y: Math.round(Number.isFinite(bounds.y) ? bounds.y : current.y),
      // Use the saved expanded size, not the live size: a drag back from a
      // smaller work area restores the user's preference on the target screen.
      width: state.width,
      height: state.height,
      collapsed,
    };
    let resolved = resolveWidgetBounds(type, requested, displays, primary?.id);
    const snapBox = {
      x: resolved.x,
      y: resolved.y,
      width: resolved.width,
      height: collapsed ? meta.collapsedHeight : resolved.height,
    };
    const snapped = snapBoundsToDisplay(snapBox, displays, SNAP_THRESHOLD_DIP);
    resolved = resolveWidgetBounds(
      type,
      { ...requested, x: snapped.x, y: snapped.y },
      displays,
      primary?.id,
    );
    this.moving = true;
    if (this.moveResetTimer) clearTimeout(this.moveResetTimer);
    this.moveResetTimer = setTimeout(() => {
      this.moveResetTimer = null;
      this.moving = false;
    }, 1500);
    this.trace("move-bounds", { type, requested, resolved, collapsed, commit });
    this.applyResolvedBounds(type, resolved, collapsed);
    if (commit) {
      if (this.moveResetTimer) {
        clearTimeout(this.moveResetTimer);
        this.moveResetTimer = null;
      }
      this.moving = false;
      this.finalizeBounds(type);
    }
    return true;
  }

  show(type) {
    if (!isKnownWidgetType(type)) throw new Error(`未知桌面组件：${String(type)}`);
    const settings = this.settings();
    if (!settings.enabled[type]) throw new Error("该桌面组件已关闭，请先在设置中启用");
    this.userHidden.delete(type);
    const win = this.create(type);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    this.onStateChanged();
    return true;
  }

  hide(type) {
    const win = this.windows.get(type);
    this.userHidden.add(type);
    if (!win || win.isDestroyed()) return false;
    this.flushBounds(type);
    win.hide();
    this.onStateChanged();
    return true;
  }

  toggle(type) {
    const win = this.windows.get(type);
    if (win && !win.isDestroyed() && win.isVisible()) {
      this.hide(type);
      return false;
    }
    this.show(type);
    return true;
  }

  destroy(type) {
    const win = this.windows.get(type);
    if (!win || win.isDestroyed()) return;
    this.trace("destroy", { type });
    // Persist while the host still exposes its client rectangle, so detaching
    // cannot replace the saved expanded size with a transient frame size.
    this.flushBounds(type);
    if (this.desktopHost) this.desktopHost.detach();
    this.hostState = this.hostState.mode === "unsupported"
      ? this.hostState
      : { ...this.hostState, mode: "fallback", code: "not-attached", detail: null };
    this.windows.delete(type);
    this.autoConstrained.delete(type);
    win.destroy();
    this.onStateChanged();
  }

  destroyAll() {
    this.quitting = true;
    if (this.desktopHost) this.desktopHost.detach();
    for (const type of WIDGET_TYPES) {
      const win = this.windows.get(type);
      if (win && !win.isDestroyed()) {
        try {
          win.destroy();
        } catch {
          // Keep closing the remaining windows.
        }
      }
    }
    this.windows.clear();
    this.owners.clear();
    this.userHidden.clear();
    this.autoConstrained.clear();
    if (this.hostWatch) clearInterval(this.hostWatch);
    this.hostWatch = null;
    if (this.moveResetTimer) {
      clearTimeout(this.moveResetTimer);
      this.moveResetTimer = null;
    }
    this.moving = false;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  syncEnabled() {
    const settings = this.settings();
    for (const type of WIDGET_TYPES) {
      try {
        if (settings.enabled[type]) {
          const win = this.windows.get(type);
          if (!win || win.isDestroyed()) this.create(type);
        } else {
          this.destroy(type);
        }
      } catch (error) {
        this.errors.set(type, `组件窗口创建失败：${error.message}`);
        this.log(`create ${type} failed`, error);
        this.onStateChanged();
      }
    }
  }

  clampToDisplays() {
    const displays = this.screen.getAllDisplays();
    const primary = this.screen.getPrimaryDisplay();
    const settings = this.settings();
    for (const type of WIDGET_TYPES) {
      const win = this.windows.get(type);
      if (!win || win.isDestroyed()) continue;
      // A live drag/resize owns the geometry; its commit path performs the
      // final clamp and snap against the target display.
      if (this.moving || this.resizing) continue;
      const current = this.liveBounds(type);
      if (!current) continue;
      const resolved = resolveWidgetBounds(
        type,
        { ...settings.state[type], x: current.x, y: current.y, width: current.width, height: current.height },
        displays,
        primary?.id,
      );
      const collapsed = settings.state[type].collapsed;
      const height = collapsed ? WIDGET_META[type].collapsedHeight : resolved.height;
      if (current.x !== resolved.x || current.y !== resolved.y || current.width !== resolved.width || current.height !== height) {
        // Automatic corrections (display removal, DPI change) only apply on
        // screen. They do not overwrite the user's saved expanded size or
        // position, so a display that comes back can restore the preference.
        this.suppressBoundsUntil = Date.now() + 500;
        this.applyResolvedBounds(type, resolved, collapsed);
      }
    }
  }

  typeForWebContents(webContents) {
    if (!webContents || webContents.isDestroyed()) return null;
    return this.owners.get(webContents.id) || null;
  }

  typeForSender(event) {
    if (!event || !event.sender) return null;
    return this.typeForWebContents(event.sender);
  }

  startHostWatch() {
    if (this.hostWatch) clearInterval(this.hostWatch);
    this.hostWatch = setInterval(() => this.checkHost(), 12000);
  }

  checkHost() {
    if (this.quitting || !this.desktopHost) return;
    const settings = this.settings();
    if (!settings.enabled.daily || !settings.desktopIntegration.enabled) return;
    const nativeState = this.desktopHost.state();
    this.trace("host-check", {
      managerMode: this.hostState.mode,
      managerCode: this.hostState.code || null,
      nativeMode: nativeState.mode,
      hostValid: nativeState.hostValid,
      windowValid: nativeState.windowValid,
      hostClass: nativeState.hostClass,
      parentClass: nativeState.parentClass,
      windowClass: nativeState.windowClass,
      hostClassNow: nativeState.hostClassNow,
      hostAlive: nativeState.hostAlive,
      parentIsHost: nativeState.parentIsHost,
      rectWidth: nativeState.rectWidth,
      rectHeight: nativeState.rectHeight,
      clientWidth: nativeState.clientWidth,
      clientHeight: nativeState.clientHeight,
      style: nativeState.style,
      exStyle: nativeState.exStyle,
      attached: nativeState.mode === "attached",
    });
    if (this.hostState.mode === "attached") {
      const state = nativeState;
      if (state.mode === "attached" && state.hostValid !== false) return;
      this.hostState = { ...this.hostState, mode: "recovering", code: "host-lost", detail: "桌面宿主暂时不可用，正在尝试恢复", retryable: true };
      this.onStateChanged();
    } else if (this.hostState.mode !== "recovering" && this.hostState.code !== "attach-failed" && this.hostState.code !== "host-lost") {
      return;
    }
    if ((this.recoveryAttempts || 0) >= 5) return;
    this.recoveryAttempts = (this.recoveryAttempts || 0) + 1;
    try {
      const win = this.windows.get("daily");
      const liveBounds = win && !win.isDestroyed() ? this.liveBounds("daily") : null;
      this.trace("host-recover", { liveBounds, recoveryAttempts: this.recoveryAttempts });
      this.desktopHost.detach();
      if (win && !win.isDestroyed()) {
        this.hostState = { ...this.hostState, mode: "fallback" };
        const attached = this.maybeAttach("daily", win);
        if (attached && liveBounds) {
          const state = this.settings().state.daily;
          const displays = this.screen.getAllDisplays();
          const primary = this.screen.getPrimaryDisplay();
          const resolved = resolveWidgetBounds(
            "daily",
            { ...state, x: liveBounds.x, y: liveBounds.y },
            displays,
            primary?.id,
          );
          this.suppressBoundsUntil = Date.now() + 500;
          this.applyResolvedBounds("daily", resolved, state.collapsed);
          this.persistWindowBounds("daily");
        }
      }
      if (this.hostState.mode === "attached") this.recoveryAttempts = 0;
    } catch (error) {
      this.log("desktop host recovery failed", error);
    }
  }

  effectiveMinimum(type, display) {
    const meta = WIDGET_META[type];
    const area = display && (display.workArea || display.bounds);
    if (!area || !Number.isFinite(area.width) || !Number.isFinite(area.height)) {
      return { width: meta.minWidth, height: meta.minHeight };
    }
    return {
      width: Math.max(1, Math.min(meta.minWidth, Math.floor(area.width))),
      height: Math.max(1, Math.min(meta.minHeight, Math.floor(area.height))),
    };
  }

  // Apply an automatically resolved rectangle and remember whether the target
  // display had to shrink it. User commits clear this marker so their chosen
  // size is still persisted, including sizes below the saved expanded size.
  applyResolvedBounds(type, resolved, collapsed) {
    const state = this.settings().state[type];
    if (!collapsed && (resolved.width !== state.width || resolved.height !== state.height)) {
      this.autoConstrained.set(type, { width: resolved.width, height: resolved.height });
    } else {
      this.autoConstrained.delete(type);
    }
    return this.applyWindowBounds({
      x: resolved.x,
      y: resolved.y,
      width: resolved.width,
      height: collapsed ? WIDGET_META[type].collapsedHeight : resolved.height,
    });
  }

  applyWindowBounds(bounds) {
    const win = this.windows.get("daily");
    if (!win || win.isDestroyed()) return false;
    const meta = WIDGET_META.daily;
    const collapsed = this.settings().state.daily.collapsed;
    const fallback = win.getBounds();
    const target = {
      x: Math.round(Number.isFinite(bounds.x) ? bounds.x : fallback.x),
      y: Math.round(Number.isFinite(bounds.y) ? bounds.y : fallback.y),
      width: Math.round(Number.isFinite(bounds.width) ? bounds.width : fallback.width),
      height: collapsed
        ? meta.collapsedHeight
        : Math.round(Number.isFinite(bounds.height) ? bounds.height : fallback.height),
    };
    const display = typeof this.screen.getDisplayMatching === "function"
      ? this.screen.getDisplayMatching(target)
      : this.screen.getPrimaryDisplay();
    const minimum = this.effectiveMinimum("daily", display);
    const width = Math.max(minimum.width, Math.min(meta.maxWidth, target.width));
    const height = collapsed
      ? meta.collapsedHeight
      : Math.max(minimum.height, Math.min(meta.maxHeight, target.height));
    const dipBounds = { x: target.x, y: target.y, width, height };
    if (this.hostState.mode === "attached" && this.desktopHost) {
      const physical = this.toPhysicalRect(dipBounds);
      return this.desktopHost.setClientScreenBounds({
        x: Math.round(physical.x),
        y: Math.round(physical.y),
        width: Math.round(physical.width),
        height: Math.round(physical.height),
      });
    }
    win.setBounds(dipBounds);
    return true;
  }

  maybeAttach(type, win) {
    if (type !== "daily" || !win || win.isDestroyed()) return false;
    const settings = this.settings();
    if (!settings.desktopIntegration.enabled) {
      this.hostState = { ...this.hostState, mode: "fallback", code: "integration-disabled", detail: "设置中已关闭桌面层适配", retryable: true };
      return false;
    }
    if (!this.desktopHost || typeof this.desktopHost.attach !== "function") {
      this.hostState = { mode: "unsupported", code: "unsupported", detail: "桌面层适配模块不可用", retryable: false };
      return false;
    }
    if (this.hostState.mode === "attached") return true;
    const result = this.desktopHost.attach(win.getNativeWindowHandle(), { childStyle: true });
    this.trace("attach-result", {
      ok: Boolean(result.ok),
      code: result.code || null,
      hostClass: result.hostClass || null,
      parentAfterAttach: result.parentAfterAttach || null,
      hostAlive: result.hostAlive,
    });
    this.hostState = result.ok
      ? { mode: "attached", code: null, detail: null, hostClass: result.hostClass || null, childStyle: Boolean(result.childStyle), retryable: true }
      : { mode: "fallback", code: result.code || "attach-failed", detail: result.detail || "桌面挂载失败", retryable: result.retryable !== false };
    if (result.ok) {
      this.recoveryAttempts = 0;
      this.scheduleAttachedBoundsReapply(type, win);
    }
    return result.ok;
  }

  setDesktopIntegration(enabled) {
    const settings = this.settings();
    const next = {
      ...settings,
      desktopIntegration: { enabled: Boolean(enabled) },
    };
    this.persistWidgets(next);
    if (!enabled) {
      if (this.desktopHost) this.desktopHost.detach();
      this.hostState = { ...this.hostState, mode: "fallback", code: "integration-disabled", detail: "设置中已关闭桌面层适配", retryable: true };
      const win = this.windows.get("daily");
      if (win && !win.isDestroyed()) {
        const state = this.settings().state.daily;
        const displays = this.screen.getAllDisplays();
        const primary = this.screen.getPrimaryDisplay();
        const resolved = resolveWidgetBounds("daily", state, displays, primary?.id);
        this.suppressBoundsUntil = Date.now() + 300;
        this.applyResolvedBounds("daily", resolved, state.collapsed);
        if (!this.userHidden.has("daily")) win.showInactive();
      }
    } else {
      const win = this.windows.get("daily");
      if (win && !win.isDestroyed()) {
        this.maybeAttach("daily", win);
        if (!this.userHidden.has("daily") && !win.isVisible()) win.showInactive();
      }
    }
    this.onStateChanged();
    return this.snapshot();
  }

  retryDesktopAttach() {
    const settings = this.settings();
    this.recoveryAttempts = 0;
    if (!settings.desktopIntegration.enabled) {
      this.hostState = { ...this.hostState, mode: "fallback", code: "integration-disabled", detail: "设置中已关闭桌面层适配", retryable: true };
      return { ...this.hostState };
    }
    const win = this.create("daily");
    const current = this.desktopHost ? this.desktopHost.state() : null;
    if (current?.mode === "attached" && current.hostValid !== false) return { ...this.hostState };
    if (this.desktopHost) this.desktopHost.detach();
    this.hostState = { ...this.hostState, mode: "recovering", code: "host-lost", detail: null, retryable: true };
    this.maybeAttach("daily", win);
    this.onStateChanged();
    return { ...this.hostState };
  }

  restoreVisible() {
    this.clampToDisplays();
    const win = this.create("daily");
    const settings = this.settings();
    if (!settings.enabled.daily) {
      return { ok: false, error: "日常组件已关闭，请先在设置中启用。", integration: { ...this.hostState } };
    }
    win.show();
    win.focus();
    this.onStateChanged();
    return { ok: true, integration: { ...this.hostState } };
  }

  updateView(patch) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("视图参数无效");
    for (const key of Object.keys(patch)) {
      if (key === "modules") throw new Error("模块布局请使用模块接口修改");
      if (!VIEW_UPDATE_KEYS.has(key)) throw new Error(`不支持的视图字段：${key}`);
    }
    const settings = this.settings();
    const nextView = { ...settings.view };
    if (patch.todoRange === "today" || patch.todoRange === "recent") nextView.todoRange = patch.todoRange;
    if (patch.timelineRange === "week" || patch.timelineRange === "range30") nextView.timelineRange = patch.timelineRange;
    if (Object.prototype.hasOwnProperty.call(patch, "fontPercentOverride")) {
      nextView.fontPercentOverride = patch.fontPercentOverride === null
        ? null
        : validateFontPercent(patch.fontPercentOverride);
    }
    const next = { ...settings, view: nextView };
    this.persistWidgets(next);
    this.onStateChanged();
    return this.settings();
  }

  // Narrow module mutation interface. The main process computes every result
  // from the latest persisted list, so two fast clicks cannot duplicate an
  // entry and a stale move cannot resurrect a module that was removed.
  changeWidgetModule(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("模块参数无效");
    const { op, id } = payload;
    if (!MODULE_OPS.has(op)) throw new Error("未知的模块操作");
    if (typeof id !== "string" || !WIDGET_MODULES.includes(id)) throw new Error("未知模块");
    const beforeId = payload.beforeId === undefined ? null : payload.beforeId;
    const settings = this.settings();
    const current = [...settings.view.modules];
    let next = current;
    if (op === "add") {
      if (!current.includes(id)) next = [...current, id];
    } else if (op === "remove") {
      next = current.filter((entry) => entry !== id);
    } else {
      if (!current.includes(id)) return this.settings();
      const without = current.filter((entry) => entry !== id);
      if (beforeId === null) {
        next = [...without, id];
      } else {
        if (typeof beforeId !== "string" || !without.includes(beforeId)) {
          throw new Error("目标模块不在当前布局中");
        }
        const index = without.indexOf(beforeId);
        next = [...without.slice(0, index), id, ...without.slice(index)];
      }
    }
    if (next.length === current.length && next.every((entry, index) => entry === current[index])) {
      return this.settings();
    }
    const nextSettings = { ...settings, view: { ...settings.view, modules: next } };
    this.persistWidgets(nextSettings);
    this.onStateChanged();
    return this.settings();
  }

  dismissMigrationNotice() {
    const settings = this.settings();
    const next = { ...settings, migrationNoticePending: false };
    this.persistWidgets(next);
    this.onStateChanged();
    return this.settings();
  }

  snapshot() {
    const visible = {};
    for (const type of WIDGET_TYPES) {
      const win = this.windows.get(type);
      visible[type] = Boolean(win && !win.isDestroyed() && win.isVisible());
    }
    const settings = this.settings();
    return {
      settingsVersion: settings.settingsVersion,
      enabled: { ...settings.enabled },
      state: JSON.parse(JSON.stringify(settings.state)),
      view: { ...settings.view },
      desktopIntegration: { ...settings.desktopIntegration },
      integration: {
        mode: this.hostState.mode,
        code: this.hostState.code || null,
        detail: this.hostState.detail || null,
        retryable: Boolean(this.hostState.retryable),
      },
      migrationNoticePending: settings.migrationNoticePending,
      errors: Object.fromEntries(this.errors),
      visible,
    };
  }
}

module.exports = { WidgetManager };
