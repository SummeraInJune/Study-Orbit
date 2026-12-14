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
  if (message.method === "Runtime.exceptionThrown") {
    exceptions.push(message.params.exceptionDetails?.text || "exception");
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
      // The execution context may be replacing during reload.
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}
async function reloadAndWait() {
  await send("Page.reload", { ignoreCache: true });
  await sleep(1200);
  await waitFor(`document.querySelectorAll(".gantt-shell .bar-wrapper").length >= 5`);
}

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Page.setWebLifecycleState", { state: "active" });
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Page.bringToFront");
await reloadAndWait();

const results = {};

const initial = await evaluate(`(async () => {
  const api = window.assignmentApi;
  let subscribeType = "missing";
  if (api && typeof api.onSyncProgress === "function") {
    const off = api.onSyncProgress(() => {});
    subscribeType = typeof off;
    if (typeof off === "function") off();
  }
  const meta = await api.getMeta();
  const host = document.querySelector(".gantt-shell .gantt-host");
  const bar = document.querySelector('.gantt-shell [data-id="mock_a1"] .bar');
  const manual = document.querySelector('.gantt-shell [data-id="manual_mock-1"] .bar');
  return {
    storePath: meta.storePath,
    assignmentCount: (await api.listAssignments()).length,
    manualCount: (await api.listManualTasks()).length,
    subscribeType,
    weekBars: document.querySelectorAll(".gantt-shell .bar-wrapper").length,
    halfYearBars: document.querySelectorAll(".long-term-shell .bar-wrapper").length,
    unknownRows: document.querySelectorAll(".unknown-row").length,
    barA1Width: bar ? Number(bar.getAttribute("width")) : null,
    manualWidth: manual ? Number(manual.getAttribute("width")) : null,
    hostWidth: host ? host.clientWidth : null,
    legend: [...document.querySelectorAll(".gantt-legend .legend-swatch")].map((el) => getComputedStyle(el).backgroundColor),
  };
})()`);
assert.ok(initial.storePath.includes("xxt-electron-debug"), `unexpected store path: ${initial.storePath}`);
assert.equal(initial.assignmentCount, 5);
assert.equal(initial.manualCount, 1);
assert.equal(initial.subscribeType, "function");
assert.equal(initial.weekBars, 5);
assert.equal(initial.halfYearBars, 2);
assert.equal(initial.unknownRows, 1);
const columnWidth = Math.max(24, initial.hostWidth / 21);
assert.ok(Math.abs(initial.barA1Width - columnWidth * 0.5) < 0.6, "4h bar should keep exact width");
assert.ok(Math.abs(initial.manualWidth - columnWidth * 0.25) < 0.6, "2h manual bar should keep exact width");
results.initial = initial;

