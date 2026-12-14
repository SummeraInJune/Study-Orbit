<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../../lib/api";
import { normalizeDailyTask } from "../../lib/daily-suggestions.mjs";
import { defaultProviderRegistry } from "../../lib/suggestion-provider.js";
import DailyTodoPanel from "./DailyTodoPanel.vue";
import DailyTimelinePanel from "./DailyTimelinePanel.vue";
import DailyCheckinsPanel from "./DailyCheckinsPanel.vue";
import DailyHabitsPanel from "./DailyHabitsPanel.vue";
import { localDateKey, habitScheduledOn } from "../../lib/habits.mjs";

const props = defineProps({
  collapsed: { type: Boolean, default: false },
});

// The main window owns the picker. Keep the widget in sync even while collapsed.
const themeKey = "xxtassistant.ui.theme";
function syncTheme(event) {
  if (event?.key != null && event.key !== themeKey) return;
  try {
    const theme = localStorage.getItem(themeKey);
    const supported = ["light", "starry", "summer", "autumn", "spring", "winter", "beach"];
    document.documentElement.dataset.theme = supported.includes(theme) ? theme : "dark";
  } catch {
    // Storage may be unavailable. Keep the default theme.
  }
}
syncTheme();

const DEFAULT_MODULE_IDS = ["weather", "suggestions", "todo", "timeline"];
const MODULE_IDS = [...DEFAULT_MODULE_IDS, "checkins", "habits"];
const MODULE_LABELS = {
  weather: "天气",
  suggestions: "今日提示",
  todo: "待办",
  timeline: "学习任务",
  checkins: "每日打卡",
  habits: "习惯养成器",
};

const assignments = ref([]);
const manualTasks = ref([]);
const todos = ref([]);
const habits = ref([]);
const habitCheckins = ref([]);
const habitBusy = ref(false);
const nowTs = ref(Date.now());
const weatherState = ref({ status: "loading", weather: null, settings: null, error: "" });
const weatherSettings = ref(null);
const dailySettings = ref({ rotationEnabled: true, intervalSeconds: 8 });
const viewSettings = ref({ todoRange: "today", timelineRange: "week" });
const modules = ref([...DEFAULT_MODULE_IDS]);
const cities = ref([]);
const cityId = ref("");
const message = ref("");
const dataError = ref("");
const busy = ref("");
const locationBusy = ref(false);
const currentSuggestionId = ref("");
const editing = ref(false);
const addMenuOpen = ref(false);
const moduleBusy = ref(false);
const dragOrder = ref(null);
const dragState = ref(null);
const dropIndex = ref(-1);
const modulesContainer = ref(null);
const todoPanel = ref(null);
const timelinePanel = ref(null);
let clock = null;
let rotationTimer = null;
let dataRefreshTimer = null;
let dataSequence = 0;
let moveQueue = Promise.resolve();
let unsubscribeData = null;
let unsubscribeWeather = null;
let unsubscribeDaily = null;
let unsubscribeDesktop = null;
let unsubscribeWidgets = null;
let visibilityHandler = null;

const now = computed(() => new Date(nowTs.value));
const habitTodayKey = computed(() => localDateKey(now.value));
const weather = computed(() => weatherState.value.weather || null);
const suggestionTasks = computed(() => {
  const map = new Map();
  for (const item of assignments.value) {
    const task = normalizeDailyTask(item, "work");
    if (task) map.set(task.id, task);
  }
  for (const item of manualTasks.value) {
    const task = normalizeDailyTask(item, "manual");
    if (task) map.set(task.id, task);
  }
  return [...map.values()];
});
const suggestions = computed(() =>
  defaultProviderRegistry.generate("local-rule", {
    now: now.value,
    tasks: suggestionTasks.value,
    todos: todos.value,
    weather: weather.value,
  }),
);
const todayHabits = computed(() => habits.value.filter((habit) => !habit.archivedFromDate || habit.archivedFromDate > habitTodayKey.value)
  .filter((habit) => habitScheduledOn(habit, habitTodayKey.value)));
