import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.DEBUG_CDP_PORT || 9243);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((target) =>
  target.type === "page"
  && target.url.includes("localhost:5181")
  && !target.url.includes("widget.html"));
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

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Page.setWebLifecycleState", { state: "active" });
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Page.bringToFront");
await send("Page.reload", { ignoreCache: true });
await sleep(1500);
await waitFor(`document.querySelectorAll(".todo-day-cell").length >= 35 && Boolean(document.querySelector(".todo-calendar-block"))`);
await sleep(400);

const layout = await evaluate(`(() => {
  const children = [...document.querySelector(".view").children];
  const indexOf = (className) => children.findIndex((child) => child.classList.contains(className));
  return {
    calendarCount: document.querySelectorAll(".todo-calendar-block").length,
    ganttIndex: indexOf("gantt-shell"),
    longTermIndex: indexOf("long-term-block"),
    calendarIndex: indexOf("todo-calendar-block"),
    unknownIndex: indexOf("unknown-block"),
    navLabels: [...document.querySelectorAll(".nav-item")].map((item) => {
      const full = item.querySelector(".nav-label-full");
      return full && getComputedStyle(full).display !== "none" ? full.textContent.trim() : item.textContent.trim();
    }),
  };
})()`);
assert.equal(layout.calendarCount, 1);
assert.ok(layout.ganttIndex >= 0);
assert.ok(layout.longTermIndex > layout.ganttIndex);
assert.ok(layout.calendarIndex > layout.longTermIndex, "calendar must follow the long-term block");
assert.ok(layout.unknownIndex > layout.calendarIndex, "calendar must precede the unknown-time block");
assert.deepEqual(layout.navLabels, ["主界面", "作业列表", "自添学习任务", "待办", "设置"]);

const initialColors = await evaluate(`(() => {
  const chips = [...document.querySelectorAll(".todo-day-cell.today .todo-chip")];
  return chips.map((chip) => ({
    text: chip.textContent.trim(),
    color: getComputedStyle(chip).borderLeftColor,
    background: getComputedStyle(chip).backgroundColor,
  }));
})()`);
assert.ok(initialColors.some((item) => item.text.includes("今日待办 A")));
assert.ok(initialColors.some((item) => item.color === "rgb(143, 183, 255)"));

await evaluate(`[...document.querySelectorAll(".todo-day-cell.today .todo-chip")].find((chip) => chip.textContent.includes("今日待办 A")).click()`);
await waitFor(`Boolean(document.querySelector(".todo-editor-modal"))`);
const editorBefore = await evaluate(`(() => ({
  color: document.querySelector('.todo-editor-modal input[type="color"]')?.value || "",
  presets: document.querySelectorAll(".todo-color-preset").length,
}))()`);
assert.equal(editorBefore.color, "#8fb7ff");
assert.equal(editorBefore.presets, 6);
await setInput('.todo-editor-modal input[type="color"]', "#ff0000");
await clickButton("保存修改", `document.querySelector(".todo-editor-modal")`);
await waitFor(`!document.querySelector(".todo-editor-modal")`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).find((todo) => todo.title === "今日待办 A")?.color === "#ff0000")()`);
const customColor = await waitFor(`(() => {
  const chip = [...document.querySelectorAll(".todo-day-cell.today .todo-chip")].find((item) => item.textContent.includes("今日待办 A"));
  if (!chip) return null;
  return { color: getComputedStyle(chip).borderLeftColor, background: getComputedStyle(chip).backgroundColor };
})()`);
assert.equal(customColor.color, "rgb(255, 0, 0)");

await evaluate(`[...document.querySelectorAll(".nav-item")].find((item) => item.textContent.includes("待办")).click()`);
await waitFor(`Boolean(document.querySelector(".todo-view")) && document.querySelectorAll(".todo-row").length >= 3`);
const rowColor = await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-row")].find((item) => item.textContent.includes("今日待办 A"));
  return row ? getComputedStyle(row).borderLeftColor : "";
})()`);
assert.equal(rowColor, "rgb(255, 0, 0)");

await evaluate(`(() => {
  const row = [...document.querySelectorAll(".todo-row")].find((item) => item.textContent.includes("今日待办 A"));
  [...row.querySelectorAll("button")].find((button) => button.textContent.trim() === "编辑").click();
})()`);
await waitFor(`Boolean(document.querySelector(".todo-editor-modal"))`);
await evaluate(`[...document.querySelectorAll(".todo-color-preset")].find((button) => button.title === "#4ade80").click()`);
await clickButton("保存修改", `document.querySelector(".todo-editor-modal")`);
await waitFor(`!document.querySelector(".todo-editor-modal")`);
await waitFor(`(async () => (await window.assignmentApi.listTodos()).find((todo) => todo.title === "今日待办 A")?.color === "#4ade80")()`);

await evaluate(`[...document.querySelectorAll(".nav-item")].find((item) => item.textContent.includes("主界面")).click()`);
await waitFor(`document.querySelectorAll(".todo-day-cell").length >= 35`);
await evaluate(`window.scrollTo(0, 0)`);
await sleep(300);
const screenshot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
const screenshotPath = path.join(os.tmpdir(), "xxt-todo-color-ui.png");
fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));

const results = {
  layout,
  initialColors,
  editorBefore,
  customColor,
  rowColor,
  finalColor: await evaluate(`(async () => (await window.assignmentApi.listTodos()).find((todo) => todo.title === "今日待办 A")?.color)()`),
  screenshotPath,
  consoleErrors,
  exceptions,
};
assert.equal(results.finalColor, "#4ade80");
assert.deepEqual(consoleErrors, []);
assert.deepEqual(exceptions, []);
const resultsPath = path.join(os.tmpdir(), "xxt-todo-color-ui-results.json");
fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), "utf8");
console.log(`DEBUG_TODO_COLOR_UI_RESULTS_FILE ${resultsPath}`);
console.log(JSON.stringify(results, null, 2));
socket.close();
