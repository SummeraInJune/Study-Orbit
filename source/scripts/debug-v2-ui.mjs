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
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
  async function waitFor(expression, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const value = await evaluate(expression);
        if (value) return value;
      } catch {
        // Context may be replacing.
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
    // Optional.
  }
  return { target, socket, evaluate, waitFor, exceptions, consoleErrors };
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const pages = targets.filter((entry) => entry.type === "page");
assert.equal(pages.length, 2, `V2 must expose main + one widget, got ${pages.map((p) => p.url).join(", ")}`);
assert.equal(pages.some((entry) => entry.url.includes("type=gantt") || entry.url.includes("type=todo")), false);
const mainTarget = pages.find((entry) => !entry.url.includes("widget.html"));
const dailyTarget = pages.find((entry) => entry.url.includes("type=daily"));
assert.ok(mainTarget && dailyTarget);
const main = await connect(mainTarget);
const daily = await connect(dailyTarget);
const currentState = await daily.evaluate("window.assignmentApi.getWidgetState()");
const mainWidgetState = await main.evaluate("window.assignmentApi.getWidgetState()");
if (currentState?.state?.collapsed) {
  await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
  await sleep(500);
}
await daily.waitFor("document.body && document.body.innerText.length > 200");
await sleep(600);

const initial = await daily.evaluate(`(async () => {
  const state = await window.assignmentApi.getWidgetState();
  const text = document.body.innerText;
  return {
    state,
    text,
    hasTodo: text.includes("待办"),
    hasTimeline: text.includes("学习任务时间线"),
    hasRecentDeadline: text.includes("最近截止"),
    hasManualCarousel: Boolean(document.querySelector(".suggestion-controls")) || text.includes("上一条提示") || text.includes("暂停轮播") || text.includes("下一条提示"),
    toggleCards: document.querySelectorAll(".desktop-toggle-card").length,
    height: innerHeight,
    width: innerWidth,
    rootScrolls: document.querySelector(".daily-panel").scrollHeight > document.querySelector(".daily-panel").clientHeight + 1,
    todoScroller: getComputedStyle(document.querySelector(".todo-list")).overflowY,
    timelineScroller: getComputedStyle(document.querySelector(".timeline-list")).overflowY,
    todoEditorInitiallyHidden: !document.querySelector(".todo-editor-backdrop"),
  };
})()`);
initial.widgetVisible = mainWidgetState.visible?.daily === true;
assert.equal(initial.state.enabled, true);
assert.equal(initial.widgetVisible, true, "daily widget should be visible after a cold start");
assert.equal(initial.state.settingsVersion, 5);
assert.equal(initial.state.view.todoRange, "today");
assert.equal(initial.state.view.timelineRange, "week");
assert.deepEqual(initial.state.view.modules, ["weather", "suggestions", "todo", "timeline"]);
assert.equal(initial.state.view.fontPercentOverride, null);
assert.equal(initial.hasTodo, true);
assert.equal(initial.hasTimeline, true);
assert.equal(initial.hasRecentDeadline, false);
assert.equal(initial.hasManualCarousel, false);
assert.equal(initial.width, 460);
assert.equal(initial.height, 720);
assert.equal(initial.rootScrolls, false);
assert.equal(initial.todoScroller, "auto");
assert.equal(initial.timelineScroller, "auto");
assert.equal(initial.todoEditorInitiallyHidden, true);

const todoTitle = `V2 待办 ${Date.now()}`;
await daily.evaluate(`(async () => {
  document.querySelector(".todo-head-actions button.primary").click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const input = document.querySelector(".todo-editor input[placeholder='待办标题']");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(input, ${JSON.stringify(todoTitle)});
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 220));
  document.querySelector(".todo-editor button[type=submit]").click();
})()`);
await daily.waitFor(`document.body.innerText.includes(${JSON.stringify(todoTitle)})`);
const mainHasTodo = await main.evaluate(`(async () => (await window.assignmentApi.listTodos()).some((todo) => todo.title === ${JSON.stringify(todoTitle)}))()`);
assert.equal(mainHasTodo, true);

