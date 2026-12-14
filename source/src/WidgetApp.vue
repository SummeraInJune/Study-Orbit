<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "./lib/api";
import { applyFontPercent } from "./lib/font-scale";
import WidgetDaily from "./components/widgets/WidgetDaily.vue";
import WidgetShell from "./components/widgets/WidgetShell.vue";

const params = new URLSearchParams(window.location.search);
const type = params.get("type") || "daily";
const valid = type === "daily";
const collapsed = ref(false);
const error = ref(valid ? "" : "桌面组件已合并为单一日常组件；旧组件入口不可用。");
const ready = ref(!valid);
const widgetView = ref({
  todoRange: "today",
  timelineRange: "week",
  fontPercentOverride: null,
  modules: ["weather", "suggestions", "todo", "timeline"],
});
const appearance = ref({ fontPercent: 100 });
let unsubscribeWidgets = null;
let unsubscribeAppearance = null;
let fontRequestId = 0;
// undefined: no request in flight; null: following the software font.
let pendingFontTarget;

const effectiveFontPercent = computed(() => {
  const override = widgetView.value.fontPercentOverride;
  return Number.isFinite(override) ? override : appearance.value.fontPercent;
});

watch(
  effectiveFontPercent,
  (value) => applyFontPercent(value),
  { immediate: true },
);

function applyCollapsed(stateValue) {
  if (typeof stateValue?.collapsed === "boolean") collapsed.value = stateValue.collapsed;
}

// The first widgets:get-state reply exposes the daily bounds directly as
// `state`; widgets:changed broadcasts the full snapshot as `state.daily`.
// Both paths converge on the same view state here.
function applyView(nextView) {
  if (!nextView || typeof nextView !== "object") return;
  const merged = { ...widgetView.value, ...nextView };
  if (pendingFontTarget !== undefined) merged.fontPercentOverride = pendingFontTarget;
  widgetView.value = merged;
}

async function refreshState() {
  const result = await api.getWidgetState();
  if (!result?.ok) return;
  applyCollapsed(result.state);
  pendingFontTarget = undefined;
  if (result.view) widgetView.value = result.view;
  if (result.appearance?.fontPercent) appearance.value = result.appearance;
  if (result.error) error.value = result.error;
}

async function loadState() {
  if (!valid) return;
  const result = await api.getWidgetState();
  if (!result?.ok) {
    error.value = result?.error || "无法读取组件状态。";
    ready.value = true;
    return;
  }
  applyCollapsed(result.state);
  applyView(result.view);
  if (result.appearance?.fontPercent) appearance.value = result.appearance;
  if (result.error) error.value = result.error;
}

async function persistFontOverride(target) {
  pendingFontTarget = target;
  const requestId = ++fontRequestId;
  try {
    const result = await api.updateWidgetView({ fontPercentOverride: target });
    // A newer click already owns the UI; never let an older reply win.
    if (requestId !== fontRequestId) return;
    if (!result?.ok) {
      error.value = result?.error || "组件字号保存失败。";
      await refreshState();
      return;
    }
    pendingFontTarget = undefined;
    if (result.state?.view) widgetView.value = result.state.view;
  } catch (err) {
    if (requestId !== fontRequestId) return;
    error.value = err?.message || "组件字号保存失败。";
    await refreshState();
  }
}

function changeFont(step) {
  const delta = step > 0 ? 10 : -10;
  const next = effectiveFontPercent.value + delta;
  if (next < 80 || next > 150) return;
  error.value = "";
  // Update locally first so rapid clicks accumulate; each request still sends
  // the absolute percentage and only the latest reply is applied.
  widgetView.value = { ...widgetView.value, fontPercentOverride: next };
  persistFontOverride(next);
}

function followSoftwareFont() {
  error.value = "";
  widgetView.value = { ...widgetView.value, fontPercentOverride: null };
  persistFontOverride(null);
}

async function toggleCollapse() {
  const next = !collapsed.value;
  collapsed.value = next;
  error.value = "";
  const result = await api.setWidgetCollapsed(type, next);
  if (!result?.ok) {
    collapsed.value = !next;
    error.value = result?.error || "折叠状态保存失败。";
  }
}

async function hide() {
  await api.hideWidget(type);
}

async function openSettings() {
  const result = await api.openWidgetSettings();
  if (!result?.ok) error.value = result?.error || "打开设置失败。";
}

onMounted(async () => {
  // Subscribe before the first read so an update that lands between the two
  // cannot be lost.
  if (typeof api.onWidgetsChanged === "function") {
    unsubscribeWidgets = api.onWidgetsChanged((snapshot) => {
      if (snapshot?.state?.daily) applyCollapsed(snapshot.state.daily);
      applyView(snapshot?.view);
      if (snapshot?.errors?.daily) error.value = snapshot.errors.daily;
    });
  }
  if (typeof api.onAppearanceChanged === "function") {
    unsubscribeAppearance = api.onAppearanceChanged((payload) => {
      if (payload?.appearance?.fontPercent) appearance.value = payload.appearance;
    });
  }
  await loadState();
  ready.value = true;
});

onBeforeUnmount(() => {
  if (unsubscribeWidgets) unsubscribeWidgets();
  unsubscribeWidgets = null;
  if (unsubscribeAppearance) unsubscribeAppearance();
  unsubscribeAppearance = null;
});
</script>

<template>
  <WidgetShell
    v-if="valid"
    title="日常组件"
    subtitle="天气、待办与学习任务"
    :collapsed="collapsed"
    :error="error"
    :font-percent="effectiveFontPercent"
    :font-override="widgetView.fontPercentOverride !== null"
    :can-decrease-font="effectiveFontPercent > 80"
    :can-increase-font="effectiveFontPercent < 150"
    @toggle-collapse="toggleCollapse"
    @close="hide"
    @settings="openSettings"
    @font-step="changeFont"
    @font-follow="followSoftwareFont"
  >
    <WidgetDaily v-if="ready" :collapsed="collapsed" />
  </WidgetShell>
  <div v-else class="widget-root">
    <div class="widget-content">
      <p class="widget-inline-error">{{ error }}</p>
    </div>
  </div>
</template>
