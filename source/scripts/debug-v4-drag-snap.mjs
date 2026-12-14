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
const live = async () => (await daily.evaluate("window.assignmentApi.getWidgetState()")).liveBounds;

const initial = await daily.evaluate("window.assignmentApi.getWidgetState()");
if (initial.state.collapsed) {
  await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
  await sleep(300);
}
await daily.evaluate("window.assignmentApi.resizeWidget('daily', {x:500,y:300,width:460,height:720}, true)");
await sleep(350);
const base = await state();
assert.deepEqual({ x: base.x, y: base.y, width: base.width, height: base.height }, { x: 500, y: 300, width: 460, height: 720 });

const screenWidth = await daily.evaluate("window.screen.width");
const rightTarget = screenWidth - 460;
const rightLive = await daily.evaluate(`window.assignmentApi.moveWidget('daily', {x:${rightTarget - 5},y:300}, false)`);
assert.equal(rightLive.ok, true);
await sleep(160);
const right = await live();
assert.equal(right.x, rightTarget, `right edge live x ${right.x}`);
assert.equal(right.y, 300);

const cornerLive = await daily.evaluate("window.assignmentApi.moveWidget('daily', {x:5,y:5}, false)");
assert.equal(cornerLive.ok, true);
await sleep(160);
const corner = await live();
assert.deepEqual({ x: corner.x, y: corner.y }, { x: 0, y: 0 });

await daily.evaluate("window.assignmentApi.moveWidget('daily', {x:500,y:300}, true)");
await sleep(300);
const committed = await state();
assert.deepEqual({ x: committed.x, y: committed.y, width: committed.width, height: committed.height }, { x: 500, y: 300, width: 460, height: 720 });

const dragStart = await live();
await daily.evaluate(`(() => {
  const el = document.querySelector('.widget-drag');
  el.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles: true, cancelable: true, button: 0, pointerId: 91,
    screenX: ${dragStart.x + 60}, screenY: ${dragStart.y + 20},
  }));
  return true;
})()`);
await sleep(120);
await daily.evaluate(`window.dispatchEvent(new PointerEvent('pointermove', {
  bubbles: true, pointerId: 91,
  screenX: ${dragStart.x + 140}, screenY: ${dragStart.y + 60},
})); true`);
await sleep(200);
const dragDuring = await live();
assert.equal(dragDuring.x, dragStart.x + 80, `drag live x ${dragDuring.x}`);
assert.equal(dragDuring.y, dragStart.y + 40, `drag live y ${dragDuring.y}`);
await daily.evaluate(`window.dispatchEvent(new PointerEvent('pointerup', {
  bubbles: true, pointerId: 91,
  screenX: ${dragStart.x + 140}, screenY: ${dragStart.y + 60},
})); true`);
await sleep(400);
const dragAfter = await state();
assert.deepEqual(
  { x: dragAfter.x, y: dragAfter.y, width: dragAfter.width, height: dragAfter.height },
  { x: dragStart.x + 80, y: dragStart.y + 40, width: 460, height: 720 },
);

await daily.evaluate("window.assignmentApi.moveWidget('daily', {x:5,y:5}, true)");
await sleep(300);
const dragSnap = await state();
assert.deepEqual({ x: dragSnap.x, y: dragSnap.y }, { x: 0, y: 0 });

await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', true)");
await sleep(300);
const collapsedStart = await live();
assert.equal(collapsedStart.height, 48);
await daily.evaluate(`window.assignmentApi.moveWidget('daily', {x:${rightTarget - 5},y:5}, true)`);
await sleep(300);
const collapsedSnap = await live();
assert.equal(collapsedSnap.x, rightTarget);
assert.equal(collapsedSnap.y, 0);
assert.equal(collapsedSnap.height, 48);
await daily.evaluate("window.assignmentApi.setWidgetCollapsed('daily', false)");
await sleep(300);
await daily.evaluate("window.assignmentApi.moveWidget('daily', {x:500,y:300}, true)");
await sleep(300);
const restored = await state();
assert.equal(restored.collapsed, false);
assert.equal(restored.width, 460);
assert.equal(restored.height, 720);

console.log(JSON.stringify({
  right,
  corner,
  committed,
  dragDuring,
  dragAfter,
  dragSnap,
  collapsedStart,
  collapsedSnap,
  restored,
}, null, 2));
daily.socket.close();
