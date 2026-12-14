<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";

const widgets = ref({
  settingsVersion: 5,
  enabled: { daily: true },
  state: { daily: { x: null, y: null, width: 460, height: 720, collapsed: false } },
  view: {
    todoRange: "today",
    timelineRange: "week",
    fontPercentOverride: null,
    modules: ["weather", "suggestions", "todo", "timeline"],
  },
  desktopIntegration: { enabled: true },
  integration: { mode: "unsupported", code: "unsupported", detail: "", retryable: false },
  migrationNoticePending: false,
  errors: {},
  visible: { daily: false },
});
const startup = ref({ settings: null, loginItem: null, platform: "", autostartLaunch: false });
const weather = ref(null);
const daily = ref({ rotationEnabled: true, intervalSeconds: 8, approvedExtensions: [] });
const cities = ref([]);
const courses = ref([]);
const syncCourseIds = ref([]);
const launchSync = ref(null);
const migration = ref(null);
const busy = ref("");
const message = ref("");
const error = ref("");
let unsubscribeWidgets = null;
let unsubscribeDesktop = null;
let unsubscribeSyncState = null;

const loginSupported = computed(() => Boolean(startup.value.loginItem?.supported));
const loginOpenAtLogin = computed(() => Boolean(startup.value.loginItem?.openAtLogin));
const widgetErrors = computed(() => widgets.value.errors || {});
const syncSelectionInitialized = computed(() => startup.value.settings?.syncCourseIdsInitialized === true);
const integration = computed(() => widgets.value.integration || { mode: "unsupported", code: "unsupported", detail: "", retryable: false });
const integrationSupported = computed(() => startup.value.platform === "win32");
const integrationLabel = computed(() => {
  if (integration.value.mode === "attached") return "已挂载到桌面层";
  if (!integrationSupported.value) return "当前平台不支持桌面层适配";
  if (integration.value.code === "integration-disabled") return "桌面层适配已关闭";
  if (integration.value.code === "unsupported") return "桌面层适配不可用";
  if (integration.value.mode === "fallback") return "普通窗口回退";
  return "未挂载";
});

function setMessage(text) {
  message.value = text;
  error.value = "";
}

function fail(text) {
  error.value = text;
  message.value = "";
}

async function run(label, action) {
  if (busy.value) return null;
  busy.value = label;
  try {
    return await action();
  } catch (err) {
    fail(err?.message || String(err));
    return null;
  } finally {
    busy.value = "";
  }
}

function applyDesktop(desktop) {
  if (!desktop?.ok) {
    fail(desktop?.error || "读取桌面组件设置失败。");
    return;
  }
  widgets.value = desktop.widgets || widgets.value;
  startup.value = desktop.startup || startup.value;
  weather.value = desktop.weather;
  daily.value = desktop.dailySuggestions || daily.value;
  launchSync.value = desktop.launchSync || launchSync.value;
  migration.value = desktop.migration || null;
}

async function loadAll() {
  const desktop = await api.getDesktopSettings();
  applyDesktop(desktop);
  if (!desktop?.ok) return;
  courses.value = await api.listCourses();
  const allIds = courses.value.map((course) => course.id);
  const configured = startup.value.settings?.syncCourseIds || [];
  syncCourseIds.value = startup.value.settings?.syncCourseIdsInitialized
    ? configured.filter((id) => allIds.includes(id))
    : allIds;
  const cityResult = await api.getWeatherCities();
  if (cityResult?.ok) cities.value = cityResult.cities || [];
}

async function toggleDailyWidget(event) {
  if (busy.value) return;
  const desired = !widgets.value.enabled?.daily;
  const result = await run("切换日常组件", () => api.setWidgetEnabled("daily", desired));
  if (!result?.ok) {
    if (event?.target) event.target.checked = !desired;
    fail(result?.error || "组件开关保存失败。");
    return;
  }
  widgets.value = result.state || widgets.value;
  setMessage(desired ? "日常组件已启用。" : "日常组件已关闭；主界面功能不受影响。");
}

async function toggleIntegration(event) {
  const desired = Boolean(event?.target?.checked);
  const result = await run("切换桌面适配", () => api.setDesktopIntegration(desired));
  if (!result?.ok) {
    if (event?.target) event.target.checked = !desired;
    fail(result?.error || "桌面适配设置保存失败。");
    return;
  }
  widgets.value = result.state || widgets.value;
  setMessage(desired ? "已请求桌面层适配。" : "已关闭桌面层适配，日常组件回到普通窗口。");
}

async function retryAttach() {
  const result = await run("重新挂载桌面", () => api.retryDesktopAttach());
  if (!result?.ok) {
    fail(result?.error || "重新挂载失败。");
    return;
  }
  await loadAll();
  setMessage(result.integration?.mode === "attached" ? "日常组件已重新挂载到桌面层。" : "桌面挂载未成功，当前为普通窗口回退。");
}

