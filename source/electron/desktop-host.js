const fs = require("node:fs");
const path = require("node:path");

function candidatePaths() {
  const paths = [
    path.join(__dirname, "../native/desktop-host/build/Release/desktop_host.node"),
    path.join(__dirname, "../native/desktop-host/build/Release/desktop_host.node"),
  ];
  if (process.resourcesPath) {
    paths.push(path.join(process.resourcesPath, "native", "desktop_host.node"));
    paths.push(path.join(process.resourcesPath, "app.asar.unpacked", "native", "desktop_host.node"));
  }
  return [...new Set(paths)];
}

function loadNative() {
  if (process.platform !== "win32") {
    return { native: null, error: "当前平台不提供桌面层适配" };
  }
  for (const candidate of candidatePaths()) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const native = require(candidate);
      // Contract v2 reports/accepts the client area in screen physical pixels.
      // An older .node file without the marker would mix DIP and physical
      // units, so it is treated as unavailable and the widget uses a plain
      // window instead.
      if (Number(native.apiVersion) !== 2
        || native.boundsUnits !== "screen-physical-client"
        || typeof native.getClientScreenBounds !== "function"
        || typeof native.setClientScreenBounds !== "function") {
        return {
          native: null,
          error: "桌面适配模块版本不兼容（需要客户区物理像素契约 v2）；已回退普通窗口，请重新构建 native。",
        };
      }
      return { native, error: null };
    } catch (error) {
      return { native: null, error: `桌面适配模块加载失败：${error.message}` };
    }
  }
  return { native: null, error: "桌面适配模块尚未构建" };
}

const loaded = loadNative();

class DesktopHost {
  constructor() {
    this.native = loaded.native;
    this.loadError = loaded.error;
    this.mode = this.native ? "fallback" : "unsupported";
    this.code = this.native ? "not-attached" : "unsupported";
    this.detail = this.loadError;
  }

  get available() {
    return Boolean(this.native);
  }

  state() {
    if (!this.native) {
      return {
        mode: this.mode,
        code: this.code,
        detail: this.detail,
        retryable: false,
      };
    }
    try {
      const state = this.native.state();
      return {
        mode: state.attached ? "attached" : this.mode,
        code: state.attached ? null : this.code,
        detail: state.attached ? null : this.detail,
        hostClass: state.hostClass || null,
        parentClass: state.parentClass || null,
        windowClass: state.windowClass || null,
        hostClassNow: state.hostClassNow || null,
        hostAlive: state.hostAlive !== false,
        parentIsHost: Boolean(state.parentIsHost),
        rectWidth: state.rectWidth || 0,
        rectHeight: state.rectHeight || 0,
        clientWidth: state.clientWidth || 0,
        clientHeight: state.clientHeight || 0,
        style: state.style || 0,
        exStyle: state.exStyle || 0,
        hostValid: state.hostValid !== false,
        childStyle: Boolean(state.childStyle),
        windowValid: Boolean(state.windowValid),
        boundsUnits: "screen-physical-client",
        retryable: true,
      };
    } catch (error) {
      return { mode: "fallback", code: "state-failed", detail: error.message, retryable: true };
    }
  }

  attach(windowHandle, options = {}) {
    if (!this.native) {
      this.mode = "unsupported";
      this.code = "unsupported";
      this.detail = this.loadError;
      return { ok: false, mode: "fallback", code: "unsupported", detail: this.loadError, retryable: false };
    }
    if (!Buffer.isBuffer(windowHandle)) {
      return { ok: false, mode: "fallback", code: "bad-handle", detail: "窗口句柄无效", retryable: true };
    }
    try {
      const result = this.native.attach(windowHandle, { childStyle: options.childStyle !== false });
      if (result?.ok) {
        this.mode = "attached";
        this.code = null;
        this.detail = null;
      } else {
        this.mode = "fallback";
        this.code = result?.code || "attach-failed";
        this.detail = result?.detail || "桌面挂载失败";
      }
      return { ...result, retryable: true };
    } catch (error) {
      this.mode = "fallback";
      this.code = "attach-failed";
      this.detail = error.message;
      return { ok: false, mode: "fallback", code: "attach-failed", detail: error.message, retryable: true };
    }
  }

  focus() {
    if (!this.native || !this.native.focus) return { ok: false, error: "桌面层焦点不可用" };
    try {
      return this.native.focus();
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  detach() {
    if (!this.native) return;
    try {
      this.native.detach();
    } catch {
      // A destroyed window may already have released the host relationship.
    }
    this.mode = "fallback";
    this.code = "not-attached";
    this.detail = null;
  }

  // Returns the client area in screen physical pixels. The caller converts it
  // to DIP exactly once with screen.screenToDipRect(null, rect).
  getClientScreenBounds() {
    if (!this.native) return null;
    try {
      const result = this.native.getClientScreenBounds();
      return result?.ok ? result : null;
    } catch {
      return null;
    }
  }

  // Accepts a client rectangle in screen physical pixels; the caller converts
  // the target DIP rectangle once with screen.dipToScreenRect(null, rect).
  setClientScreenBounds(bounds) {
    if (!this.native || !bounds) return false;
    try {
      const result = this.native.setClientScreenBounds(
        Math.round(bounds.x),
        Math.round(bounds.y),
        Math.round(bounds.width),
        Math.round(bounds.height),
      );
      return Boolean(result?.ok);
    } catch {
      return false;
    }
  }
}

module.exports = { DesktopHost, desktopHostPaths: candidatePaths() };
