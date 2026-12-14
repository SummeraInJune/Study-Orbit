<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import { isLongTermAssignment } from "../lib/assignment";
import { parseWorkContent } from "../lib/work-content";

const ALL_COURSES = "__all__";
const TIME_ATTEMPT_LABELS = {
  complete: "已读取",
  partial: "只读到部分时间",
  empty: "未找到时间",
  "auth-required": "需要重新登录",
  "page-error": "详情页读取失败",
  error: "读取失败",
};

const courses = ref([]);
const browseCourses = ref([]);
const visibilityCatalog = ref(null);
const selectedCourseId = ref(ALL_COURSES);
const syncCourseIds = ref([]);
const syncScopeUserSet = ref(false);
const showSyncScope = ref(false);
const draftSyncCourseIds = ref([]);
const showCourseBlock = ref(false);
const courseBlockQuery = ref("");
const assignments = ref([]);
const searchQuery = ref("");
const syncLogs = ref([]);
const busy = ref("");
const message = ref("");
const autoReadWorkTime = ref(true);
const showDetail = ref(false);
const viewingItem = ref(null);
const detailView = ref("structured");
const syncProgress = ref(null);
let assignmentRequest = 0;
let unsubscribeSync = null;
let unsubscribeData = null;

const latestLog = computed(() => syncLogs.value[0] || null);
const parsedContent = computed(() => parseWorkContent(viewingItem.value?.contentText || ""));
const filteredAssignments = computed(() => {
  const terms = searchQuery.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return assignments.value;
  return assignments.value.filter((item) => {
    const haystack = `${item.title || ""} ${item.courseName || ""} ${item.status || ""}`.toLocaleLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
});
const hasSearch = computed(() => searchQuery.value.trim().length > 0);
const activeCourse = computed(
  () => (selectedCourseId.value === ALL_COURSES ? null : browseCourses.value.find((course) => course.id === selectedCourseId.value) || null),
);
const hiddenCount = computed(() => Number(visibilityCatalog.value?.hiddenTotalCount) || 0);
const hiddenCourseCount = computed(() => Number(visibilityCatalog.value?.hiddenCourseCount) || 0);
const courseBlockRows = computed(() => {
  const source = Array.isArray(visibilityCatalog.value?.courses)
    ? visibilityCatalog.value.courses
    : courses.value.map((course) => ({ id: course.id, title: course.title, hidden: false, missing: false }));
  const terms = courseBlockQuery.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return source;
  return source.filter((row) =>
    terms.every((term) => `${row.title || ""} ${row.id}`.toLocaleLowerCase().includes(term)),
  );
});
const syncLabel = computed(() => {
  if (busy.value.startsWith("同步")) return "同步中…";
  return syncCourseIds.value.length ? `同步 ${syncCourseIds.value.length} 门课程` : "同步作业";
});

const syncProgressMessage = computed(() => {
  const payload = syncProgress.value;
  if (!payload || payload.phase !== "details" || !payload.total) return "";
  return `读取时间 ${Math.min(payload.done || 0, payload.total)}/${payload.total}`;
});

function timeAttemptHint(item) {
  const status = item?.timeAttemptStatus;
  if (!status || status === "complete" || !TIME_ATTEMPT_LABELS[status]) return "";
  if (item.startTime && item.deadline) return "";
  return `时间读取：${TIME_ATTEMPT_LABELS[status]}`;
}

async function run(label, task) {
  if (busy.value) return null;
  busy.value = label;
  message.value = "";
  try {
    return await task();
  } catch (error) {
    message.value = error?.message || String(error);
    return null;
  } finally {
    busy.value = "";
  }
}

async function loadCourses() {
  // Sync scope and the settings launch list keep the complete course set.
  // Only browsing uses the visibility-filtered list.
  courses.value = await api.listCourses();
  browseCourses.value = await api.listVisibleCourses();
  const allIds = new Set(courses.value.map((course) => course.id));
  const visibleIds = new Set(browseCourses.value.map((course) => course.id));
  if (selectedCourseId.value !== ALL_COURSES && !visibleIds.has(selectedCourseId.value)) {
    // Programmatic fallback: do not run onCourseChange(), which would expand
    // the sync scope as a side effect of a visibility change.
    selectedCourseId.value = ALL_COURSES;
  }
  if (!syncScopeUserSet.value) {
    // First run with no user choice: default to every course so the primary
    // sync action is usable. An explicit clear in the modal is remembered.
    syncCourseIds.value = courses.value.map((course) => course.id);
  } else {
    syncCourseIds.value = syncCourseIds.value.filter((id) => allIds.has(id));
  }
}

async function loadVisibilityCatalog() {
  try {
    const result = await api.getVisibilityCatalog();
    if (result?.ok) visibilityCatalog.value = result.catalog;
  } catch {
    // The catalog only powers the "manage hidden" entry; browsing still works.
  }
}

async function loadAssignments() {
  const sequence = ++assignmentRequest;
  const courseId = selectedCourseId.value === ALL_COURSES ? null : selectedCourseId.value || null;
  const items = await api.listVisibleAssignments(courseId);
  // A slow, earlier request must not restore rows that were just hidden.
  if (sequence !== assignmentRequest) return;
  assignments.value = items;
  if (viewingItem.value && !items.some((item) => item.id === viewingItem.value.id)) {
    closeDetail();
  }
}

async function loadLogs() {
  syncLogs.value = await api.getSyncLogs();
}

async function refreshCourses() {
  const result = await run("刷新课程", () => api.refreshCourses());
  if (!result) return;
  if (result.loginRequired) {
    message.value = result.warning || "登录已失效，请先到“设置”重新登录。";
    return;
  }
  if (result.error) {
    message.value = result.error;
    return;
  }
  await loadCourses();
  await loadAssignments();
  message.value = `课程刷新完成：本次 ${result.count} 条，新增 ${result.added}，更新 ${result.updated}。`;
}

async function syncWorks() {
  if (busy.value) return;
  const selected = courses.value.filter((course) => syncCourseIds.value.includes(course.id));
  if (selected.length === 0) {
    message.value = "请先在“同步范围”中选择至少一门课程。";
    return;
  }

  busy.value = `同步 0/${selected.length}`;
  message.value = "";
  syncProgress.value = null;
  const totals = { added: 0, updated: 0, skipped: 0, evicted: 0, timeRead: 0, timeSkipped: 0, elapsedMs: 0 };
  const timeStats = { complete: 0, partial: 0, empty: 0, "auth-required": 0, "page-error": 0, error: 0 };
  const failures = [];
  const timeWarnings = [];
  try {
    for (let index = 0; index < selected.length; index += 1) {
      const course = selected[index];
      busy.value = `同步 ${index + 1}/${selected.length}：${course.title}`;
      syncProgress.value = null;
      try {
        const result = await api.syncWorks({ id: course.id, title: course.title, url: course.url });
        if (result?.loginRequired) {
          failures.push(`${course.title}：${result.warning || "登录已失效"}`);
          break;
        }
        if (!result?.ok) {
          failures.push(`${course.title}：${result?.error || "同步失败"}`);
          continue;
        }
        totals.added += result.added || 0;
        totals.updated += result.updated || 0;
        totals.skipped += result.skipped || 0;
        totals.evicted += result.evicted || 0;
        totals.timeRead += result.timeRead || 0;
        totals.timeSkipped += result.timeSkipped || 0;
        totals.elapsedMs += result.timings?.totalMs || 0;
        for (const key of Object.keys(timeStats)) {
          timeStats[key] += Number(result.timeStats?.[key]) || 0;
        }
        if (result.warning) timeWarnings.push(`${course.title}：${result.warning}`);
        timeWarnings.push(...(result.timeWarnings || []).map((warning) => `${course.title}：${warning}`));
      } catch (error) {
        failures.push(`${course.title}：${error?.message || String(error)}`);
      }
    }
  } finally {
    busy.value = "";
    syncProgress.value = null;
  }

  await loadAssignments();
  await loadLogs();
  await loadCourses();

  const timeFailed = timeStats.empty + timeStats["page-error"] + timeStats.error;
  const timeText = autoReadWorkTime.value
    ? `；读取时间 完整 ${timeStats.complete} / 部分 ${timeStats.partial} / 未找到 ${timeStats.empty} / 失败 ${timeFailed} / 跳过冷却 ${totals.timeSkipped}`
    : "；未自动读取时间";
  const authText = timeStats["auth-required"] ? `；需重新登录 ${timeStats["auth-required"]} 条` : "";
  const evictedText = totals.evicted ? `；本地淘汰最旧已完成 ${totals.evicted} 条` : "";
  const warningText = timeWarnings.length ? `；警告：${timeWarnings.slice(0, 2).join("；")}` : "";
  const failureText = failures.length
    ? `；失败 ${failures.length} 门：${failures.slice(0, 2).join("；")}`
    : "";
  const durationText = totals.elapsedMs ? `；耗时 ${(totals.elapsedMs / 1000).toFixed(1)} 秒` : "";
  message.value = `同步完成：${selected.length} 门课程；新增 ${totals.added}，更新 ${totals.updated}，跳过 ${totals.skipped}${timeText}${authText}${evictedText}${warningText}${failureText}${durationText}`;
}

async function toggleAutoReadTime() {
  await api.setSetting("autoReadWorkTime", autoReadWorkTime.value === true);
  message.value = autoReadWorkTime.value
    ? "已开启：同步后自动读取作业开始/截止时间（只读）。"
    : "已关闭自动读取时间；作业时间可能为空。";
}

function onCourseChange() {
  if (selectedCourseId.value !== ALL_COURSES && syncCourseIds.value.length === 0) {
    syncCourseIds.value = [selectedCourseId.value];
  }
  message.value = "";
  loadAssignments();
}

function clearSearch() {
  searchQuery.value = "";
}

async function setHidden(kind, id, hidden, successText) {
  const result = await run("保存屏蔽", async () => {
    const response = await api.setItemHidden({ kind, id, hidden });
    if (!response?.ok) throw new Error(response?.error || "屏蔽保存失败。");
    return response;
  });
  if (!result) return false;
  message.value = successText;
  try {
    await loadCourses();
    await loadVisibilityCatalog();
    await loadAssignments();
  } catch (error) {
    message.value = error?.message || "屏蔽已保存，但列表刷新失败。";
  }
  return true;
}

async function hideActiveCourse() {
  const course = activeCourse.value;
  if (!course) return;
  await setHidden(
    "course",
    course.id,
    true,
    `已屏蔽课程“${course.title || course.id}”；可在“设置 → 课程与作业屏蔽”恢复。`,
  );
}

async function hideAssignment(item) {
  if (!item?.id) return;
  await setHidden(
    "assignment",
    item.id,
    true,
    `已屏蔽作业“${item.title || "未命名作业"}”；可在“设置 → 课程与作业屏蔽”恢复。`,
  );
}

async function openBlockedSettings() {
  const result = await api.openWidgetSettings();
  if (!result?.ok) message.value = result?.error || "打开设置失败。";
}

function openCourseBlock() {
  if (busy.value) return;
  courseBlockQuery.value = "";
  showCourseBlock.value = true;
}

function closeCourseBlock() {
  if (busy.value) return;
  showCourseBlock.value = false;
}

async function toggleCourseBlock(row) {
  if (!row?.id || busy.value) return;
  const nextHidden = !row.hidden;
  await setHidden(
    "course",
    row.id,
    nextHidden,
    nextHidden
      ? `已屏蔽课程“${row.title || row.id}”；可在课程屏蔽列表或“设置 → 课程与作业屏蔽”恢复。`
      : `已恢复课程“${row.title || row.id}”。`,
  );
}

function openSyncScope() {
  if (busy.value) return;
  draftSyncCourseIds.value = [...syncCourseIds.value];
  showSyncScope.value = true;
}

function closeSyncScope() {
  if (busy.value) return;
  showSyncScope.value = false;
}

function toggleDraftCourse(id, checked) {
  if (checked) {
    if (!draftSyncCourseIds.value.includes(id)) draftSyncCourseIds.value = [...draftSyncCourseIds.value, id];
  } else {
    draftSyncCourseIds.value = draftSyncCourseIds.value.filter((item) => item !== id);
  }
}

function selectAllDraftCourses() {
  draftSyncCourseIds.value = courses.value.map((course) => course.id);
}

function clearDraftCourses() {
  draftSyncCourseIds.value = [];
}

async function applySyncScope() {
  const valid = new Set(courses.value.map((course) => course.id));
  syncCourseIds.value = draftSyncCourseIds.value.filter((id) => valid.has(id));
  syncScopeUserSet.value = true;
  await api.setSetting("syncScopeUserSet", true);
  showSyncScope.value = false;
}

async function openDetail(item) {
  if (!item?.detailUrl) {
    message.value = "这条作业缺少详情链接，请先重新同步。";
    return;
  }
  const result = await run("打开作业详情", () => api.openWorkDetail(item));
  if (!result) return;
  if (result.canceled) {
    message.value = "已关闭详情窗口，未保存内容。";
    return;
  }
  if (!result.ok) {
    message.value = result.error || "作业详情打开失败。";
    return;
  }
  await loadAssignments();
  const warnings = (result.warnings || []).join("；");
  message.value = `作业详情已读取并保存；需要查看时点“查看内容”${warnings ? `；${warnings}` : ""}`;
}

async function readSingleTime(item) {
  const result = await run("读取作业时间", () => api.readWorkTime(item.id));
  if (!result) return;
  await loadAssignments();
  if (result.ok) {
    const label = TIME_ATTEMPT_LABELS[result.status] || "已读取";
    const warning = result.warnings?.length ? `；${result.warnings[0]}` : "";
    message.value = `时间读取完成：${label}${warning}`;
  } else {
    const label = TIME_ATTEMPT_LABELS[result.status] || "读取失败";
    message.value = `时间读取失败：${label}${result.error ? `；${result.error}` : ""}`;
  }
}

function openCachedContent(item) {
  if (!item?.contentReadAt) {
    message.value = "这条作业还没有本地内容，请先打开官方详情读取。";
    return;
  }
  viewingItem.value = item;
  detailView.value = "structured";
  showDetail.value = true;
  message.value = "正在查看本地已保存内容；不会重新打开学习通。";
}

function toggleDetailView() {
  if (!parsedContent.value.structured) return;
  detailView.value = detailView.value === "structured" ? "raw" : "structured";
}

async function copyDetailContent() {
  const text = viewingItem.value?.contentText || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    message.value = "已复制作业全文。";
  } catch {
    message.value = "复制失败，请手动选择正文复制。";
  }
}

function closeDetail() {
  showDetail.value = false;
  viewingItem.value = null;
}

onMounted(async () => {
  if (typeof api.onSyncProgress === "function") {
    unsubscribeSync = api.onSyncProgress((payload) => {
      syncProgress.value = payload;
    });
  }
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged(async (payload) => {
      loadLogs();
      if (payload?.kind === "visibility") {
        // Reload the browse course list first: it may move the selection back
        // to "all" before assignments are requested.
        await loadCourses();
        await loadVisibilityCatalog();
        await loadAssignments();
        return;
      }
      await loadAssignments();
    });
  }
  syncScopeUserSet.value = (await api.getSetting("syncScopeUserSet")) === true;
  await loadCourses();
  await loadVisibilityCatalog();
  await loadAssignments();
  await loadLogs();
  autoReadWorkTime.value = (await api.getSetting("autoReadWorkTime")) !== false;
});