const completedHabitIds = computed(() => new Set(habitCheckins.value.filter((item) => item.date === habitTodayKey.value).map((item) => item.habitId)));
const currentSuggestion = computed(() => {
  const list = suggestions.value;
  if (!list.length) return null;
  return list.find((item) => item.id === currentSuggestionId.value) || list[0];
});
const weatherFreshText = computed(() => {
  const value = weather.value?.fetchedAt || weatherState.value.settings?.fetchedAt;
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleDateString("zh-CN")} ${date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
});
const showWeather = computed(() => weather.value && (weatherState.value.status === "ok" || weatherState.value.status === "stale"));
const displayModules = computed(() => dragOrder.value || modules.value);
const hasModules = computed(() => displayModules.value.length > 0);
const addableModules = computed(() => MODULE_IDS.filter((id) => !modules.value.includes(id)));
const allModulesAdded = computed(() => addableModules.value.length === 0);
const dropMarkerBeforeId = computed(() => {
  if (!dragState.value) return null;
  const ids = modules.value.filter((id) => id !== dragState.value.id);
  return ids[dropIndex.value] ?? null;
});
const dropAtEnd = computed(() =>
  Boolean(dragState.value) && dropIndex.value >= modules.value.length - 1,
);

function moduleLabel(id) {
  return MODULE_LABELS[id] || id;
}

function hasModule(id) {
  return modules.value.includes(id);
}

function applyViewSettings(view) {
  if (!view || typeof view !== "object") return;
  if (Array.isArray(view.modules) && !dragState.value) modules.value = [...view.modules];
  if (view.todoRange === "today" || view.todoRange === "recent") {
    viewSettings.value = { ...viewSettings.value, todoRange: view.todoRange };
  }
  if (view.timelineRange === "week" || view.timelineRange === "range30") {
    viewSettings.value = { ...viewSettings.value, timelineRange: view.timelineRange };
  }
}

async function loadData() {
  const sequence = ++dataSequence;
  try {
    const [assignmentItems, manualItems, todoItems] = await Promise.all([
      api.listVisibleAssignments(),
      api.listManualTasks(),
      api.listTodos(),
    ]);
    if (sequence !== dataSequence) return;
    assignments.value = assignmentItems;
    manualTasks.value = manualItems;
    todos.value = todoItems;
    if (modules.value.includes("checkins") || modules.value.includes("habits")) {
      habits.value = await api.listHabits();
      const since = new Date();
      since.setDate(since.getDate() - 365);
      const histories = await Promise.all(habits.value.map((habit) => api.listHabitHistory(habit.id, localDateKey(since), habitTodayKey.value)));
      if (sequence !== dataSequence) return;
      habitCheckins.value = histories.flat();
    } else {
      habits.value = [];
      habitCheckins.value = [];
    }
    dataError.value = "";
  } catch (error) {
    if (sequence !== dataSequence) return;
    dataError.value = error?.message || "读取日常数据失败。";
  }
}

async function toggleHabit(habit) {
  if (habitBusy.value) return;
  habitBusy.value = true;
  try {
    const result = await api.setHabitCheckin(habit.id, habitTodayKey.value, !completedHabitIds.value.has(habit.id));
    if (!result?.ok) message.value = result?.error || "打卡失败";
    else await loadData();
  } finally { habitBusy.value = false; }
}

async function openHabitManager() {
  const result = await api.openHabitManager();
  if (!result?.ok) message.value = result?.error || "无法打开习惯管理";
}

function scheduleDataRefresh() {
  if (dataRefreshTimer) clearTimeout(dataRefreshTimer);
  dataRefreshTimer = setTimeout(() => {
    dataRefreshTimer = null;
    loadData();
  }, 80);
}

async function saveView(patch) {
  if (!patch || typeof patch !== "object") return;
  viewSettings.value = { ...viewSettings.value, ...patch };
  try {
    await api.updateWidgetView(patch);
  } catch (error) {
    message.value = error?.message || "视图设置保存失败。";
  }
}

async function loadWeather(force = false) {
  if (!hasModule("weather")) return;
  try {
    const result = await api.getWeatherCurrent({ force });
    if (!result?.ok) {
      weatherState.value = { status: "error", weather: null, settings: weatherSettings.value, error: result?.error || "天气不可用。" };
      return;
    }
    weatherSettings.value = result.settings || weatherSettings.value;
    if (result.settings?.manualCity?.id) cityId.value = result.settings.manualCity.id;
    weatherState.value = {
      status: result.status || "error",
      weather: result.weather || null,
      settings: result.settings || null,
      error: result.error || "",
    };
  } catch (error) {
    weatherState.value = {
      status: "error",
      weather: null,
      settings: weatherSettings.value,
      error: error?.message || "天气不可用。",
    };
  }
}

