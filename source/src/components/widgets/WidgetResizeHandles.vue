<script setup>
import { onBeforeUnmount, ref } from "vue";
import { api } from "../../lib/api";

const props = defineProps({
  collapsed: { type: Boolean, default: false },
});

const MIN_WIDTH = 360;
const MIN_HEIGHT = 640;
const MAX_WIDTH = 900;
const MAX_HEIGHT = 1200;
const DIRECTIONS = [
  { dir: "n", label: "从上方调整窗口大小" },
  { dir: "s", label: "从下方调整窗口大小" },
  { dir: "e", label: "从右方调整窗口大小" },
  { dir: "w", label: "从左方调整窗口大小" },
  { dir: "ne", label: "从右上角调整窗口大小" },
  { dir: "nw", label: "从左上角调整窗口大小" },
  { dir: "se", label: "从右下角调整窗口大小" },
  { dir: "sw", label: "从左下角调整窗口大小" },
];

const active = ref(false);
let session = null;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function computeBounds(direction, start, dx, dy) {
  const horizontal = direction.includes("e") ? "e" : direction.includes("w") ? "w" : "";
  const vertical = direction.includes("s") ? "s" : direction.includes("n") ? "n" : "";
  let width = start.width;
  let height = start.height;
  let x = start.x;
  let y = start.y;
  if (horizontal === "e") width = clamp(start.width + dx, MIN_WIDTH, MAX_WIDTH);
  if (horizontal === "w") {
    width = clamp(start.width - dx, MIN_WIDTH, MAX_WIDTH);
    x = start.x + start.width - width;
  }
  if (vertical === "s") height = clamp(start.height + dy, MIN_HEIGHT, MAX_HEIGHT);
  if (vertical === "n") {
    height = clamp(start.height - dy, MIN_HEIGHT, MAX_HEIGHT);
    y = start.y + start.height - height;
  }
  return { x: Math.round(x), y: Math.round(y), width, height };
}

function emitLive(bounds) {
  if (!session) return;
  session.lastBounds = bounds;
  if (session.raf) return;
  session.raf = requestAnimationFrame(() => {
    if (!session) return;
    session.raf = 0;
    const payload = session.lastBounds;
    api.resizeWidget("daily", payload, false).catch(() => {});
  });
}

function onPointerMove(event) {
  if (!session || event.pointerId !== session.pointerId) return;
  event.preventDefault();
  // Rebase across a mixed-DPI boundary instead of applying a screenX/Y jump.
  if (Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio !== session.dpr) {
    session.dpr = window.devicePixelRatio;
    if (session.lastBounds) session.start = { ...session.lastBounds };
    session.startPointer = { x: event.screenX, y: event.screenY };
    return;
  }
  const dx = event.screenX - session.startPointer.x;
  const dy = event.screenY - session.startPointer.y;
  emitLive(computeBounds(session.direction, session.start, dx, dy));
}

function finishResize(event, commit = true) {
  if (!session) return;
  const current = session;
  session = null;
  active.value = false;
  window.removeEventListener("pointermove", onPointerMove, true);
  window.removeEventListener("pointerup", onPointerUp, true);
  window.removeEventListener("pointercancel", onPointerCancel, true);
  window.removeEventListener("blur", onWindowBlur);
  if (current.raf) cancelAnimationFrame(current.raf);
  try {
    if (current.target?.hasPointerCapture?.(current.pointerId)) {
      current.target.releasePointerCapture(current.pointerId);
    }
  } catch {
    // Pointer capture may already be gone after a window blur.
  }
  if (commit && current.lastBounds) {
    api.resizeWidget("daily", current.lastBounds, true).catch(() => {});
  }
}

function onPointerUp(event) {
  if (!session || event.pointerId !== session.pointerId) return;
  finishResize(event, true);
}

function onPointerCancel(event) {
  if (!session || event.pointerId !== session.pointerId) return;
  finishResize(event, true);
}

function onWindowBlur() {
  finishResize(null, true);
}

async function startResize(direction, event) {
  if (props.collapsed || active.value || event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget;
  const startPointer = { x: event.screenX, y: event.screenY };
  const pointerId = event.pointerId;
  const result = await api.getWidgetState();
  if (!result?.ok || !result.state || result.state.collapsed) return;
  const start = result.liveBounds || result.state;
  if (![start.x, start.y, start.width, start.height].every(Number.isFinite)) return;
  active.value = true;
  session = {
    direction,
    start: { x: start.x, y: start.y, width: start.width, height: start.height },
    startPointer,
    dpr: Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1,
    pointerId,
    target,
    lastBounds: null,
    raf: 0,
  };
  try {
    target?.setPointerCapture?.(pointerId);
  } catch {
    // Window-level listeners still keep the gesture alive.
  }
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("blur", onWindowBlur);
}

onBeforeUnmount(() => {
  finishResize(null, true);
});
</script>

<template>
  <div v-if="!collapsed" class="widget-resize-layer" aria-hidden="true">
    <button
      v-for="handle in DIRECTIONS"
      :key="handle.dir"
      type="button"
      class="resize-handle"
      :class="`resize-${handle.dir}`"
      :aria-label="handle.label"
      tabindex="-1"
      @pointerdown="startResize(handle.dir, $event)"
    ></button>
  </div>
</template>