onBeforeUnmount(() => {
  if (typeof unsubscribeSync === "function") unsubscribeSync();
  unsubscribeSync = null;
  if (unsubscribeData) unsubscribeData();
  unsubscribeData = null;
});
</script>

<template>
  <section class="view">
    <header class="view-head">
      <h1>作业列表</h1>
      <div class="head-actions">
        <button
          class="btn"
          :disabled="Boolean(busy) || courses.length === 0"
          title="按课程屏蔽浏览；同步范围与原始记录不受影响"
          @click="openCourseBlock"
        >
          课程屏蔽<span v-if="hiddenCourseCount"> · {{ hiddenCourseCount }}</span>
        </button>
        <button class="btn" :disabled="Boolean(busy)" @click="refreshCourses">刷新课程</button>
        <button class="btn" :disabled="Boolean(busy)" @click="openSyncScope">同步范围 · {{ syncCourseIds.length }} 门</button>
        <button class="btn primary" :disabled="Boolean(busy) || syncCourseIds.length === 0" @click="syncWorks">
          {{ syncLabel }}
        </button>
      </div>
    </header>

    <p v-if="message" class="message">{{ message }}</p>
    <p v-if="busy && busy.startsWith('同步')" class="hint sync-progress">
      {{ busy }}<span v-if="syncProgressMessage"> · {{ syncProgressMessage }}</span>
    </p>

    <div class="work-toolbar">
      <label class="field-inline">
        <span>课程</span>
        <select v-model="selectedCourseId" :disabled="Boolean(busy) || courses.length === 0" @change="onCourseChange">
          <option v-if="courses.length === 0" value="">尚无课程</option>
          <option v-else value="__all__">全部课程</option>
          <option v-for="course in browseCourses" :key="course.id" :value="course.id">{{ course.title }}</option>
        </select>
      </label>
      <button
        v-if="activeCourse"
        class="btn small"
        :disabled="Boolean(busy)"
        title="从浏览中隐藏此课程及其作业；可在设置中恢复"
        @click="hideActiveCourse"
      >
        屏蔽此课程
      </button>
      <label class="field-inline work-search-field">
        <span>搜索</span>
        <input
          v-model="searchQuery"
          type="search"
          placeholder="作业名称 / 课程 / 状态"
          aria-label="搜索作业名称、课程或状态"
        />
      </label>
      <button v-if="hasSearch" class="btn small" @click="clearSearch">清空搜索</button>
      <label class="check">
        <input v-model="autoReadWorkTime" type="checkbox" :disabled="Boolean(busy)" @change="toggleAutoReadTime" />
        同步后自动读取起止时间
      </label>
      <span v-if="activeCourse?.lastSyncAt" class="hint">
        上次同步：{{ new Date(activeCourse.lastSyncAt).toLocaleString() }}
      </span>
    </div>

    <p v-if="courses.length > 0 && syncCourseIds.length === 0" class="hint">
      请先在“同步范围”中选择课程。
    </p>

    <p class="hint work-result-count" role="status">显示 {{ filteredAssignments.length }} / {{ assignments.length }} 条</p>

    <div class="table-shell">
      <div class="table-head work-table-head">
        <span>课程</span>
        <span>作业</span>
        <span>状态</span>
        <span>开始</span>
        <span>截止</span>
        <span>操作</span>
      </div>

      <div v-if="courses.length === 0" class="table-empty">
        <h2>还没有课程</h2>
        <p class="muted">先到“设置”登录，然后点“刷新课程”。</p>
      </div>

      <div v-else-if="assignments.length === 0 && hiddenCount > 0 && !hasSearch" class="table-empty">
        <h2>当前没有可见作业</h2>
        <p class="muted">已有课程或作业被屏蔽；同步范围、原始记录和已缓存正文仍保留。</p>
        <button class="btn" @click="openBlockedSettings">管理屏蔽</button>
      </div>

      <div v-else-if="assignments.length === 0" class="table-empty">
        <h2>还没有作业</h2>
        <p class="muted">选择课程后点“同步作业”；不会提交作业。</p>
      </div>

      <div v-else-if="filteredAssignments.length === 0" class="table-empty">
        <h2>没有匹配的作业</h2>
        <p class="muted">换个关键词，或清空搜索。</p>
        <button class="btn" @click="clearSearch">清空搜索</button>
      </div>

      <div v-for="item in filteredAssignments" :key="item.id" class="work-row">
        <span class="muted">{{ item.courseName || "-" }}</span>
        <span>
          <strong>{{ item.title || "未命名作业" }}</strong>
          <span v-if="isLongTermAssignment(item)" class="long-term-badge">长期任务</span>
          <small v-if="item.time" class="row-sub">{{ item.time }}</small>
          <small v-if="timeAttemptHint(item)" class="row-sub time-attempt-hint">{{ timeAttemptHint(item) }}</small>
        </span>
        <span class="status-pill">{{ item.status || "未知" }}</span>
        <span class="muted">{{ item.startTime || "未知" }}</span>
        <span class="muted">{{ item.deadline || "未知" }}</span>
        <span class="work-row-actions">
          <button
            class="btn small"
            :disabled="Boolean(busy) || !item.contentReadAt"
            title="查看本地已保存内容，不打开学习通"
            @click="openCachedContent(item)"
          >
            查看内容
          </button>
          <button
            class="btn small"
            :disabled="Boolean(busy) || !item.detailUrl"
            title="立即重新读取开始/截止时间（只读，忽略冷却）"
            @click="readSingleTime(item)"
          >
            读取时间
          </button>
          <button
            class="btn small"
            :disabled="Boolean(busy)"
            title="打开官方详情并重新读取内容"
            @click="openDetail(item)"
          >
            打开官方详情
          </button>
          <button
            class="btn small"
            :disabled="Boolean(busy)"
            title="从浏览中隐藏此作业；可在设置中恢复"
            @click="hideAssignment(item)"
          >
            屏蔽
          </button>
        </span>
      </div>
    </div>

    <div class="sync-log">
      <h2>同步记录</h2>
      <p v-if="!latestLog" class="hint">暂无同步记录。</p>
      <div v-else class="sync-log-row">
        <span>{{ new Date(latestLog.at).toLocaleString() }}</span>
        <span>{{ latestLog.courseName }}</span>
        <span>新增 {{ latestLog.added }} / 更新 {{ latestLog.updated }} / 跳过 {{ latestLog.skipped }} / 淘汰 {{ latestLog.evicted || 0 }}</span>
      </div>
    </div>

    <div v-if="showSyncScope" class="modal-backdrop" @click.self="closeSyncScope">
      <div class="modal sync-scope-modal">
        <h3>同步范围</h3>
        <p class="hint">选择要同步的课程；不会因为“全部课程”筛选而自动同步全部课程。</p>
        <div class="sync-scope-actions">
          <button class="btn small" :disabled="Boolean(busy)" @click="selectAllDraftCourses">全选</button>
          <button class="btn small" :disabled="Boolean(busy)" @click="clearDraftCourses">清空</button>
          <span class="spacer"></span>
          <span class="hint">已选 {{ draftSyncCourseIds.length }} 门</span>
        </div>
        <div class="sync-course-list">
          <label v-for="course in courses" :key="course.id" class="check sync-course-item">
            <input
              type="checkbox"
              :checked="draftSyncCourseIds.includes(course.id)"
              :disabled="Boolean(busy)"
              @change="toggleDraftCourse(course.id, $event.target.checked)"
            />
            <span>{{ course.title }}</span>
          </label>
          <p v-if="courses.length === 0" class="hint">还没有课程，请先刷新课程。</p>
        </div>
        <div class="modal-actions">
          <button class="btn" :disabled="Boolean(busy)" @click="closeSyncScope">取消</button>
          <button class="btn primary" :disabled="Boolean(busy)" @click="applySyncScope">应用范围</button>
        </div>
      </div>
    </div>

    <div v-if="showCourseBlock" class="modal-backdrop" @click.self="closeCourseBlock">
      <div class="modal course-block-modal">
        <h3>课程屏蔽</h3>
        <p class="hint">
          只影响作业列表、主界面和日常组件的浏览结果；同步范围、原始记录、已缓存正文和同步日志不变。
        </p>
        <div class="visibility-toolbar course-block-toolbar">
          <label class="field-inline visibility-search">
            <span>搜索</span>
            <input v-model="courseBlockQuery" type="search" placeholder="课程名 / ID" aria-label="搜索课程" />
          </label>
          <span class="hint">已屏蔽 {{ hiddenCourseCount }} 门</span>
        </div>
        <p v-if="courseBlockRows.length === 0" class="hint">
          {{ courses.length ? "没有匹配的课程。" : "还没有课程；刷新课程后会显示在这里。" }}
        </p>
        <div v-else class="visibility-list course-block-list">
          <div v-for="row in courseBlockRows" :key="row.id" class="visibility-row">
            <div class="visibility-main">
              <strong>{{ row.title || row.id }}</strong>
              <small v-if="row.missing">本地已无此课程记录；恢复后会重新应用偏好</small>
              <small v-else>{{ row.id }}</small>
            </div>
            <span v-if="row.hidden" class="visibility-badge">已屏蔽</span>
            <button v-if="row.hidden" class="btn small" :disabled="Boolean(busy)" @click="toggleCourseBlock(row)">
              恢复
            </button>
            <button v-else class="btn small" :disabled="Boolean(busy)" @click="toggleCourseBlock(row)">
              屏蔽
            </button>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn" :disabled="Boolean(busy)" @click="closeCourseBlock">关闭</button>
        </div>
      </div>
    </div>

    <div v-if="showDetail" class="modal-backdrop" @click.self="closeDetail">
      <div class="modal work-detail-modal">
        <header class="work-detail-header">
          <div class="work-detail-title">
            <p class="work-detail-kicker">{{ viewingItem?.courseName || "作业" }}</p>
            <h3>{{ viewingItem?.title || "作业详情" }}</h3>
            <div class="work-detail-badges">
              <span class="status-pill">{{ viewingItem?.status || "未知" }}</span>
              <span v-if="isLongTermAssignment(viewingItem)" class="long-term-badge">长期任务</span>
            </div>
          </div>
          <button class="btn small" @click="closeDetail">关闭</button>
        </header>

        <div class="work-detail-scroll">
          <div class="work-detail-summary">
            <span v-if="viewingItem?.startTime">开始：{{ viewingItem.startTime }}</span>
            <span v-if="viewingItem?.deadline">截止：{{ viewingItem.deadline }}</span>
            <span v-if="parsedContent.stats">{{ parsedContent.stats }}</span>
            <span v-if="parsedContent.answerTime">{{ parsedContent.answerTime }}</span>
          </div>

          <div v-if="parsedContent.structured && detailView === 'structured'" class="work-structured">
            <p v-if="parsedContent.intro" class="work-intro">{{ parsedContent.intro }}</p>
            <section v-for="(group, groupIndex) in parsedContent.groups" :key="`group-${groupIndex}`" class="work-group">
              <h4>{{ group.title }}</h4>
              <article v-for="question in group.questions" :key="`q-${question.number}`" class="work-question-card">
                <header class="work-question-head">
                  <span class="work-question-number">Q{{ question.number }}</span>
                  <strong>{{ question.type }}</strong>
                  <span class="work-question-score">{{ question.score }} 分</span>
                </header>

                <div class="work-question-body">
                  <template
                    v-for="(segment, segmentIndex) in question.bodySegments"
                    :key="`body-${question.number}-${segmentIndex}`"
                  >
                    <pre v-if="segment.type === 'code'" class="work-code-block">{{ segment.text }}</pre>
                    <p v-else class="work-question-text">{{ segment.text }}</p>
                  </template>
                  <p v-if="question.bodySegments.length === 0" class="work-question-text">（题干未读取）</p>
                </div>

                <div v-if="question.myAnswer" class="work-answer-block work-my-answer">
                  <span class="work-answer-label">我的答案</span>
                  <pre class="work-answer-text">{{ question.myAnswer }}</pre>
                </div>
                <div v-if="question.correctAnswer" class="work-answer-block work-correct-answer">
                  <span class="work-answer-label">正确答案</span>
                  <pre class="work-answer-text">{{ question.correctAnswer }}</pre>
                </div>
                <details v-if="question.explanation" class="work-explanation">
                  <summary>答案解析</summary>
                  <pre class="work-explanation-text">{{ question.explanation }}</pre>
                </details>
                <details v-if="question.aiTip" class="work-explanation work-ai-tip">
                  <summary>AI 讲解</summary>
                  <pre class="work-explanation-text">{{ question.aiTip }}</pre>
                </details>
              </article>
            </section>
          </div>

          <pre v-else class="work-content-text work-raw-content">{{ viewingItem?.contentText || "（未读取到正文）" }}</pre>

          <div v-if="viewingItem?.images?.length" class="work-assets">
            <h4>图片</h4>
            <div class="asset-list">
              <span v-for="(image, index) in viewingItem.images.slice(0, 12)" :key="`img-${index}`">
                图片 {{ index + 1 }}{{ image.alt ? `：${image.alt}` : "" }}
              </span>
            </div>
          </div>
          <div v-if="viewingItem?.attachments?.length" class="work-assets">
            <h4>附件</h4>
            <div class="asset-list">
              <span v-for="(file, index) in viewingItem.attachments.slice(0, 12)" :key="`file-${index}`">
                {{ file.name }}
              </span>
            </div>
          </div>

          <p class="hint">本地已保存内容；不会自动答题或提交，图片和附件不自动下载。</p>
        </div>

        <footer class="work-detail-footer">
          <span class="hint">
            图片 {{ viewingItem?.images?.length || 0 }} 个；附件 {{ viewingItem?.attachments?.length || 0 }} 个
          </span>
          <span class="spacer"></span>
          <button v-if="parsedContent.structured" class="btn small" @click="toggleDetailView">
            {{ detailView === "structured" ? "查看原文" : "结构化视图" }}
          </button>
          <button class="btn small" @click="copyDetailContent">复制全文</button>
          <button class="btn small" @click="closeDetail">关闭</button>
        </footer>
      </div>
    </div>
  </section>
</template>