async function restoreVisible() {
  const result = await run("恢复窗口位置", () => api.restoreWidgetVisible());
  if (!result?.ok) {
    fail(result?.error || "恢复窗口位置失败。");
    return;
  }
  await loadAll();
  setMessage("日常组件已恢复到可见区域。");
}

async function dismissMigration() {
  const result = await run("关闭迁移提示", () => api.dismissWidgetMigration());
  if (!result?.ok) {
    fail(result?.error || "关闭迁移提示失败。");
    return;
  }
  widgets.value = result.state || widgets.value;
}

async function updateStartup(patch, successText) {
  const result = await run("保存启动设置", () => api.updateStartupSettings(patch));
  if (!result?.ok) {
    fail(result?.error || "启动设置保存失败。");
    await loadAll();
    return;
  }
  startup.value = result.startup || startup.value;
  setMessage(successText);
}

async function toggleLaunchAtLogin(event) {
  if (!loginSupported.value) {
    if (event?.target) event.target.checked = loginOpenAtLogin.value;
    fail(startup.value.loginItem?.reason || "当前环境不支持开机自启动。");
    return;
  }
  const desired = Boolean(event?.target?.checked);
  await updateStartup({ launchAtLogin: desired }, desired ? "已启用开机自启动。" : "已关闭开机自启动。");
}

async function toggleShowMain(event) {
  await updateStartup({ showMainWindowOnLaunch: Boolean(event.target.checked) }, "启动窗口设置已保存。");
}

async function toggleSyncOnLaunch(event) {
  await updateStartup({ syncOnLaunch: Boolean(event.target.checked) }, "启动自动同步设置已保存。");
}

async function saveSyncCourses() {
  const ids = [...syncCourseIds.value];
  await updateStartup(
    { syncCourseIds: ids },
    ids.length ? `启动同步范围已保存：${ids.length} 门课程。` : "启动同步范围已保存为空；不会自动同步课程。",
  );
}

function selectAllCourses() {
  syncCourseIds.value = courses.value.map((course) => course.id);
}

function clearCourses() {
  syncCourseIds.value = [];
}

async function toggleWeatherEnabled(event) {
  const desired = Boolean(event.target.checked);
  const result = await run("切换天气", () => api.setWeatherEnabled(desired));
  if (!result?.ok) {
    fail(result?.error || "天气开关保存失败。");
    if (event?.target) event.target.checked = !desired;
    return;
  }
  weather.value = result.settings || weather.value;
  setMessage(desired ? "天气已开启。" : "天气已关闭；任务和待办仍可使用。");
}

async function toggleUseLocation(event) {
  const desired = Boolean(event.target.checked);
  if (desired) {
    const confirmed = window.confirm(
      "开启定位后，系统定位坐标会发送给天气服务 Open-Meteo，仅用于获取当前天气；不会用于分析或上传课程数据。继续？",
    );
    if (!confirmed) {
      event.target.checked = false;
      return;
    }
  }
  const result = await run("保存定位设置", () => api.setWeatherLocationMode(desired, desired));
  if (!result?.ok) {
    fail(result?.error || "定位设置保存失败。");
    event.target.checked = !desired;
    return;
  }
  weather.value = result.settings || weather.value;
  setMessage(desired ? "定位已开启；日常组件会请求系统定位。" : "定位已关闭，精确位置已清除。");
}

async function chooseCity(event) {
  const cityId = event.target.value;
  if (!cityId) return;
  const result = await run("选择城市", () => api.setWeatherCity(cityId));
  if (!result?.ok) {
    fail(result?.error || "城市保存失败。");
    return;
  }
  weather.value = result.settings || weather.value;
  setMessage(`已使用 ${cities.value.find((city) => city.id === cityId)?.name || "所选城市"} 的天气；定位已关闭。`);
}

async function clearLocation() {
  const result = await run("清除定位", () => api.clearWeatherLocation());
  if (!result?.ok) {
    fail(result?.error || "清除定位失败。");
    return;
  }
  weather.value = result.settings || weather.value;
  setMessage("精确位置和位置天气已清除（保留手动城市，如有）。");
}

async function toggleRotation(event) {
  const result = await run("保存轮播设置", () =>
    api.updateDailySettings({ rotationEnabled: Boolean(event.target.checked) }),
  );
  if (!result?.ok) {
    fail(result?.error || "轮播设置保存失败。");
    event.target.checked = !event.target.checked;
    return;
  }
  daily.value = result.settings || daily.value;
  setMessage("日常提示轮播设置已保存。");
}