async function loadWeatherSettings() {
  const [weekWeather, cityResult] = await Promise.all([
    api.getWeatherSettings(),
    api.getWeatherCities(),
  ]);
  if (weekWeather?.ok) {
    weatherSettings.value = weekWeather.settings;
    if (weekWeather.settings?.manualCity?.id) cityId.value = weekWeather.settings.manualCity.id;
  }
  if (cityResult?.ok) cities.value = cityResult.cities || [];
}

async function loadDailySettings() {
  const daily = await api.getDailySettings();
  if (daily?.ok) dailySettings.value = daily.settings;
}

async function loadSettings() {
  const widgetState = await api.getWidgetState();
  if (widgetState?.ok) applyViewSettings(widgetState.view);
  const tasks = [];
  if (hasModule("weather")) tasks.push(loadWeatherSettings());
  if (hasModule("suggestions")) tasks.push(loadDailySettings());
  await Promise.all(tasks);
}

function scheduleRotation() {
  if (rotationTimer) clearInterval(rotationTimer);
  rotationTimer = null;
  if (!dailySettings.value.rotationEnabled) return;
  if (!hasModule("suggestions")) return;
  if (props.collapsed || document.visibilityState === "hidden") return;
  if (suggestions.value.length <= 1) return;
  const seconds = Math.max(4, Math.min(60, Number(dailySettings.value.intervalSeconds) || 8));
  rotationTimer = setInterval(() => {
    const list = suggestions.value;
    if (list.length <= 1) return;
    const index = list.findIndex((item) => item.id === currentSuggestionId.value);
    currentSuggestionId.value = list[(index + 1) % list.length].id;
  }, seconds * 1000);
}

async function requestLocation() {
  if (locationBusy.value || !hasModule("weather")) return;
  locationBusy.value = true;
  message.value = "";
  try {
    const mode = await api.setWeatherLocationMode(true, true);
    if (!mode?.ok) throw new Error(mode?.error || "无法开启定位。");
    weatherSettings.value = mode.settings || weatherSettings.value;
    if (!navigator.geolocation) throw new Error("当前环境不提供定位能力，请选择城市。");
    await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 12000,
        maximumAge: 10 * 60 * 1000,
      });
    }).then(async (position) => {
      const result = await api.setWeatherLocation(position.coords.latitude, position.coords.longitude);
      if (!result?.ok) throw new Error(result?.error || "定位天气获取失败。");
      weatherSettings.value = result.settings || weatherSettings.value;
      weatherState.value = {
        status: result.status || "error",
        weather: result.weather || null,
        settings: result.settings || null,
        error: result.error || "",
      };
      if (result.status === "error") message.value = result.error || "定位天气获取失败，可选择城市。";
    }, (error) => {
      const reason = error?.code === 1 ? "定位权限被拒绝" : error?.code === 3 ? "定位超时" : "定位不可用";
      throw new Error(`${reason}，请选择城市。`);
    });
  } catch (error) {
    message.value = error?.message || "定位失败，请选择城市。";
  } finally {
    locationBusy.value = false;
  }
}

async function chooseCity() {
  if (!cityId.value || busy.value || !hasModule("weather")) return;
  busy.value = "city";
  message.value = "";
  try {
    const result = await api.setWeatherCity(cityId.value);
    if (!result?.ok) throw new Error(result?.error || "城市天气获取失败。");
    weatherSettings.value = result.settings || weatherSettings.value;
    weatherState.value = {
      status: result.status || "error",
      weather: result.weather || null,
      settings: result.settings || null,
      error: result.error || "",
    };
    if (result.status === "error") message.value = result.error || "城市天气获取失败。";
  } catch (error) {
    message.value = error?.message || String(error);
  } finally {
    busy.value = "";
  }
}

function openSettings() {
  api.openWidgetSettings();
}

