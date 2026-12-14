import assert from "node:assert/strict";

// Non-DPI feature regression for the visibility, font, module layout and
// calendar work. It reuses the synthetic fixture from scripts/debug-fixture.mjs
// and expects an isolated Electron instance with desktop integration disabled.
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
  const errors = [];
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
      errors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text || "exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map((arg) => arg.value || arg.description || "").join(" "));
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      errors.push(message.params.entry.text);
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
  await send("Log.enable");
  await send("Page.enable");
  return { socket, evaluate, errors };
}

async function waitFor(client, expression, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await client.evaluate(expression);
      if (value) return value;
    } catch {
      // Ignore churn while Vue re-renders.
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}

async function setHidden(client, kind, id, hidden) {
  const result = await client.evaluate(
    `window.assignmentApi.setItemHidden({ kind: ${JSON.stringify(kind)}, id: ${JSON.stringify(id)}, hidden: ${hidden} })`,
  );
  assert.equal(result.ok, true, result.error);
  await sleep(250);
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const pages = targets.filter((entry) => entry.type === "page");
const mainTarget = pages.find((entry) => !entry.url.includes("widget.html"));
const dailyTarget = pages.find((entry) => entry.url.includes("type=daily"));
assert.ok(mainTarget && dailyTarget, "expected main and daily widget targets");
const main = await connect(mainTarget);
const daily = await connect(dailyTarget);

const widgetState = await daily.evaluate("window.assignmentApi.getWidgetState()");
if (widgetState?.state?.collapsed) {
  await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
  await sleep(400);
}

// Normalize appearance and font overrides left by an earlier interrupted run.
await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 100 })");
await daily.evaluate("window.assignmentApi.updateWidgetView({ fontPercentOverride: null })");
await sleep(300);

// Normalize any hides left by an earlier interrupted run.
const existingCatalog = await main.evaluate("window.assignmentApi.getVisibilityCatalog()");
for (const row of existingCatalog.catalog.courses.filter((entry) => entry.hidden)) {
  await setHidden(main, "course", row.id, false);
}
for (const row of existingCatalog.catalog.assignments.filter((entry) => entry.hiddenDirectly)) {
  await setHidden(main, "assignment", row.id, false);
}

const results = {};

// ---- D1: visibility combinations and cross-window rendering -----------------
const originalAll = await main.evaluate("window.assignmentApi.listAssignments()");
const originalVisible = await main.evaluate("window.assignmentApi.listVisibleAssignments()");
assert.equal(originalAll.length, 5);
assert.deepEqual(originalVisible.map((item) => item.id).sort(), ["mock:a1", "mock:a2", "mock:a3", "mock:a5", "mock:a6"]);

await setHidden(main, "assignment", "mock:a1", true);
let visible = await main.evaluate("window.assignmentApi.listVisibleAssignments()");
assert.equal(visible.length, 4);
assert.equal(visible.some((item) => item.id === "mock:a1"), false);

await setHidden(main, "course", "mock:c1", true);
visible = await main.evaluate("window.assignmentApi.listVisibleAssignments()");
assert.deepEqual(visible.map((item) => item.courseId).sort(), ["mock:c2", "mock:c3", "mock:c3"]);

const catalog = await main.evaluate("window.assignmentApi.getVisibilityCatalog()");
const a1Row = catalog.catalog.assignments.find((row) => row.id === "mock:a1");
const a2Row = catalog.catalog.assignments.find((row) => row.id === "mock:a2");
assert.equal(a1Row.hiddenByCourse, true);
assert.equal(a1Row.hiddenDirectly, true);
assert.equal(a2Row.hiddenByCourse, true);
assert.equal(a2Row.hiddenDirectly, false);

// Raw records and sync logs remain untouched by a display preference.
const rawAfterHide = await main.evaluate("window.assignmentApi.listAssignments()");
assert.equal(rawAfterHide.length, 5);

// The widget timeline reflects the same visible set.
await daily.evaluate("[...document.querySelectorAll('.timeline-panel .widget-segmented button')].find((el) => el.innerText.includes('本周'))?.click()");
await waitFor(daily, "Boolean(document.querySelector('.timeline-list'))");
await sleep(400);
const timelineTitles = await daily.evaluate("[...document.querySelectorAll('.timeline-row .timeline-main strong')].map((el) => el.innerText)");
assert.equal(timelineTitles.some((title) => title.includes("数组与循环")) || timelineTitles.some((title) => title.includes("函数作业")), false);
assert.ok(timelineTitles.some((title) => title.includes("期中测试")), "course c2 must stay visible");
const todoCount = await daily.evaluate("document.querySelectorAll('.todo-row-widget').length");
assert.ok(todoCount > 0, "local todos must remain");