async function saveInterval() {
  const seconds = Math.max(4, Math.min(60, Math.round(Number(daily.value?.intervalSeconds) || 8)));
  const result = await run("保存轮播间隔", () => api.updateDailySettings({ intervalSeconds: seconds }));
  if (!result?.ok) {
    fail(result?.error || "轮播间隔保存失败。");
    return;
  }
  daily.value = result.settings || daily.value;
  setMessage("轮播间隔已保存。");
}

onMounted(async () => {
  if (typeof api.onWidgetsChanged === "function") {
    unsubscribeWidgets = api.onWidgetsChanged((snapshot) => {
      if (snapshot) widgets.value = snapshot;
    });
  }
  if (typeof api.onDesktopChanged === "function") {
    unsubscribeDesktop = api.onDesktopChanged((payload) => {
      if (payload?.widgets) widgets.value = payload.widgets;
      if (payload?.weather) weather.value = payload.weather;
      if (payload?.launchSync) launchSync.value = payload.launchSync;
    });
  }
  if (typeof api.onStartupSyncState === "function") {
    unsubscribeSyncState = api.onStartupSyncState((state) => {
      if (state) launchSync.value = state;
    });
  }
  await run("读取桌面组件设置", loadAll);
});

onBeforeUnmount(() => {
  if (unsubscribeWidgets) unsubscribeWidgets();
  unsubscribeWidgets = null;
  if (unsubscribeDesktop) unsubscribeDesktop();
  unsubscribeDesktop = null;
  if (unsubscribeSyncState) unsubscribeSyncState();
  unsubscribeSyncState = null;
});
</script>