await evaluate(`document.querySelector('.gantt-shell [data-id="mock_a1"] .bar').dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
await sleep(500);
const ganttClickMessage = await evaluate(`document.querySelector(".message")?.textContent || ""`);
assert.ok(ganttClickMessage.includes("缺少详情链接"), `unexpected Gantt click message: ${ganttClickMessage}`);
results.ganttClick = { message: ganttClickMessage };

await evaluate(`[...document.querySelectorAll(".nav-item")].find((el) => el.textContent.includes("作业列表")).click()`);
await waitFor(`document.querySelectorAll(".work-row").length >= 5`);
await sleep(300);

const workListBefore = await evaluate(`(async () => {
  const api = window.assignmentApi;
  const syncButton = document.querySelector(".head-actions .btn.primary");
  const scopeButton = [...document.querySelectorAll(".head-actions .btn")].find((el) => el.textContent.includes("同步范围"));
  const unknownRow = [...document.querySelectorAll(".work-row")].find((row) => row.textContent.includes("时间未知作业"));
  return {
    syncText: syncButton ? syncButton.textContent.trim() : null,
    syncDisabled: syncButton ? syncButton.disabled : null,
    scopeText: scopeButton ? scopeButton.textContent.trim() : null,
    timeHint: unknownRow?.querySelector(".time-attempt-hint")?.textContent || null,
    rows: document.querySelectorAll(".work-row").length,
  };
})()`);
assert.ok(workListBefore.syncText.includes("2 门课程"), `unexpected sync label: ${workListBefore.syncText}`);
assert.equal(workListBefore.syncDisabled, false);
assert.ok(workListBefore.scopeText.includes("2 门"));
assert.ok(String(workListBefore.timeHint).includes("未找到时间"));
results.workListBefore = workListBefore;

await evaluate(`[...document.querySelectorAll(".head-actions .btn")].find((el) => el.textContent.includes("同步范围")).click()`);
await waitFor(`Boolean(document.querySelector(".sync-scope-modal"))`);
const scopeBefore = await evaluate(`(() => ({
  total: document.querySelectorAll(".sync-scope-modal .sync-course-item input").length,
  checked: document.querySelectorAll(".sync-scope-modal .sync-course-item input:checked").length,
}))()`);
assert.equal(scopeBefore.total, 2);
assert.equal(scopeBefore.checked, 2);
await evaluate(`[...document.querySelectorAll(".sync-scope-modal .btn")].find((el) => el.textContent.trim() === "清空").click()`);
await evaluate(`[...document.querySelectorAll(".sync-scope-modal .btn")].find((el) => el.textContent.trim() === "应用范围").click()`);
await waitFor(`!document.querySelector(".sync-scope-modal")`);
await sleep(300);
const scopeAfter = await evaluate(`(async () => {
  const api = window.assignmentApi;
  const syncButton = document.querySelector(".head-actions .btn.primary");
  const hint = [...document.querySelectorAll(".hint")].find((el) => el.textContent.includes("同步范围为 0 门"));
  return {
    syncDisabled: syncButton ? syncButton.disabled : null,
    hint: hint ? hint.textContent.trim() : null,
    setting: await api.getSetting("syncScopeUserSet"),
  };
})()`);
assert.equal(scopeAfter.syncDisabled, true);
assert.ok(String(scopeAfter.hint).includes("同步范围为 0 门"));
assert.equal(scopeAfter.setting, true);
results.scope = { before: scopeBefore, after: scopeAfter };

const ipc = await evaluate(`(async () => {
  const api = window.assignmentApi;
  const missing = await api.readWorkTime("missing");
  const invalid = await api.readWorkTime("mock:a2");
  const badSync = await api.syncWorks({ id: "mock:c1", title: "x", url: "https://example.com/visit/stucoursemiddle" });
  const badDetail = await api.openWorkDetail({ id: "mock:a2", detailUrl: "https://example.com/not-allowed" });
  return {
    missing: { ok: missing.ok, error: missing.error, status: missing.status },
    invalid: { ok: invalid.ok, error: invalid.error, status: invalid.status },
    badSync: { ok: badSync.ok, error: badSync.error },
    badDetail: { ok: badDetail.ok, error: badDetail.error },
  };
})()`);
assert.equal(ipc.missing.ok, false);
assert.equal(ipc.missing.error, "作业不存在");
assert.equal(ipc.invalid.ok, false);
assert.ok(String(ipc.invalid.error).includes("缺少可读取的详情地址"));
assert.equal(ipc.badSync.ok, false);
assert.equal(ipc.badSync.error, "只允许读取课程页地址");
assert.equal(ipc.badDetail.ok, false);
assert.ok(String(ipc.badDetail.error).includes("只允许打开课程作业详情地址"));
results.ipc = ipc;

await reloadAndWait();
await evaluate(`[...document.querySelectorAll(".nav-item")].find((el) => el.textContent.includes("作业列表")).click()`);
await waitFor(`document.querySelectorAll(".work-row").length >= 5`);
await sleep(300);
const persisted = await evaluate(`(() => {
  const syncButton = document.querySelector(".head-actions .btn.primary");
  const hint = [...document.querySelectorAll(".hint")].find((el) => el.textContent.includes("同步范围为 0 门"));
  return {
    syncDisabled: syncButton ? syncButton.disabled : null,
    hint: hint ? hint.textContent.trim() : null,
  };
})()`);
assert.equal(persisted.syncDisabled, true);
assert.ok(String(persisted.hint).includes("同步范围为 0 门"));
results.scopePersistence = persisted;

await evaluate(`[...document.querySelectorAll(".nav-item")].find((el) => el.textContent.includes("主界面")).click()`);
await waitFor(`document.querySelectorAll(".gantt-shell .bar-wrapper").length >= 5`);

const sizes = [];
for (const width of [980, 600]) {
  await send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  const size = await evaluate(`(() => ({
    width: window.innerWidth,
    hostWidth: document.querySelector(".gantt-shell .gantt-host")?.clientWidth || null,
    bars: document.querySelectorAll(".gantt-shell .bar-wrapper").length,
  }))()`);
  assert.equal(size.bars, 5);
  sizes.push(size);
}
results.resize = sizes;
await send("Page.bringToFront");
await send("Emulation.clearDeviceMetricsOverride");
const restored = await (async () => {
  const deadline = Date.now() + 5000;
  let value = null;
  while (Date.now() < deadline) {
    value = await evaluate(`(() => {
      const host = document.querySelector(".gantt-shell .gantt-host");
      const bar = document.querySelector('.gantt-shell [data-id="mock_a1"] .bar');
      const hostWidth = host ? host.clientWidth : null;
      return {
        viewport: window.innerWidth,
        hostWidth,
        barWidth: bar ? Number(bar.getAttribute("width")) : null,
        expected4h: hostWidth ? Math.max(24, hostWidth / 21) * 0.5 : null,
      };
    })()`);
    if (value?.barWidth && Math.abs(value.barWidth - value.expected4h) < 0.6) return value;
    await sleep(200);
  }
  return value;
})();
assert.ok(Math.abs(restored.barWidth - restored.expected4h) < 0.6, "chart should rebuild to the restored width");
results.resizeRestored = restored;

const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
const screenshotPath = path.join(os.tmpdir(), "xxt-electron-ui.png");
fs.writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
results.screenshotPath = screenshotPath;
results.consoleErrors = consoleErrors;
results.exceptions = exceptions;
assert.deepEqual(consoleErrors, []);
assert.deepEqual(exceptions, []);

const resultsPath = path.join(os.tmpdir(), "xxt-electron-ui-results.json");
fs.writeFileSync(resultsPath, JSON.stringify(results, null, 2), "utf8");
console.log(`DEBUG_ELECTRON_UI_RESULTS_FILE ${resultsPath}`);
console.log(JSON.stringify(results, null, 2));
socket.close();