// Main window assignment list and weekly Gantt use the same visible data.
await main.evaluate("[...document.querySelectorAll('.nav-item')].find((el) => el.innerText.includes('作业列表')).click()");
await waitFor(main, "Boolean(document.querySelector('.work-row'))");
await sleep(350);
const workTitles = await main.evaluate("[...document.querySelectorAll('.work-row strong')].map((el) => el.innerText)");
assert.equal(workTitles.some((title) => title.includes("数组与循环") || title.includes("函数作业")), false);
assert.ok(workTitles.some((title) => title.includes("期中测试")));

await main.evaluate("[...document.querySelectorAll('.nav-item')].find((el) => el.innerText.includes('主界面')).click()");
await waitFor(main, "Boolean(document.querySelector('.gantt-shell'))");
await sleep(500);
const barLabels = await main.evaluate("[...document.querySelectorAll('.gantt .bar-label')].map((el) => el.textContent)");
assert.equal(barLabels.some((label) => label.includes("数组与循环") || label.includes("函数作业")), false);
assert.ok(barLabels.some((label) => label.includes("期中测试")));

// Restore the course first: A2 returns, A1 stays hidden; then restore A1.
await setHidden(main, "course", "mock:c1", false);
visible = await main.evaluate("window.assignmentApi.listVisibleAssignments()");
assert.deepEqual(visible.map((item) => item.id).sort(), ["mock:a2", "mock:a3", "mock:a5", "mock:a6"]);
await setHidden(main, "assignment", "mock:a1", false);
visible = await main.evaluate("window.assignmentApi.listVisibleAssignments()");
assert.equal(visible.length, 5);
results.visibility = "course + direct hide/restore and cross-window filtering passed";

// Leave one hide in the store for the restart check.
await setHidden(main, "assignment", "mock:a3", true);

// ---- D3/D4: font scale ------------------------------------------------------
const fontResults = {};
const navFontAt100 = await main.evaluate("parseFloat(getComputedStyle(document.querySelector('.nav-item')).fontSize)");
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "16px");

async function clickFont(delta) {
  const label = delta > 0 ? "增大组件字号" : "减小组件字号";
  await daily.evaluate(`(() => {
    const button = [...document.querySelectorAll('.widget-font-controls button')].find((el) => el.getAttribute('aria-label') === ${JSON.stringify(label)});
    if (button && !button.disabled) button.click();
  })()`);
  await sleep(180);
}

await clickFont(1);
let view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, 110);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "17.6px");

for (let step = 0; step < 6; step += 1) await clickFont(1);
view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, 150);
const plusDisabled = await daily.evaluate("[...document.querySelectorAll('.widget-font-controls button')].find((el) => el.getAttribute('aria-label') === '增大组件字号').disabled");
assert.equal(plusDisabled, true);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "24px");

for (let step = 0; step < 8; step += 1) await clickFont(-1);
view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, 80);
const minusDisabled = await daily.evaluate("[...document.querySelectorAll('.widget-font-controls button')].find((el) => el.getAttribute('aria-label') === '减小组件字号').disabled");
assert.equal(minusDisabled, true);

// Software font 120, widget override survives; then follow the software font.
const appearanceResult = await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 120 })");
assert.equal(appearanceResult.ok, true);
await sleep(300);
const navFontAt120 = await main.evaluate("parseFloat(getComputedStyle(document.querySelector('.nav-item')).fontSize)");
assert.ok(Math.abs(navFontAt120 / navFontAt100 - 1.2) < 0.02, `nav font should grow to 120%, got ${navFontAt120}`);
view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, 80);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "12.8px");
await daily.evaluate("[...document.querySelectorAll('.widget-font-controls button')].find((el) => el.getAttribute('aria-label') === '跟随软件字号').click()");
await sleep(300);
view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, null);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "19.2px");

// From following 120%, A+ saves the absolute 130% (not 120+10 twice).
await clickFont(1);
view = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.equal(view.fontPercentOverride, 130);
await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 110 })");
await sleep(250);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "20.8px");
await daily.evaluate("[...document.querySelectorAll('.widget-font-controls button')].find((el) => el.getAttribute('aria-label') === '跟随软件字号').click()");
await sleep(250);
assert.equal(await daily.evaluate("document.documentElement.style.fontSize"), "17.6px");

