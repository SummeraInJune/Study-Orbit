const port = Number(process.env.DEBUG_CDP_PORT || 9250);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const exceptions = [];
  const consoleErrors = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      exceptions.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || "exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      consoleErrors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      consoleErrors.push(message.params.entry.text);
    }
  });
  function send(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result?.value;
  }
  async function waitFor(expression, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch {
        // Page may be replacing its context.
      }
      await sleep(180);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  }
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  try {
    await send("Page.setWebLifecycleState", { state: "active" });
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  } catch {
    // Older Electron builds can reject focus emulation; DOM inspection still works.
  }
  return { target, socket, send, evaluate, waitFor, exceptions, consoleErrors };
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const report = {};
const pages = [];
for (const target of targets.filter((entry) => entry.type === "page")) {
  const page = await connect(target);
  pages.push(page);
  const key = target.url.includes("widget.html")
    ? `widget-${new URL(target.url).searchParams.get("type")}`
    : "main";
  try {
    await page.waitFor("document.body && document.body.innerText.length > 0");
    await sleep(600);
    report[key] = await page.evaluate(`(async () => {
      const api = window.assignmentApi || null;
      const root = document.querySelector(".widget-root");
      const content = document.querySelector(".widget-content");
      const bodyText = (document.body.innerText || "").replace(/\\s+/g, " ").trim();
      let widgetState = null;
      let desktopSettings = null;
      if (api) {
        try { widgetState = await api.getWidgetState(); } catch (error) { widgetState = { error: error.message }; }
        if (${JSON.stringify(key)} === "main") {
          try { desktopSettings = await api.getDesktopSettings(); } catch (error) { desktopSettings = { error: error.message }; }
        }
      }
      return {
        title: document.title,
        bodyText: bodyText.slice(0, 500),
        rootCollapsed: root ? root.classList.contains("collapsed") : null,
        rootRect: root ? { width: Math.round(root.getBoundingClientRect().width), height: Math.round(root.getBoundingClientRect().height) } : null,
        contentDisplay: content ? getComputedStyle(content).display : null,
        inner: { width: window.innerWidth, height: window.innerHeight },
        navCount: document.querySelectorAll(".nav-item").length,
        headline: document.querySelector("h1, h2")?.innerText || null,
        widgetState,
        desktopSettings: desktopSettings
          ? {
              ok: desktopSettings.ok,
              widgets: desktopSettings.widgets,
              weather: desktopSettings.weather,
              startup: desktopSettings.startup,
              daily: desktopSettings.dailySuggestions,
            }
          : null,
        apiMethods: api ? Object.keys(api).sort() : [],
      };
    })()`);
    report[key].exceptions = page.exceptions.slice(0, 10);
    report[key].consoleErrors = page.consoleErrors.slice(0, 10);
  } catch (error) {
    report[key] = { fatal: error.message, exceptions: page.exceptions, consoleErrors: page.consoleErrors };
  }
}

console.log(JSON.stringify(report, null, 2));
for (const page of pages) {
  try {
    page.socket.close();
  } catch {
    // Closed targets are already gone.
  }
}
for (const page of Object.values(report)) {
  if (page.fatal || page.exceptions?.length || page.consoleErrors?.length) process.exitCode = 1;
}