<template>
  <article class="panel desktop-settings-panel">
    <div class="panel-head">
      <div>
        <h2>桌面组件</h2>
        <p class="muted">日常组件包含天气、完整待办和学习任务时间线；关闭主窗口只隐藏，托盘“退出”才会结束应用。</p>
      </div>
      <span class="pill">{{ integrationSupported ? "Windows" : "普通窗口" }}</span>
    </div>

    <p v-if="message" class="message">{{ message }}</p>
    <p v-if="error" class="hint bad">{{ error }}</p>

    <p v-if="migration?.blocked" class="hint bad">{{ migration.warning }}</p>
    <p v-if="migration?.persistenceError" class="hint bad">
      组件设置迁移未写入本地（当前为只读或写入失败）：{{ migration.persistenceError }}
    </p>
    <section v-if="widgets.migrationNoticePending" class="desktop-migration-notice">
      <strong>桌面组件已合并为日常组件</strong>
      <span>原甘特和待办组件已合并；你仍可在主界面使用原有功能，也可在这里关闭日常组件。</span>
      <button class="btn small" type="button" :disabled="Boolean(busy)" @click="dismissMigration">知道了</button>
    </section>

    <section class="desktop-settings-section">
      <h3>日常组件</h3>
      <label class="desktop-toggle-card">
        <span>
          <strong>启用日常组件</strong>
          <small>一个窗口内包含天气、待办、学习任务时间线和本地提示。</small>
        </span>
        <input
          type="checkbox"
          :checked="widgets.enabled?.daily === true"
          :disabled="Boolean(busy)"
          @change="toggleDailyWidget"
        />
      </label>
      <p v-for="(value, type) in widgetErrors" :key="type" class="hint bad">{{ type }}：{{ value }}</p>
      <p class="hint">
        可拖动标题栏移动；用边缘手柄八向缩放，待办和学习任务列表可分别滚动。组件的模块顺序在组件内“编辑布局”中调整；
        标题栏 A− / A+ 可设置独立字号，或跟随“设置 → 外观”的软件字号。
      </p>
    </section>

    <section class="desktop-settings-section">
      <h3>桌面层适配</h3>
      <label class="check">
        <input
          type="checkbox"
          :checked="widgets.desktopIntegration?.enabled === true"
          :disabled="Boolean(busy) || !integrationSupported"
          @change="toggleIntegration"
        />
        Windows 显示桌面后保持可见（当前系统 {{ integrationLabel }}）
      </label>
      <p class="hint">
        该功能依赖 Windows 桌面 shell 适配；普通窗口模式下关闭或显示桌面后可能隐藏。失败时会保留普通窗口，不会把未验证状态显示为成功。如显示桌面后输入、缩放或 DPI 表现异常，可先关闭此适配回退普通窗口。
        <span v-if="integration.detail"> 原因：{{ integration.detail }}</span>
      </p>
      <div class="desktop-inline-actions">
        <button class="btn small" type="button" :disabled="Boolean(busy) || !integration.retryable" @click="retryAttach">重新挂载到桌面</button>
        <button class="btn small" type="button" :disabled="Boolean(busy)" @click="restoreVisible">恢复窗口到可见区域</button>
      </div>
    </section>

    <section class="desktop-settings-section">
      <h3>启动与同步</h3>
      <label class="check">
        <input
          type="checkbox"
          :checked="loginSupported ? loginOpenAtLogin : false"
          :disabled="Boolean(busy) || !loginSupported"
          @change="toggleLaunchAtLogin"
        />
        开机自启动（登录系统后启动应用，默认不显示主窗口）
      </label>
      <p v-if="!loginSupported" class="hint">{{ startup.loginItem?.reason || "当前环境无法写入开机启动。" }}</p>
      <label class="check">
        <input
          type="checkbox"
          :checked="startup.settings?.showMainWindowOnLaunch === true"
          :disabled="Boolean(busy)"
          @change="toggleShowMain"
        />
        开机启动时也显示主窗口
      </label>
      <label class="check">
        <input
          type="checkbox"
          :checked="startup.settings?.syncOnLaunch === true"
          :disabled="Boolean(busy)"
          @change="toggleSyncOnLaunch"
        />
        登录后自动同步作业（每次启动最多一次）
      </label>

      <div class="desktop-course-scope">
        <div class="desktop-section-head">
          <strong>启动同步课程范围</strong>
          <div class="desktop-inline-actions">
            <button class="btn small" type="button" :disabled="Boolean(busy) || !courses.length" @click="selectAllCourses">全选</button>
            <button class="btn small" type="button" :disabled="Boolean(busy) || !courses.length" @click="clearCourses">全不选</button>
            <button class="btn small primary" type="button" :disabled="Boolean(busy)" @click="saveSyncCourses">保存范围</button>
          </div>
        </div>
        <p v-if="!courses.length" class="hint">还没有课程数据。请先在“登录与会话”打开官方登录，并在作业列表刷新课程。</p>
        <p v-else-if="!syncSelectionInitialized" class="hint">尚未初始化：首次启动同步会全选当前课程并保存；你也可以先调整。</p>
        <div v-if="courses.length" class="desktop-course-list">
          <label v-for="course in courses" :key="course.id" class="check">
            <input v-model="syncCourseIds" type="checkbox" :value="course.id" :disabled="Boolean(busy)" />
            {{ course.title || "未命名课程" }}
          </label>
        </div>
        <p v-if="launchSync" class="hint">
          {{ launchSync.running ? "启动同步进行中…" : launchSync.completed ? `启动同步已完成：${launchSync.results?.length || 0} 门课程。` : "尚未触发启动同步。" }}
          <span v-if="launchSync.error"> {{ launchSync.error }}</span>
        </p>
      </div>
    </section>

    <section class="desktop-settings-section">
      <h3>天气与位置</h3>
      <label class="check">
        <input type="checkbox" :checked="weather?.enabled === true" :disabled="Boolean(busy)" @change="toggleWeatherEnabled" />
        启用天气（Open-Meteo，无需 API key）
      </label>
      <label class="check">
        <input
          type="checkbox"
          :checked="weather?.useLocation === true"
          :disabled="Boolean(busy) || weather?.enabled !== true"
          @change="toggleUseLocation"
        />
        使用系统定位获取天气
      </label>
      <p class="hint">
        定位仅用于获取天气，坐标会发送给 Open-Meteo；关闭定位会清除精确坐标。也可以手动选择城市，此时不会调用定位。
        <span v-if="weather?.hasLocation"> 当前已有定位缓存。</span>
        <span v-if="weather?.useLocation && weather?.manualCity"> 定位开启时优先使用定位，城市仅作回退。</span>
      </p>
      <div class="desktop-inline-actions">
        <label class="field-inline">
          <span>城市</span>
          <select :value="weather?.manualCity?.id || ''" :disabled="Boolean(busy) || !cities.length" @change="chooseCity">
            <option value="">选择城市</option>
            <option v-for="city in cities" :key="city.id" :value="city.id">{{ city.name }}（{{ city.province }}）</option>
          </select>
        </label>
        <button class="btn small" type="button" :disabled="Boolean(busy)" @click="clearLocation">清除定位数据</button>
      </div>
      <p class="hint">天气请求失败或断网时只影响天气区；任务和待办仍可用。</p>
    </section>

    <section class="desktop-settings-section">
      <h3>日常提示</h3>
      <label class="check">
        <input type="checkbox" :checked="daily?.rotationEnabled === true" :disabled="Boolean(busy)" @change="toggleRotation" />
        自动轮播本地天气/日程提示（组件内不提供手动切换按钮）
      </label>
      <div class="desktop-inline-actions">
        <label class="field-inline">
          <span>间隔（秒）</span>
          <input v-model.number="daily.intervalSeconds" type="number" min="4" max="60" :disabled="Boolean(busy)" />
        </label>
        <button class="btn small" type="button" :disabled="Boolean(busy)" @click="saveInterval">保存间隔</button>
      </div>
      <p class="hint">首版全部由确定性的本地规则生成；不接入模型，不发送数据给模型，也没有模型开关或密钥。</p>
    </section>
  </article>
</template>