function handleVisibilityChange() {
  scheduleRotation();
}

// Module layout -------------------------------------------------------------
function toggleEditing() {
  if (dragState.value) cancelModuleDrag();
  editing.value = !editing.value;
  if (!editing.value) addMenuOpen.value = false;
}

function toggleAddMenu() {
  if (allModulesAdded.value) return;
  addMenuOpen.value = !addMenuOpen.value;
}

function moduleHasUnsaved(id) {
  if (id === "todo") return Boolean(todoPanel.value?.hasUnsaved);
  if (id === "timeline") return Boolean(timelinePanel.value?.hasUnsaved);
  return false;
}

async function persistModuleChange(payload, optimisticOrder) {
  const previous = [...modules.value];
  if (optimisticOrder) modules.value = [...optimisticOrder];
  moduleBusy.value = true;
  message.value = "";
  try {
    const result = await api.changeWidgetModule(payload);
    if (!result?.ok) throw new Error(result?.error || "布局保存失败。");
    if (result.state?.view) applyViewSettings(result.state.view);
    return true;
  } catch (error) {
    modules.value = previous;
    message.value = error?.message || "布局保存失败。";
    return false;
  } finally {
    moduleBusy.value = false;
  }
}

async function addModule(id) {
  addMenuOpen.value = false;
  if (modules.value.includes(id) || !MODULE_IDS.includes(id)) return;
  await persistModuleChange({ op: "add", id }, [...modules.value, id]);
}

async function removeModule(id) {
  if (!modules.value.includes(id)) return;
  if (moduleHasUnsaved(id)
    && !window.confirm("该模块有未保存内容，移除后将放弃这些输入。继续移除？")) {
    return;
  }
  await persistModuleChange({ op: "remove", id }, modules.value.filter((entry) => entry !== id));
}

function moveModuleTo(id, beforeId, optimisticOrder) {
  const payload = { op: "move", id, beforeId: beforeId ?? null };
  // Serialize commits so fast keyboard presses are applied to the latest list.
  moveQueue = moveQueue.then(() => persistModuleChange(payload, optimisticOrder));
  return moveQueue;
}

function moveModuleKeyboard(id, delta) {
  const current = [...modules.value];
  const index = current.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= current.length) return;
  const without = current.filter((entry) => entry !== id);
  const beforeId = delta > 0 ? current[target + 1] ?? null : current[target];
  const order = delta > 0
    ? [...without.slice(0, target), id, ...without.slice(target)]
    : [...without.slice(0, target), id, ...without.slice(target)];
  moveModuleTo(id, beforeId, order);
}

// Pointer drag: only the temporary order changes until release. Escape,
// pointercancel, blur or unmount restore the confirmed layout.
function onModuleDragMove(event) {
  const drag = dragState.value;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const container = modulesContainer.value;
  if (!container) return;
  const cards = [...container.querySelectorAll(".daily-module[data-module]")]
    .filter((card) => card.dataset.module !== drag.id);
  let insert = cards.length;
  for (let index = 0; index < cards.length; index += 1) {
    const rect = cards[index].getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) {
      insert = index;
      break;
    }
  }
  dropIndex.value = insert;
  const ids = modules.value.filter((entry) => entry !== drag.id);
  dragOrder.value = [...ids.slice(0, insert), drag.id, ...ids.slice(insert)];
  drag.moved = true;
}

function clearModuleDragListeners() {
  window.removeEventListener("pointermove", onModuleDragMove);
  window.removeEventListener("pointerup", onModuleDragEnd);
  window.removeEventListener("pointercancel", onModuleDragCancel);
  window.removeEventListener("blur", onModuleDragCancel);
  window.removeEventListener("keydown", onModuleDragKeydown);
}

function cancelModuleDrag() {
  clearModuleDragListeners();
  dragOrder.value = null;
  dragState.value = null;
  dropIndex.value = -1;
}

function onModuleDragEnd(event) {
  const drag = dragState.value;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const order = dragOrder.value ? [...dragOrder.value] : null;
  const id = drag.id;
  const original = [...modules.value];
  clearModuleDragListeners();
  dragState.value = null;
  dragOrder.value = null;
  dropIndex.value = -1;
  if (!order || order.every((entry, index) => entry === original[index])) return;
  const index = order.indexOf(id);
  const beforeId = order[index + 1] ?? null;
  moveModuleTo(id, beforeId, order);
}

