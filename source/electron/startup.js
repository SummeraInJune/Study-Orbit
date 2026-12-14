const AUTOSTART_ARG = "--autostart";

function isAutostartArgv(argv) {
  return Array.isArray(argv) && argv.includes(AUTOSTART_ARG);
}

function loginItemStatus(app) {
  const supported = Boolean(app?.isPackaged) && ["win32", "darwin"].includes(process.platform);
  if (!supported) {
    return {
      supported: false,
      openAtLogin: false,
      reason: process.platform === "win32" || process.platform === "darwin"
        ? "开发模式不写入系统开机启动，打包安装后生效。"
        : "当前平台暂不支持开机自启动。",
    };
  }
  try {
    const status = app.getLoginItemSettings({ args: [AUTOSTART_ARG] });
    return {
      supported: true,
      openAtLogin: Boolean(status.openAtLogin),
      wasOpenedAtLogin: Boolean(status.wasOpenedAtLogin),
      executableWillLaunchAtLogin: Boolean(status.executableWillLaunchAtLogin),
      reason: null,
    };
  } catch (error) {
    return { supported: false, openAtLogin: false, reason: error.message };
  }
}

function setLoginItemEnabled(app, enabled) {
  if (!app?.isPackaged) {
    return { ok: false, error: "开发模式不写入系统开机启动，打包安装后生效。" };
  }
  if (!["win32", "darwin"].includes(process.platform)) {
    return { ok: false, error: "当前平台暂不支持开机自启动。" };
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      openAsHidden: false,
      path: process.execPath,
      args: Boolean(enabled) ? [AUTOSTART_ARG] : [],
    });
    const status = loginItemStatus(app);
    return { ok: true, status };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function shouldShowMainWindowOnStart({ autostart, startupSettings }) {
  if (!autostart) return true;
  return startupSettings?.showMainWindowOnLaunch === true;
}

module.exports = {
  AUTOSTART_ARG,
  isAutostartArgv,
  loginItemStatus,
  setLoginItemEnabled,
  shouldShowMainWindowOnStart,
};