const taskTitle = `V2 学习任务 ${Date.now()}`;
// Keep the synthetic task inside the current week; a fixed calendar date
// eventually falls outside the default week view.
const pad = (value) => String(value).padStart(2, "0");
const taskStart = (() => {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const start = new Date(monday);
  start.setDate(start.getDate() + 2);
  start.setHours(9, 0, 0, 0);
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T09:00`;
})();
const taskEnd = taskStart.replace("T09:00", "T10:00");
await daily.evaluate(`(async () => {
  const button = [...document.querySelectorAll(".timeline-head-actions button")].find((el) => el.innerText.includes("学习任务"));
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 250));
  const inputs = document.querySelectorAll(".daily-timeline-form input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const values = ["V2", ${JSON.stringify(taskTitle)}, ${JSON.stringify(taskStart)}, ${JSON.stringify(taskEnd)}];
  inputs.forEach((input, index) => {
    setter.call(input, values[index]);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await new Promise((resolve) => setTimeout(resolve, 220));
  document.querySelector(".daily-timeline-form button[type=submit]").click();
})()`);
await daily.waitFor(`document.body.innerText.includes(${JSON.stringify(taskTitle)})`);
const mainHasTask = await main.evaluate(`(async () => (await window.assignmentApi.listManualTasks()).some((task) => task.title === ${JSON.stringify(taskTitle)}))()`);
assert.equal(mainHasTask, true);

await daily.evaluate(`[...document.querySelectorAll(".todo-panel .widget-segmented button")].find((el) => el.innerText.includes("近期")).click()`);
await daily.waitFor(`document.querySelector(".todo-panel .widget-segmented button.active")?.innerText.includes("近期")`);
const recentCards = await main.evaluate(`(async () => (await window.assignmentApi.getWidgetState()).view.todoRange)()`);
assert.equal(recentCards, "recent");

const beforeSuggestion = await daily.evaluate(`document.querySelector(".suggestion-text")?.innerText || ""`);
await sleep(9000);
const afterSuggestion = await daily.evaluate(`document.querySelector(".suggestion-text")?.innerText || ""`);
assert.notEqual(beforeSuggestion, "", "suggestion should not be empty");
assert.notEqual(beforeSuggestion, afterSuggestion, "automatic carousel should advance with multiple local suggestions");

const collapsedBefore = await daily.evaluate("innerHeight");
await daily.evaluate("document.querySelector('[aria-label=\"折叠组件\"]').click()");
await daily.waitFor("document.querySelector('.widget-root').classList.contains('collapsed')");
await sleep(350);
const collapsedAfter = await daily.evaluate("innerHeight");
assert.ok(collapsedAfter <= 52, `collapsed height should be near 48, got ${collapsedAfter}`);
await daily.evaluate("document.querySelector('[aria-label=\"展开组件\"]').click()");
await daily.waitFor("!document.querySelector('.widget-root').classList.contains('collapsed')");
await sleep(350);
const expandedAfter = await daily.evaluate("innerHeight");
assert.ok(Math.abs(expandedAfter - collapsedBefore) <= 10, "expanded height should restore");

await main.evaluate(`[...document.querySelectorAll(".nav-item")].find((el) => el.innerText.includes("设置")).click()`);
await main.waitFor("Boolean(document.querySelector('.desktop-settings-panel'))");
const settings = await main.evaluate(`(() => {
  const panel = document.querySelector(".desktop-settings-panel");
  return {
    text: panel.innerText,
    toggleCards: panel.querySelectorAll(".desktop-toggle-card").length,
    integrationStatus: panel.querySelector(".desktop-settings-section:nth-of-type(2)")?.innerText || "",
  };
})()`);
assert.equal(settings.toggleCards, 1);
assert.ok(settings.text.includes("启用日常组件"));
assert.ok(settings.text.includes("桌面层适配"));
assert.equal(settings.text.includes("甘特图组件"), false);
assert.equal(settings.text.includes("待办组件"), false);

assert.deepEqual(daily.exceptions, []);
assert.deepEqual(daily.consoleErrors, []);
assert.deepEqual(main.exceptions, []);
assert.deepEqual(main.consoleErrors, []);

console.log(JSON.stringify({
  initial: {
    enabled: initial.state.enabled,
    widgetVisible: initial.widgetVisible,
    view: initial.state.view,
    integration: initial.state.integration,
    height: initial.height,
    width: initial.width,
  },
  todoTitle,
  taskTitle,
  recentCards,
  carousel: { beforeSuggestion, afterSuggestion },
  collapse: { collapsedBefore, collapsedAfter, expandedAfter },
  settings: {
    toggleCards: settings.toggleCards,
    integrationStatus: settings.integrationStatus.slice(0, 240),
  },
}, null, 2));
for (const page of [main, daily]) page.socket.close();
