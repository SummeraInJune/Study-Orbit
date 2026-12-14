<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { api, isElectron } from "./lib/api";
import { applyFontPercent } from "./lib/font-scale";
import GanttView from "./components/GanttView.vue";
import TodosView from "./components/TodosView.vue";
import WorkListView from "./components/WorkListView.vue";
import ManualTasksView from "./components/ManualTasksView.vue";
import SettingsView from "./components/SettingsView.vue";

const view = ref("gantt");
const meta = ref({ platform: "unknown", version: "0.1.0" });
let unsubscribeNavigate = null;
let unsubscribeAppearance = null;

const themeKey = "xxtassistant.ui.theme";
const themes = [
  { id: "dark", label: "深色" },
  { id: "light", label: "浅色" },
  { id: "starry", label: "夏夜星空" },
  { id: "summer", label: "盛夏青绿" },
  { id: "autumn", label: "印象深秋" },
  { id: "spring", label: "春意盎然" },
  { id: "winter", label: "温馨冬夜" },
  { id: "beach", label: "盛夏沙滩" },
];
const theme = ref(themes[0]);
const themeMenu = ref(null);
const themeSaved = ref(true);

function applyTheme(id) {
  theme.value = themes.find((item) => item.id === id) ?? themes[0];
  document.documentElement.dataset.theme = theme.value.id;
}

function readTheme(event) {
  if (event?.key != null && event.key !== themeKey) return;
  try {
    applyTheme(localStorage.getItem(themeKey));
  } catch {
    themeSaved.value = false;
  }
}

function selectTheme(id) {
  applyTheme(id);
  try {
    localStorage.setItem(themeKey, id);
    themeSaved.value = true;
  } catch {
    themeSaved.value = false;
  }
  themeMenu.value.hidePopover();
}

readTheme();

const views = [
  { id: "gantt", label: "主界面", short: "主界面" },
  { id: "works", label: "作业列表", short: "作业" },
  { id: "manual", label: "自添学习任务", short: "自添" },
  { id: "todo", label: "待办", short: "待办" },
  { id: "settings", label: "设置", short: "设置" },
];

const currentComponent = computed(() => {
  if (view.value === "todo") return TodosView;
  if (view.value === "works") return WorkListView;
  if (view.value === "manual") return ManualTasksView;
  if (view.value === "settings") return SettingsView;
  return GanttView;
});

onMounted(async () => {
  window.addEventListener("storage", readTheme);
  if (typeof api.onNavigate === "function") {
    unsubscribeNavigate = api.onNavigate((payload) => {
      if (payload?.view && views.some((item) => item.id === payload.view)) {
        view.value = payload.view;
        if (payload.openHabitManager) nextTick(() => window.dispatchEvent(new Event("habits:open-manager")));
      }
    });
  }
  if (typeof api.onAppearanceChanged === "function") {
    unsubscribeAppearance = api.onAppearanceChanged((payload) => {
      if (payload?.appearance?.fontPercent) applyFontPercent(payload.appearance.fontPercent);
    });
  }
  try {
    const result = await api.getAppearance();
    if (result?.ok && result.appearance?.fontPercent) applyFontPercent(result.appearance.fontPercent);
  } catch {
    // The 100% default is already applied by the stylesheet.
  }
  try {
    meta.value = await api.getMeta();
  } catch {
    // Browser fallback keeps the default meta.
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("storage", readTheme);
  if (unsubscribeNavigate) unsubscribeNavigate();
  unsubscribeNavigate = null;
  if (unsubscribeAppearance) unsubscribeAppearance();
  unsubscribeAppearance = null;
});
</script>

<template>
  <div class="app-shell">
    <aside class="rail">
      <div class="brand">
        <img class="brand-mark" src="./orbit.svg" alt="" />
        <div>
          <strong>学习帮</strong>
          <span>只读 · 本地</span>
        </div>
      </div>

      <nav class="nav" aria-label="主导航">
        <button
          v-for="item in views"
          :key="item.id"
          class="nav-item"
          :class="{ active: view === item.id }"
          :aria-current="view === item.id ? 'page' : undefined"
          :aria-label="item.label"
          @click="view = item.id"
        >
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path v-if="item.id === 'gantt'" d="M3 4v16h18M7 6h6m-3 5h9m-5 5h7" />
            <path v-else-if="item.id === 'works'" d="M6 3h9l4 4v14H5V3zM14 3v5h5M9 12h6m-6 4h4" />
            <path v-else-if="item.id === 'manual'" d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4M13 20h8" />
            <path v-else-if="item.id === 'todo'" d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9M9 11l3 3 9-9" />
            <path v-else d="M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm6 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" />
          </svg>
          <span class="nav-label">
            <span class="nav-label-full">{{ item.label }}</span>
            <span class="nav-label-short">{{ item.short }}</span>
          </span>
        </button>
      </nav>

      <div class="theme-switch">
        <button type="button" class="nav-item" popovertarget="theme-menu" :aria-label="`切换主题，当前为${theme.label}`">
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3a9 9 0 1 0 0 18c2 0 2-1.8 1.2-3a2.1 2.1 0 0 1 1.8-3.3h2.6C20 14.7 21 13 21 11 21 6.6 16.7 3 12 3Z" />
            <path d="M7 13h.3M8.5 8.8h.3M13 7.2h.3M16.8 10h.3" stroke-width="2.6" />
          </svg>
          主题
          <span>{{ theme.label }}</span>
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 7 7-7 7" /></svg>
        </button>
        <span v-if="!themeSaved" class="hint bad" role="status">无法保存主题，仅本窗口生效。</span>
        <div id="theme-menu" ref="themeMenu" popover="auto" role="group" aria-label="选择主题">
          <h2>界面主题</h2>
          <p class="muted">主窗口与日常组件同步切换</p>
          <button
            v-for="item in themes"
            :key="item.id"
            type="button"
            :aria-pressed="theme.id === item.id"
            @click="selectTheme(item.id)"
          >
            <span class="theme-preview" :data-theme="item.id" aria-hidden="true"></span>
            {{ item.label }}
            <svg v-if="theme.id === item.id" class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m4 12 5 5L20 6" />
            </svg>
          </button>
        </div>
      </div>

      <div class="rail-footer" :title="meta.platform">
        <span v-if="!isElectron">浏览器预览</span>
        <span>v{{ meta.version }}</span>
      </div>
    </aside>

    <main class="workspace">
      <component :is="currentComponent" />
    </main>
  </div>
</template>
