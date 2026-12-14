import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.DEBUG_CDP_PORT || 9244);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((target) => target.type === "page" && target.url.includes("localhost:5181"));
if (!page) throw new Error(`Electron renderer target not found on ${port}`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let nextId = 0;
const pending = new Map();
const consoleErrors = [];
const exceptions = [];
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails?.text || "exception");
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
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result?.value;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(expression, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression);
      if (value) return value;
    } catch {
      // Ignore execution-context churn during reload/navigation.
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}
async function clickButton(text, scope = "document") {
  const clicked = await evaluate(`(() => {
    const root = ${scope};
    const button = [...root.querySelectorAll("button")].find((item) => item.textContent.trim().includes(${JSON.stringify(text)}));
    if (!button) return false;
    button.click();
    return true;
  })()`);
  assert.equal(clicked, true, `button not found: ${text}`);
}
async function setInput(selector, value, eventName = "input") {
  const changed = await evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(input.constructor.prototype, "value")?.set;
    if (setter) setter.call(input, ${JSON.stringify(value)});
    else input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event(${JSON.stringify(eventName)}, { bubbles: true }));
    return true;
  })()`);
  assert.equal(changed, true, `input not found: ${selector}`);
}
async function apiTodos() {
  return evaluate(`window.assignmentApi.listTodos()`);
}

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Page.setWebLifecycleState", { state: "active" });
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Page.bringToFront");
await send("Page.reload", { ignoreCache: true });
await sleep(1500);
await waitFor(`document.querySelectorAll(".todo-day-cell").length >= 35 && Boolean(document.querySelector(".todo-calendar-block"))`);
await sleep(500);

const results = {};
const calendar = await evaluate(`(() => {
  const cells = [...document.querySelectorAll(".todo-day-cell")];
  const today = cells.find((cell) => cell.classList.contains("today"));
  return {
    cellCount: cells.length,
    weekdayCount: document.querySelectorAll(".todo-weekdays span").length,
    todayChips: today ? today.querySelectorAll(".todo-chip").length : 0,
    todayText: today ? today.textContent : "",
    navLabels: [...document.querySelectorAll(".nav-item")].map((item) => item.textContent.trim()),
  };
})()`);
assert.ok([35, 42].includes(calendar.cellCount), `unexpected calendar cells: ${calendar.cellCount}`);
assert.equal(calendar.weekdayCount, 7);
assert.equal(calendar.todayChips, 2);
assert.ok(calendar.todayText.includes("今日待办 A"));
assert.ok(calendar.todayText.includes("今日待办 B"));
assert.ok(calendar.navLabels.some((label) => label.includes("待办")));
results.calendar = calendar;

await evaluate(`[...document.querySelectorAll(".todo-day-cell")].find((cell) => cell.classList.contains("today")).click()`);
await waitFor(`Boolean(document.querySelector(".todo-day-modal"))`);
const dayPanel = await evaluate(`(() => ({
  items: document.querySelectorAll(".todo-day-item").length,
  text: document.querySelector(".todo-day-modal").textContent,
}))()`);
assert.equal(dayPanel.items, 2);
assert.ok(dayPanel.text.includes("今日待办 A"));
results.dayPanel = { items: dayPanel.items };

await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-day-item")].find((item) => item.textContent.includes("今日待办 A"));
  row.querySelector('input[type="checkbox"]').click();
})()`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).find((todo) => todo.title === "今日待办 A")?.completed === true)()`);
await clickButton("关闭", `document.querySelector(".todo-day-modal")`);
await waitFor(`!document.querySelector(".todo-day-modal")`);

await evaluate(`document.querySelector(".todo-calendar-actions .btn.primary").click()`);
await waitFor(`Boolean(document.querySelector(".todo-day-modal"))`);
await clickButton("新增待办", `document.querySelector(".todo-day-modal")`);
await waitFor(`Boolean(document.querySelector(".todo-editor-modal"))`);
await setInput('.todo-editor-modal .task-form input:not([type="checkbox"]):not([type="date"])', "调试新增待办");
await setInput(".todo-editor-modal .task-form textarea", "自动化备注");
await clickButton("添加待办", `document.querySelector(".todo-editor-modal")`);
await waitFor(`!document.querySelector(".todo-editor-modal")`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).some((todo) => todo.title === "调试新增待办"))()`);
await waitFor(`document.querySelector(".todo-day-cell.today .todo-day-count")?.textContent === "3"`);
results.created = await evaluate(`(async () => {
  const todo = (await window.assignmentApi.listTodos()).find((item) => item.title === "调试新增待办");
  return { exists: Boolean(todo), note: todo?.note || "", completed: todo?.completed === true };
})()`);
assert.equal(results.created.exists, true);
assert.equal(results.created.note, "自动化备注");
assert.equal(results.created.completed, false);

