const { BrowserWindow } = require("electron");

const HOME_URL = "https://i.chaoxing.com/base";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pageError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// Poll a page-side expression until it yields a value the caller accepts.
// Returns the accepted value, or null when the bounded wait expires.
async function waitForJavaScript(webContents, script, options = {}) {
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || 8000);
  const pollMs = Math.max(20, Number(options.pollMs) || 200);
  const accept = typeof options.accept === "function" ? options.accept : (value) => Boolean(value);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!webContents || webContents.isDestroyed()) return null;
    try {
      const value = await webContents.executeJavaScript(script, true);
      if (accept(value)) return value;
    } catch {
      // The page may be navigating; keep polling until the bounded deadline.
    }
    await delay(pollMs);
  }
  return null;
}

function withHiddenPage(session, url, callback, options = {}) {
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || 45000);
  const settleMs = Math.max(0, Number(options.settleMs) || 0);
  const label = options.label || "页面";
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show: false,
      width: 1180,
      height: 820,
      webPreferences: {
        session,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        win.destroy();
      } catch {
        // Ignore teardown errors.
      }
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(pageError("timeout", `${label}加载超时`)), timeoutMs);
    win.webContents.once("did-fail-load", (_event, code, description, failedUrl, isMainFrame) => {
      if (isMainFrame === false) return;
      finish(pageError("load-failed", `${label}加载失败（${code} ${description}）：${failedUrl}`));
    });
    win
      .loadURL(url)
      .then(async () => {
        if (settleMs > 0) await delay(settleMs);
        const value = await callback(win.webContents);
        finish(null, value);
      })
      .catch((error) => {
        finish(error?.code ? error : pageError("load-failed", error?.message || `${label}加载失败`));
      });
  });
}

async function checkLogin(session) {
  return withHiddenPage(
    session,
    HOME_URL,
    async (webContents) => {
      await waitForJavaScript(
        webContents,
        `(() => {
          const text = document.body ? document.body.textContent.trim() : "";
          return text.length > 0;
        })()`,
        { timeoutMs: 8000, pollMs: 200 },
      );
      const state = await webContents.executeJavaScript(
        `(() => {
          const title = (document.title || "").trim();
          const bodyText = (document.body?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 500);
          const hasPassword = !!document.querySelector('input[type="password"]');
          const hasLoginText = /用户登录|请登录/.test(title + " " + bodyText);
          const looksLikeError = /页面不存在|无法访问|加载失败|网络错误|出错了/.test(title + " " + bodyText);
          return { title, hasPassword, hasLoginText, hasContent: bodyText.length > 0, looksLikeError };
        })()`,
        true,
      );
      const login = state.hasPassword || state.hasLoginText;
      const pageFailure = !login && (!state.hasContent || state.looksLikeError);
      return {
        loggedIn: !login && !pageFailure,
        title: state.title,
        url: webContents.getURL(),
        error: pageFailure ? "页面未正常加载，无法确认登录状态" : null,
      };
    },
    { timeoutMs: 45000, settleMs: 0, label: "登录状态页" },
  );
}

module.exports = { checkLogin, withHiddenPage, waitForJavaScript, HOME_URL };
