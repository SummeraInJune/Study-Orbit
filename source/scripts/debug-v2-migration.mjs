import assert from "node:assert/strict";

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
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  return { socket, evaluate };
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const pages = targets.filter((entry) => entry.type === "page");
assert.equal(pages.length, 2);
const main = await connect(pages.find((entry) => !entry.url.includes("widget.html")));
const settings = await main.evaluate("window.assignmentApi.getDesktopSettings()");
assert.equal(settings.ok, true);
assert.equal(settings.migration.migrated, true);
assert.equal(settings.migration.hadLegacy, true);
assert.equal(settings.migration.blocked, false);
assert.equal(settings.widgets.migrationNoticePending, true);
assert.deepEqual(settings.widgets.enabled, { daily: true });
assert.deepEqual(
  {
    x: settings.widgets.state.daily.x,
    y: settings.widgets.state.daily.y,
    width: settings.widgets.state.daily.width,
    height: settings.widgets.state.daily.height,
    collapsed: settings.widgets.state.daily.collapsed,
  },
  { x: 60, y: 70, width: 360, height: 640, collapsed: true },
);
assert.equal(settings.startup.settings.launchAtLogin, false);
assert.equal(settings.startup.settings.syncOnLaunch, false);
assert.deepEqual(settings.startup.settings.syncCourseIds, ["mock:c1"]);
assert.equal(settings.weather.enabled, false);
assert.equal(settings.weather.useLocation, false);
assert.equal(settings.dailySuggestions.rotationEnabled, false);
assert.equal(settings.dailySuggestions.intervalSeconds, 12);

await main.evaluate(`[...document.querySelectorAll(".nav-item")].find((el) => el.innerText.includes("设置")).click()`);
await sleep(800);
const settingsView = await main.evaluate(`(() => {
  const panel = document.querySelector(".desktop-settings-panel");
  return {
    notice: panel.querySelector(".desktop-migration-notice")?.innerText || "",
    cards: panel.querySelectorAll(".desktop-toggle-card").length,
    text: panel.innerText,
  };
})()`);
assert.ok(settingsView.notice.includes("桌面组件已合并为日常组件"));
assert.equal(settingsView.cards, 1);
assert.ok(settingsView.text.includes("启用日常组件"));
assert.equal(settingsView.text.includes("甘特图组件"), false);

const dismissed = await main.evaluate("window.assignmentApi.dismissWidgetMigration()");
assert.equal(dismissed.ok, true);
assert.equal(dismissed.state.migrationNoticePending, false);
console.log(JSON.stringify({
  migration: settings.migration,
  daily: settings.widgets.state.daily,
  startup: settings.startup.settings,
  weather: { enabled: settings.weather.enabled, useLocation: settings.weather.useLocation },
  dailySuggestions: settings.dailySuggestions,
  settingsView: { notice: true, cards: settingsView.cards },
}, null, 2));
main.socket.close();