await evaluate(`[...document.querySelectorAll(".nav-item")].find((item) => item.textContent.includes("待办")).click()`);
await waitFor(`Boolean(document.querySelector(".todo-view")) && document.querySelectorAll(".todo-row").length >= 3`);
const viewBefore = await evaluate(`(() => ({
  groups: document.querySelectorAll(".todo-group").length,
  rows: document.querySelectorAll(".todo-row").length,
  hasNew: [...document.querySelectorAll(".todo-row")].some((row) => row.textContent.includes("调试新增待办")),
}))()`);
assert.ok(viewBefore.groups >= 2);
assert.equal(viewBefore.hasNew, true);
results.view = viewBefore;

await setInput(".todo-toolbar input[type='search']", "调试新增待办");
await waitFor(`document.querySelectorAll(".todo-row").length === 1`);
assert.equal(await evaluate(`document.querySelector(".todo-row").textContent.includes("调试新增待办")`), true);
await setInput(".todo-toolbar input[type='search']", "");

await setInput(".todo-toolbar select", "completed", "change");
await waitFor(`document.querySelectorAll(".todo-row").length > 0 && [...document.querySelectorAll(".todo-row")].every((row) => Boolean(row.querySelector(".todo-completed-title")))`);
const completedFilterCount = await evaluate(`document.querySelectorAll(".todo-row").length`);
assert.ok(completedFilterCount >= 2);
await clickButton("重置筛选", `document.querySelector(".todo-view")`);
await waitFor(`document.querySelectorAll(".todo-row").length >= 3`);

await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-row")].find((item) => item.textContent.includes("调试新增待办"));
  row.querySelector('input[type="checkbox"]').click();
})()`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).find((todo) => todo.title === "调试新增待办")?.completed === true)()`);

await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-row")].find((item) => item.textContent.includes("调试新增待办"));
  [...row.querySelectorAll("button")].find((button) => button.textContent.trim() === "编辑").click();
})()`);
await waitFor(`Boolean(document.querySelector(".todo-editor-modal"))`);
await setInput('.todo-editor-modal .task-form input:not([type="checkbox"]):not([type="date"])', "调试新增待办-改");
await clickButton("保存修改", `document.querySelector(".todo-editor-modal")`);
await waitFor(`!document.querySelector(".todo-editor-modal")`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).some((todo) => todo.title === "调试新增待办-改"))()`);

await evaluate(`window.confirm = () => true`);
await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-row")].find((item) => item.textContent.includes("调试新增待办-改"));
  [...row.querySelectorAll("button")].find((button) => button.textContent.trim() === "删除").click();
})()`);
await waitFor(`(async () => !(await window.assignmentApi.listTodos()).some((todo) => todo.title === "调试新增待办-改"))()`);
results.managed = await evaluate(`(async () => ({
  remainingTitles: (await window.assignmentApi.listTodos()).map((todo) => todo.title),
  rows: document.querySelectorAll(".todo-row").length,
}))()`);
assert.equal(results.managed.remainingTitles.includes("调试新增待办-改"), false);

await evaluate(`[...document.querySelectorAll(".nav-item")].find((item) => item.textContent.includes("主界面")).click()`);
await waitFor(`document.querySelector(".todo-day-cell.today .todo-day-count")?.textContent === "2"`);
const backToCalendar = await evaluate(`(() => {
  const today = document.querySelector(".todo-day-cell.today");
  return {
    count: today.querySelector(".todo-day-count")?.textContent || "",
    chips: today.querySelectorAll(".todo-chip").length,
    completedChips: today.querySelectorAll(".todo-chip.completed").length,
  };
})()`);
assert.equal(backToCalendar.count, "2");
assert.equal(backToCalendar.chips, 2);
assert.ok(backToCalendar.completedChips >= 2);
results.backToCalendar = backToCalendar;

const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
const screenshotPath = path.join(os.tmpdir(), "xxt-todo-ui.png");
fs.writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
results.screenshotPath = screenshotPath;
results.consoleErrors = consoleErrors;
results.exceptions = exceptions;
assert.deepEqual(consoleErrors, []);
assert.deepEqual(exceptions, []);

const resultsPath = path.join(os.tmpdir(), "xxt-todo-ui-results.json");
fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), "utf8");
console.log(`DEBUG_TODO_UI_RESULTS_FILE ${resultsPath}`);
console.log(JSON.stringify(results, null, 2));
socket.close();