function onModuleDragCancel() {
  cancelModuleDrag();
}

function onModuleDragKeydown(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    cancelModuleDrag();
  }
}

function startModuleDrag(event, id) {
  if (!editing.value || event.button !== 0 || dragState.value) return;
  const index = modules.value.indexOf(id);
  if (index < 0) return;
  event.preventDefault();
  dragState.value = { id, pointerId: event.pointerId, moved: false };
  // Start from the confirmed order; pointer moves only change dragOrder.
  dragOrder.value = [...modules.value];
  dropIndex.value = index;
  window.addEventListener("pointermove", onModuleDragMove);
  window.addEventListener("pointerup", onModuleDragEnd);
  window.addEventListener("pointercancel", onModuleDragCancel);
  window.addEventListener("blur", onModuleDragCancel);
  window.addEventListener("keydown", onModuleDragKeydown);
}

onMounted(async () => {
  window.addEventListener("storage", syncTheme);
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged(() => scheduleDataRefresh());
  }
  if (typeof api.onWeatherChanged === "function") {
    unsubscribeWeather = api.onWeatherChanged(() => loadWeather(false));
  }
  if (typeof api.onDailyChanged === "function") {
    unsubscribeDaily = api.onDailyChanged((payload) => {
      if (payload?.settings) dailySettings.value = payload.settings;
    });
  }
  if (typeof api.onDesktopChanged === "function") {
    unsubscribeDesktop = api.onDesktopChanged((payload) => {
      if (payload?.weather) weatherSettings.value = payload.weather;
    });
  }
  if (typeof api.onWidgetsChanged === "function") {
    unsubscribeWidgets = api.onWidgetsChanged((snapshot) => {
      if (snapshot?.view) applyViewSettings(snapshot.view);
    });
  }
  visibilityHandler = handleVisibilityChange;
  document.addEventListener("visibilitychange", visibilityHandler);

  await loadSettings();
  await Promise.all([loadData(), hasModule("weather") ? loadWeather() : Promise.resolve()]);
  currentSuggestionId.value = suggestions.value[0]?.id || "";
  clock = setInterval(() => {
    nowTs.value = Date.now();
  }, 60_000);
  scheduleRotation();
});

watch(
  () => suggestions.value.map((item) => item.id).join("|"),
  () => {
    if (!suggestions.value.some((item) => item.id === currentSuggestionId.value)) {
      currentSuggestionId.value = suggestions.value[0]?.id || "";
    }
    scheduleRotation();
  },
);
watch(
  [() => props.collapsed, () => dailySettings.value.rotationEnabled, () => dailySettings.value.intervalSeconds],
  scheduleRotation,
);
watch(
  modules,
  (next, previous) => {
    if (!editing.value) addMenuOpen.value = false;
    if (next.includes("weather") && !previous.includes("weather")) {
      loadWeatherSettings().then(() => loadWeather(false));
    }
    if (next.includes("suggestions") && !previous.includes("suggestions")) {
      loadDailySettings().then(() => scheduleRotation());
    }
    if (!next.includes("suggestions")) {
      currentSuggestionId.value = "";
      scheduleRotation();
    } else {
      scheduleRotation();
    }
    const hadHabits = previous.some((id) => id === "checkins" || id === "habits");
    const hasHabits = next.some((id) => id === "checkins" || id === "habits");
    if (hadHabits !== hasHabits) scheduleDataRefresh();
  },
);

onBeforeUnmount(() => {
  window.removeEventListener("storage", syncTheme);
  if (unsubscribeData) unsubscribeData();
  if (unsubscribeWeather) unsubscribeWeather();
  if (unsubscribeDaily) unsubscribeDaily();
  if (unsubscribeDesktop) unsubscribeDesktop();
  if (unsubscribeWidgets) unsubscribeWidgets();
  unsubscribeData = null;
  unsubscribeWeather = null;
  unsubscribeDaily = null;
  unsubscribeDesktop = null;
  unsubscribeWidgets = null;
  if (visibilityHandler) document.removeEventListener("visibilitychange", visibilityHandler);
  visibilityHandler = null;
  if (dragState.value) cancelModuleDrag();
  if (clock) clearInterval(clock);
  clock = null;
  if (rotationTimer) clearInterval(rotationTimer);
  rotationTimer = null;
  if (dataRefreshTimer) clearTimeout(dataRefreshTimer);
  dataRefreshTimer = null;
});
</script>