// Narrow window + large font: toolbar and todo editor save button stay reachable.
await daily.evaluate("window.assignmentApi.resizeWidget('daily', { x: 120, y: 120, width: 360, height: 640 }, true)");
await sleep(400);
await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 150 })");
await sleep(350);
const narrowLayout = await daily.evaluate(`(() => {
  const toolbar = document.querySelector('.daily-module-toolbar');
  const addButton = [...document.querySelectorAll('.daily-module-toolbar button')].find((el) => el.innerText.includes('添加模块'));
  const todoButton = document.querySelector('.todo-head-actions button.primary');
  if (todoButton) todoButton.click();
  return {
    toolbarVisible: Boolean(toolbar && toolbar.getBoundingClientRect().height > 0),
    addVisible: Boolean(addButton && addButton.getBoundingClientRect().bottom <= innerHeight),
    innerHeight,
  };
})()`);
await sleep(400);
const editorLayout = await daily.evaluate(`(() => {
  const form = document.querySelector('.todo-editor');
  if (!form) return { form: false };
  const save = form.querySelector('button[type=submit]');
  const rect = save.getBoundingClientRect();
  return {
    form: true,
    saveVisible: rect.top >= 0 && rect.bottom <= innerHeight,
    saveBottom: Math.round(rect.bottom),
    innerHeight,
    panelScrollable: getComputedStyle(document.querySelector('.todo-editor-backdrop').parentElement).overflowY,
  };
})()`);
assert.equal(narrowLayout.toolbarVisible, true);
assert.equal(narrowLayout.addVisible, true);
assert.equal(editorLayout.form, true);
assert.equal(editorLayout.saveVisible, true, `save button must stay reachable: ${JSON.stringify(editorLayout)}`);
await daily.evaluate("document.querySelector('.todo-editor button[type=button]')?.click()");

// Reset software font for the remaining checks.
await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 100 })");
await sleep(300);
fontResults.steps = "110 to 150 and down to 80 with disabled bounds";
fontResults.follow = "software 120/110 and follow both applied; override survived software changes";
fontResults.narrow = narrowLayout;
results.fonts = fontResults;

// ---- D5: module drag, cancel, keyboard and unsaved form ---------------------
await daily.evaluate("window.assignmentApi.resizeWidget('daily', { x: 120, y: 120, width: 460, height: 720 }, true)");
await sleep(300);
// Ensure the default order before dragging.
let order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
if (order.join(",") !== "weather,suggestions,todo,timeline") {
  await daily.evaluate(`(async () => {
    const api = window.assignmentApi;
    for (const id of ["weather", "suggestions", "todo", "timeline"]) {
      const current = (await api.getWidgetState()).view.modules;
      if (current.includes(id)) await api.changeWidgetModule({ op: "remove", id });
    }
    for (const id of ["weather", "suggestions", "todo", "timeline"]) await api.changeWidgetModule({ op: "add", id });
  })()`);
  await sleep(400);
}
await waitFor(daily, "Boolean(document.querySelector('.daily-module-toolbar'))");
await daily.evaluate("[...document.querySelectorAll('.daily-module-toolbar button')].find((el) => el.innerText.includes('编辑布局')).click()");
await sleep(200);
const dragged = await daily.evaluate(`(async () => {
  const handle = document.querySelector('[data-module="timeline"] .module-drag-handle');
  const target = document.querySelector('[data-module="weather"]');
  if (!handle || !target) return false;
  const hr = handle.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  const pointerId = 77;
  handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId, clientX: hr.left + 6, clientY: hr.top + 6 }));
  window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId, clientX: hr.left + 6, clientY: tr.top + 2 }));
  await new Promise((resolve) => setTimeout(resolve, 80));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId, clientX: hr.left + 6, clientY: tr.top + 2 }));
  return true;
})()`);
assert.equal(dragged, true);
await sleep(500);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.deepEqual(order, ["timeline", "weather", "suggestions", "todo"]);

// Escape during a drag restores the confirmed order.
await daily.evaluate(`(async () => {
  const handle = document.querySelector('[data-module="timeline"] .module-drag-handle');
  const target = document.querySelector('[data-module="todo"]');
  const hr = handle.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 78, clientX: hr.left + 6, clientY: hr.top + 6 }));
  window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 78, clientX: hr.left + 6, clientY: tr.bottom - 2 }));
  await new Promise((resolve) => setTimeout(resolve, 80));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 78, clientX: hr.left + 6, clientY: tr.bottom - 2 }));
})()`);
await sleep(350);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.deepEqual(order, ["timeline", "weather", "suggestions", "todo"]);

// Keyboard reordering + open editor stays mounted.
await daily.evaluate("[...document.querySelectorAll('[data-module=\"timeline\"] .module-edit-actions button')].find((el) => el.getAttribute('aria-label') === '下移模块').click()");
await sleep(400);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.equal(order[0], "weather");
assert.equal(order[1], "timeline");

const formKept = await daily.evaluate(`(() => {
  const button = document.querySelector('.todo-head-actions button.primary');
  if (button) button.click();
  return true;
})()`);
assert.equal(formKept, true);
await sleep(250);
await daily.evaluate("[...document.querySelectorAll('[data-module=\"todo\"] .module-edit-actions button')].find((el) => el.getAttribute('aria-label') === '上移模块').click()");
await sleep(350);
const editorStillOpen = await daily.evaluate("Boolean(document.querySelector('.todo-editor'))");
assert.equal(editorStillOpen, true, "an open form must survive reordering");
await daily.evaluate("document.querySelector('.todo-editor button[type=button]')?.click()");
results.drag = { finalOrderAfterKeyboard: order, editorSurvived: editorStillOpen };

