<script setup>
import { onBeforeUnmount, ref } from "vue";
import { api } from "../../lib/api";
import WidgetResizeHandles from "./WidgetResizeHandles.vue";

defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: "" },
  collapsed: { type: Boolean, default: false },
  error: { type: String, default: "" },
  fontPercent: { type: Number, default: 100 },
  fontOverride: { type: Boolean, default: false },
  canDecreaseFont: { type: Boolean, default: false },
  canIncreaseFont: { type: Boolean, default: false },
});
const emit = defineEmits(["toggle-collapse", "close", "settings", "font-step", "font-follow"]);

const dragging = ref(false);
let drag = null;
let rafId = 0;
let loadToken = 0;

function clearListeners() {
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);
  window.removeEventListener("blur", onPointerUp);
}

function releaseCapture() {
  if (!drag) return;
  try {
    if (drag.target?.hasPointerCapture?.(drag.pointerId)) {
      drag.target.releasePointerCapture(drag.pointerId);
    }
  } catch {
    // The window may already be gone while the pointer is being released.
  }
}

function applyDragFrame() {
  rafId = 0;
  if (!drag || !drag.startBounds || drag.finished) return;
  const dx = drag.lastScreenX - drag.startScreenX;
  const dy = drag.lastScreenY - drag.startScreenY;
  drag.lastBounds = {
    x: drag.startBounds.x + dx,
    y: drag.startBounds.y + dy,
  };
  api.moveWidget("daily", drag.lastBounds, false).catch(() => {});
}

function onPointerMove(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  // Crossing a display with a different scale factor changes screenX/Y
  // semantics. Rebase the pointer against the last applied DIP position
  // instead of letting the coordinate jump move the window.
  if (Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio !== drag.dpr) {
    drag.dpr = window.devicePixelRatio;
    if (drag.lastBounds && drag.startBounds) {
      drag.startBounds = { ...drag.startBounds, x: drag.lastBounds.x, y: drag.lastBounds.y };
    }
    drag.startScreenX = event.screenX;
    drag.startScreenY = event.screenY;
    drag.lastScreenX = event.screenX;
    drag.lastScreenY = event.screenY;
    return;
  }
  drag.lastScreenX = event.screenX;
  drag.lastScreenY = event.screenY;
  if (!drag.startBounds) return;
  const dx = event.screenX - drag.startScreenX;
  const dy = event.screenY - drag.startScreenY;
  if (dx * dx + dy * dy > 4) drag.moved = true;
  if (!rafId) rafId = requestAnimationFrame(applyDragFrame);
}

function finishDrag(commit) {
  if (!drag || drag.finished) return;
  drag.finished = true;
  clearListeners();
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  releaseCapture();
  const lastBounds = drag.lastBounds;
  const moved = drag.moved;
  drag = null;
  dragging.value = false;
  if (commit && moved && lastBounds) {
    api.moveWidget("daily", lastBounds, true).catch(() => {});
  }
}

function onPointerUp(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  finishDrag(true);
}

function onPointerDown(event) {
  if (event.button !== 0 || drag) return;
  if (event.target.closest?.(".widget-actions, button, a, input, select, textarea")) return;
  const target = event.currentTarget;
  const pointerId = event.pointerId;
  const startScreenX = event.screenX;
  const startScreenY = event.screenY;
  event.preventDefault();
  try {
    target.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic test events have no active pointer to capture.
  }
  drag = {
    pointerId,
    target,
    startScreenX,
    startScreenY,
    lastScreenX: startScreenX,
    lastScreenY: startScreenY,
    dpr: Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1,
    startBounds: null,
    lastBounds: null,
    moved: false,
    finished: false,
  };
  dragging.value = true;
  const token = ++loadToken;
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("blur", onPointerUp);
  api.getWidgetState()
    .then((result) => {
      if (!drag || drag.finished || token !== loadToken) return;
      const bounds = result?.liveBounds || result?.state;
      if (!bounds || !["x", "y"].every((key) => Number.isFinite(bounds[key]))) {
        finishDrag(false);
        return;
      }
      drag.startBounds = {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      };
      drag.lastBounds = { x: bounds.x, y: bounds.y };
    })
    .catch(() => finishDrag(false));
}

onBeforeUnmount(() => {
  loadToken += 1;
  if (!drag) return;
  drag.finished = true;
  clearListeners();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  releaseCapture();
  drag = null;
  dragging.value = false;
});
</script>

<template>
  <div class="widget-root" :class="{ collapsed }">
    <WidgetResizeHandles :collapsed="collapsed" />
    <header class="widget-titlebar">
      <div class="widget-drag" :class="{ dragging }" @pointerdown="onPointerDown">
        <img class="widget-mark" src="../../orbit.svg" alt="" draggable="false" />
        <span class="widget-heading">
          <strong>{{ title }}</strong>
          <small v-if="subtitle && !collapsed">{{ subtitle }}</small>
        </span>
      </div>
      <div class="widget-actions">
        <div class="widget-font-controls" role="group" aria-label="组件字号">
          <button
            class="widget-icon-btn font"
            type="button"
            title="减小组件字号"
            aria-label="减小组件字号"
            :disabled="!canDecreaseFont"
            @click="emit('font-step', -1)"
          >
            A−
          </button>
          <span class="widget-font-value" :title="`当前组件字号 ${fontPercent}%`">{{ fontPercent }}%</span>
          <button
            class="widget-icon-btn font"
            type="button"
            title="增大组件字号"
            aria-label="增大组件字号"
            :disabled="!canIncreaseFont"
            @click="emit('font-step', 1)"
          >
            A+
          </button>
          <button
            v-if="fontOverride"
            class="widget-icon-btn follow"
            type="button"
            title="跟随软件字号"
            aria-label="跟随软件字号"
            @click="emit('font-follow')"
          >
            跟
          </button>
        </div>
        <button class="widget-icon-btn" type="button" title="打开主应用设置" aria-label="打开主应用设置" @click="emit('settings')">
          ⚙
        </button>
        <button
          class="widget-icon-btn"
          type="button"
          :title="collapsed ? '展开组件' : '折叠组件'"
          :aria-label="collapsed ? '展开组件' : '折叠组件'"
          @click="emit('toggle-collapse')"
        >
          {{ collapsed ? "▢" : "—" }}
        </button>
        <button class="widget-icon-btn close" type="button" title="关闭组件" aria-label="关闭组件" @click="emit('close')">
          ×
        </button>
      </div>
    </header>

    <div v-show="!collapsed" class="widget-content">
      <p v-if="error" class="widget-inline-error">{{ error }}</p>
      <slot />
    </div>
  </div>
</template>