<template>
  <div class="widget-panel daily-panel">
    <p v-if="dataError" class="widget-message bad">{{ dataError }}</p>
    <p v-if="message" class="widget-message">{{ message }}</p>

    <div v-if="!collapsed" class="daily-module-toolbar">
      <div class="daily-toolbar-actions">
        <button
          class="widget-small-btn"
          type="button"
          :disabled="allModulesAdded || moduleBusy"
          :title="allModulesAdded ? '已添加全部模块' : '添加模块'"
          @click="toggleAddMenu"
        >
          ＋ 添加模块
        </button>
        <button class="widget-small-btn" type="button" :aria-pressed="editing" :disabled="moduleBusy" @click="toggleEditing">
          {{ editing ? "完成编辑" : "编辑布局" }}
        </button>
      </div>
      <span v-if="allModulesAdded" class="widget-note">已添加全部模块</span>
    </div>

    <div v-if="addMenuOpen && !allModulesAdded" class="daily-add-menu">
      <button
        v-for="id in addableModules"
        :key="id"
        class="widget-small-btn"
        type="button"
        :disabled="moduleBusy"
        @click="addModule(id)"
      >
        {{ moduleLabel(id) }}
      </button>
    </div>

    <div ref="modulesContainer" class="daily-modules" :class="{ editing }">
      <div
        v-for="moduleId in displayModules"
        :key="moduleId"
        class="daily-module"
        :class="[
          `daily-module-${moduleId}`,
          { 'module-grow': moduleId === 'todo' || moduleId === 'timeline', 'module-dragging': dragState && dragState.id === moduleId },
        ]"
        :data-module="moduleId"
      >
        <div v-if="dropMarkerBeforeId === moduleId" class="module-drop-line"></div>

        <header v-if="editing" class="module-edit-bar">
          <span
            class="module-drag-handle"
            role="button"
            tabindex="0"
            title="拖动排序"
            aria-label="拖动排序"
            @pointerdown="startModuleDrag($event, moduleId)"
          >
            ⠿ {{ moduleLabel(moduleId) }}
          </span>
          <div class="module-edit-actions">
            <button
              class="widget-small-btn"
              type="button"
              title="上移模块"
              aria-label="上移模块"
              :disabled="moduleBusy || displayModules.indexOf(moduleId) === 0"
              @click="moveModuleKeyboard(moduleId, -1)"
            >
              ↑
            </button>
            <button
              class="widget-small-btn"
              type="button"
              title="下移模块"
              aria-label="下移模块"
              :disabled="moduleBusy || displayModules.indexOf(moduleId) === displayModules.length - 1"
              @click="moveModuleKeyboard(moduleId, 1)"
            >
              ↓
            </button>
            <button
              class="widget-small-btn danger"
              type="button"
              title="移除模块"
              :disabled="moduleBusy"
              @click="removeModule(moduleId)"
            >
              移除
            </button>
          </div>
        </header>

        <section v-if="moduleId === 'weather'" class="weather-card">
          <div class="weather-head">
            <div>
              <h2 v-if="showWeather" class="weather-temperature">
                {{ weather.temperature === null ? "天气" : `${Math.round(weather.temperature)}°` }}
                <small>{{ weather.condition }}</small>
              </h2>
              <h2 v-else>天气</h2>
            </div>
            <button class="widget-icon-btn" type="button" title="刷新天气" aria-label="刷新天气" @click="loadWeather(true)">↻</button>
          </div>

          <div v-if="weatherState.status === 'loading'" class="widget-note">正在加载天气…</div>
          <div v-else-if="weatherState.status === 'disabled'" class="widget-note">
            天气已关闭。
            <button class="widget-link-btn" type="button" @click="openSettings">去设置</button>
          </div>
          <div v-else-if="showWeather" class="weather-detail">
            <span v-if="weatherSettings?.useLocation && weatherSettings?.hasLocation">定位</span>
            <span v-else-if="weatherSettings?.manualCity">城市 {{ weather.manualCity.name }}</span>
            <span v-if="weather.apparentTemperature !== null">体感 {{ Math.round(weather.apparentTemperature) }}°</span>
            <span v-if="weather.precipitationProbability !== null">降雨概率 {{ Math.round(weather.precipitationProbability) }}%</span>
            <span v-if="weather.isDay === false">夜间</span>
            <span v-if="weather.stale" class="weather-stale">缓存的天气可能已过期</span>
            <span v-if="weatherFreshText" class="weather-updated">更新于 {{ weatherFreshText }}</span>
          </div>
          <div v-else-if="weatherState.status === 'needs-location'" class="widget-note">
            允许定位后获取本地天气；坐标会发送给 Open-Meteo，仅用于天气。
            <div class="weather-actions">
              <button class="widget-small-btn primary" type="button" :disabled="locationBusy" @click="requestLocation">
                {{ locationBusy ? "定位中…" : "允许定位" }}
              </button>
              <select v-model="cityId" :disabled="busy || !cities.length" aria-label="选择城市" @change="chooseCity">
                <option value="">选择城市</option>
                <option v-for="city in cities" :key="city.id" :value="city.id">{{ city.name }}</option>
              </select>
            </div>
          </div>
          <div v-else class="widget-note">
            <span v-if="weatherState.error">{{ weatherState.error }}</span>
            <span v-else-if="weatherState.status === 'needs-city'">请选择城市以获取天气。</span>
            <span v-if="weatherState.status === 'stale'">天气暂时不可用。</span>
            <div class="weather-actions">
              <select v-model="cityId" :disabled="busy || !cities.length" aria-label="选择城市" @change="chooseCity">
                <option value="">选择城市</option>
                <option v-for="city in cities" :key="city.id" :value="city.id">{{ city.name }}</option>
              </select>
              <button class="widget-small-btn" type="button" :disabled="!cityId || Boolean(busy)" @click="chooseCity">使用城市</button>
            </div>
          </div>
        </section>

        <section v-else-if="moduleId === 'suggestions'" class="daily-suggestions">
          <div class="daily-section-head">
            <h3>今日提示 <small>本地生成，不发送给模型</small></h3>
            <span class="widget-count">{{ suggestions.length }}</span>
          </div>
          <p v-if="currentSuggestion" class="suggestion-text">{{ currentSuggestion.text }}</p>
          <p v-else class="widget-note">暂无提示</p>
          <div v-if="suggestions.length > 1" class="suggestion-dots" aria-hidden="true">
            <span
              v-for="item in suggestions"
              :key="item.id"
              :class="{ active: item.id === currentSuggestionId }"
            ></span>
          </div>
        </section>

        <DailyTodoPanel
          v-else-if="moduleId === 'todo'"
          ref="todoPanel"
          :todos="todos"
          :initial-range="viewSettings.todoRange"
          @changed="loadData"
          @view-change="saveView"
        />

        <DailyTimelinePanel
          v-else-if="moduleId === 'timeline'"
          ref="timelinePanel"
          :assignments="assignments"
          :manual-tasks="manualTasks"
          :initial-range="viewSettings.timelineRange"
          @changed="loadData"
          @view-change="saveView"
        />

        <DailyCheckinsPanel
          v-else-if="moduleId === 'checkins'"
          :habits="todayHabits"
          :completed-ids="completedHabitIds"
          :busy="habitBusy"
          @toggle="toggleHabit"
        />

        <DailyHabitsPanel
          v-else-if="moduleId === 'habits'"
          :habits="todayHabits"
          :completed-ids="completedHabitIds"
          :checkins="habitCheckins"
          @manage="openHabitManager"
        />
      </div>

      <div v-if="dropAtEnd" class="module-drop-line"></div>

      <div v-if="!hasModules" class="daily-module-empty">
        <strong>暂无模块</strong>
        <span>添加天气、提示、待办或学习任务。</span>
        <button class="widget-small-btn primary" type="button" :disabled="moduleBusy" @click="toggleAddMenu">
          ＋ 添加模块
        </button>
      </div>
    </div>
  </div>
</template>