// ---- D6: add/remove and an explicit empty layout ---------------------------
await daily.evaluate("[...document.querySelectorAll('.daily-module-toolbar button')].find((el) => el.innerText.includes('完成编辑')).click()");
await sleep(150);
await daily.evaluate("window.confirm = () => true");
await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  for (const id of ["weather", "suggestions", "todo", "timeline"]) {
    const current = (await api.getWidgetState()).view.modules;
    if (current.includes(id)) await api.changeWidgetModule({ op: "remove", id });
  }
})()`);
await sleep(400);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.deepEqual(order, []);
assert.equal(await daily.evaluate("Boolean(document.querySelector('.daily-module-empty'))"), true);
assert.equal(await daily.evaluate("Boolean([...document.querySelectorAll('.daily-module-toolbar button')].find((el) => el.innerText.includes('添加模块')))"), true);

// Two add requests for the same module leave one instance.
const duplicate = await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  await api.changeWidgetModule({ op: "add", id: "todo" });
  await api.changeWidgetModule({ op: "add", id: "todo" });
  return (await api.getWidgetState()).view.modules;
})()`);
assert.deepEqual(duplicate, ["todo"]);

// Add the remaining modules one by one; the entry becomes disabled.
await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  for (const id of ["weather", "suggestions", "timeline"]) await api.changeWidgetModule({ op: "add", id });
})()`);
await sleep(400);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.deepEqual(order, ["todo", "weather", "suggestions", "timeline"]);
const allAdded = await daily.evaluate(`(() => {
  const button = [...document.querySelectorAll('.daily-module-toolbar button')].find((el) => el.innerText.includes('添加模块'));
  return { disabled: button.disabled, hint: document.querySelector('.daily-module-toolbar .widget-note')?.innerText || '' };
})()`);
assert.equal(allAdded.disabled, true);
assert.ok(allAdded.hint.includes("已添加全部模块"));

// Keep only the suggestion module; weather/todo/timeline data is not deleted.
await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  for (const id of ["weather", "todo", "timeline"]) await api.changeWidgetModule({ op: "remove", id });
})()`);
await sleep(450);
order = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.modules)()");
assert.deepEqual(order, ["suggestions"]);
const onlySuggestion = await daily.evaluate(`(() => ({
  hasWeather: Boolean(document.querySelector('.daily-module-weather')),
  hasTodo: Boolean(document.querySelector('.daily-module-todo')),
  hasTimeline: Boolean(document.querySelector('.daily-module-timeline')),
  text: document.querySelector('.suggestion-text')?.innerText || '',
}))()`);
assert.equal(onlySuggestion.hasWeather, false);
assert.equal(onlySuggestion.hasTodo, false);
assert.equal(onlySuggestion.hasTimeline, false);

// Re-adding keeps existing todo/timeline data and ranges.
const todoRangeBefore = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view.todoRange)()");
await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  await api.changeWidgetModule({ op: "add", id: "todo" });
  await api.changeWidgetModule({ op: "add", id: "timeline" });
  await api.changeWidgetModule({ op: "add", id: "weather" });
})()`);
await sleep(600);
const restored = await daily.evaluate(`(() => ({
  todoRows: document.querySelectorAll('.todo-row-widget').length,
  timelineRows: document.querySelectorAll('.timeline-row').length,
  view: null,
}))()`);
const restoredView = await daily.evaluate("(async () => (await window.assignmentApi.getWidgetState()).view)()");
assert.ok(restored.todoRows > 0, "existing todos must return after re-adding the module");
assert.equal(restoredView.todoRange, todoRangeBefore);
results.modules = {
  emptySaved: true,
  duplicateAddGuard: duplicate,
  allAdded,
  onlySuggestion,
  restored: { ...restored, todoRange: restoredView.todoRange },
};

// Leave an explicit empty layout and the a3 hide for the restart checks.
await daily.evaluate(`(async () => {
  const api = window.assignmentApi;
  for (const id of (await api.getWidgetState()).view.modules) await api.changeWidgetModule({ op: "remove", id });
})()`);
await sleep(350);

await main.evaluate("window.assignmentApi.setAppearance({ fontPercent: 100 })");
await main.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");

const errorLog = [...main.errors, ...daily.errors];
assert.deepEqual(errorLog, []);
console.log(JSON.stringify({ results, consoleErrors: errorLog }, null, 2));
main.socket.close();
daily.socket.close();
