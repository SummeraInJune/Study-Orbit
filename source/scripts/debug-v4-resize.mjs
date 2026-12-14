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
  return { socket, send, evaluate };
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const widget = targets.find((entry) => entry.url.includes("type=daily"));
assert.ok(widget, "daily widget target missing");
const daily = await connect(widget);
const state = async () => (await daily.evaluate("window.assignmentApi.getWidgetState()")).state;
const initial = await daily.evaluate("window.assignmentApi.getWidgetState()");
if (initial.state.collapsed) {
  await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
  await sleep(400);
}
const live = await daily.evaluate("window.assignmentApi.getWidgetState()");
const start = live.liveBounds || live.state;
await daily.evaluate(`window.assignmentApi.resizeWidget('daily', ${JSON.stringify({ ...start, width: 460, height: 720 })}, true)`);
await sleep(400);

const handles = await daily.evaluate("document.querySelectorAll('.resize-handle').length");
assert.equal(handles, 8);
const rect = await daily.evaluate(`(() => {
  const el = document.querySelector('.resize-e');
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
})()`);
await daily.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", buttons: 1, clickCount: 1 });
await sleep(180);
await daily.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x + 120, y: rect.y, button: "left", buttons: 1 });
await sleep(180);
await daily.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x + 120, y: rect.y, button: "left", buttons: 0, clickCount: 1 });
await sleep(600);
const afterPointer = await state();
assert.equal(afterPointer.width >= 560, true, `east handle width ${afterPointer.width}`);
assert.equal(afterPointer.height, 720);

await daily.evaluate("window.assignmentApi.resizeWidget('daily', { x: 5, y: 6, width: 100, height: 100 }, true)");
await sleep(400);
const snappedMinimum = await state();
assert.deepEqual(
  { x: snappedMinimum.x, y: snappedMinimum.y, width: snappedMinimum.width, height: snappedMinimum.height },
  { x: 0, y: 0, width: 360, height: 640 },
);

await daily.evaluate("window.assignmentApi.resizeWidget('daily', { x: 500, y: 300, width: 9999, height: 9999 }, true)");
await sleep(400);
const maximum = await state();
assert.equal(maximum.width, 900);
assert.equal(maximum.height, 1200);

await daily.evaluate("window.assignmentApi.resizeWidget('daily', { x: 500, y: 300, width: 560, height: 700 }, true)");
await sleep(300);
await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', true)");
await sleep(300);
const collapsed = await state();
assert.equal(collapsed.collapsed, true);
assert.equal(collapsed.width, 560);
assert.equal(collapsed.height, 700);
await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
await sleep(400);
const expanded = await state();
assert.equal(expanded.collapsed, false);
assert.equal(expanded.width, 560);
assert.equal(expanded.height, 700);

const scroll = await daily.evaluate(`(() => {
  const panel = document.querySelector('.daily-panel');
  return {
    daily: panel.scrollHeight > panel.clientHeight,
    todo: document.querySelector('.todo-list').scrollHeight > document.querySelector('.todo-list').clientHeight,
    timeline: document.querySelector('.timeline-list').scrollHeight > document.querySelector('.timeline-list').clientHeight,
  };
})()`);
assert.equal(scroll.daily, false);
assert.equal(scroll.todo, true);
assert.equal(scroll.timeline, true);

console.log(JSON.stringify({ handles, afterPointer, snappedMinimum, maximum, collapsed, expanded, scroll }, null, 2));
daily.socket.close();
