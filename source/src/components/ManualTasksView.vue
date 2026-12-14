<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from "vue";
import { api } from "../lib/api";
import { parseStored } from "../lib/manual-task";
import ManualTaskEditor from "./ManualTaskEditor.vue";

const tasks = ref([]);
const keyword = ref("");
const tagFilter = ref("");
const timeFilter = ref("all");
const sortBy = ref("startAsc");
const selectedIds = ref([]);
const busy = ref("");
const message = ref("");
const showEditor = ref(false);
const editingTask = ref(null);
const showBulkTag = ref(false);
const bulkTag = ref("");
const bulkError = ref("");
const selectAllBox = ref(null);
const nowTs = ref(Date.now());
let clock = null;
let unsubscribeData = null;

const tags = computed(() =>
  [...new Set(tasks.value.map((task) => task.tag).filter(Boolean))].sort((left, right) => left.localeCompare(right, "zh-CN")),
);

function timeState(task) {
  const start = parseStored(task.startTime);
  const end = parseStored(task.endTime);
  if (!start || !end) return "unknown";
  if (start.getTime() > nowTs.value) return "upcoming";
  if (end.getTime() < nowTs.value) return "ended";
  return "active";
}

function timeStateLabel(task) {
  const state = timeState(task);
  if (state === "upcoming") return "未开始";
  if (state === "active") return "进行中";
  if (state === "ended") return "已结束";
  return "时间未知";
}

function timeStateClass(task) {
  return `manual-state-${timeState(task)}`;
}

const filteredTasks = computed(() => {
  const needle = keyword.value.trim().toLocaleLowerCase();
  const list = tasks.value.filter((task) => {
    if (needle) {
      const haystack = `${task.title || ""} ${task.tag || ""} ${task.note || ""}`.toLocaleLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    if (tagFilter.value && task.tag !== tagFilter.value) return false;
    if (timeFilter.value !== "all" && timeState(task) !== timeFilter.value) return false;
    return true;
  });

  return list.sort((left, right) => {
    if (sortBy.value === "startDesc") return String(right.startTime || "").localeCompare(String(left.startTime || ""));
    if (sortBy.value === "endAsc") return String(left.endTime || "").localeCompare(String(right.endTime || ""));
    if (sortBy.value === "updatedDesc") return String(right.updatedAt || "").localeCompare(String(left.updatedAt || ""));
    return String(left.startTime || "").localeCompare(String(right.startTime || ""));
  });
});

const selectedCount = computed(() => selectedIds.value.length);
const allFilteredSelected = computed(
  () => filteredTasks.value.length > 0 && filteredTasks.value.every((task) => selectedIds.value.includes(task.id)),
);

watch([keyword, tagFilter, timeFilter, sortBy], () => {
  selectedIds.value = [];
});

watch(
  () => tasks.value,
  () => {
    if (tagFilter.value && !tags.value.includes(tagFilter.value)) tagFilter.value = "";
  },
);

watch(
  () => filteredTasks.value,
  (list) => {
    const visible = new Set(list.map((task) => task.id));
    selectedIds.value = selectedIds.value.filter((id) => visible.has(id));
  },
);

watchEffect(() => {
  if (selectAllBox.value) selectAllBox.value.indeterminate = selectedCount.value > 0 && !allFilteredSelected.value;
});

function noteExcerpt(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

async function run(label, action) {
  if (busy.value) return null;
  busy.value = label;
  message.value = "";
  try {
    return await action();
  } catch (error) {
    message.value = error?.message || String(error);
    return null;
  } finally {
    busy.value = "";
  }
}

async function loadTasks() {
  tasks.value = await api.listManualTasks();
}

function resetFilters() {
  keyword.value = "";
  tagFilter.value = "";
  timeFilter.value = "all";
  sortBy.value = "startAsc";
}

function openNewTask() {
  editingTask.value = null;
  showEditor.value = true;
}

function openEditTask(task) {
  editingTask.value = task;
  showEditor.value = true;
}

function closeEditor() {
  showEditor.value = false;
  editingTask.value = null;
}

async function handleTaskSaved({ action = "created", item = null } = {}) {
  closeEditor();
  await loadTasks();
  const visible = item ? filteredTasks.value.some((task) => task.id === item.id) : true;
  message.value = action === "updated" ? "学习任务已更新。" : "学习任务已新增。";
  if (!visible) message.value += " 当前筛选未显示这条任务，可重置筛选查看。";
}

async function handleTaskDeleted() {
  closeEditor();
  selectedIds.value = [];
  await loadTasks();
  message.value = "学习任务已删除。";
}

function toggleTask(id, checked) {
  if (checked) {
    if (!selectedIds.value.includes(id)) selectedIds.value = [...selectedIds.value, id];
  } else {
    selectedIds.value = selectedIds.value.filter((item) => item !== id);
  }
}

function toggleSelectAll(event) {
  selectedIds.value = event.target.checked ? filteredTasks.value.map((task) => task.id) : [];
}

function clearSelection() {
  selectedIds.value = [];
}

async function deleteTask(task) {
  if (!window.confirm(`删除“${task.title}”？只删除本地，不影响学习通。`)) return;
  const result = await run("删除学习任务", () => api.deleteManualTask(task.id));
  if (!result?.ok) {
    if (result?.error) message.value = result.error;
    return;
  }
  selectedIds.value = selectedIds.value.filter((id) => id !== task.id);
  await loadTasks();
  message.value = "学习任务已删除。";
}

async function deleteSelected() {
  const ids = [...selectedIds.value];
  if (ids.length === 0) return;
  if (!window.confirm(`删除选中的 ${ids.length} 条自添学习任务？只删除本地，不影响学习通。`)) return;
  const result = await run("批量删除", () => api.deleteManualTasks(ids));
  if (!result?.ok) {
    if (result?.error) message.value = result.error;
    return;
  }
  selectedIds.value = [];
  await loadTasks();
  const missing = result.missing?.length ? `，${result.missing.length} 条已不存在` : "";
  message.value = `已删除 ${result.deleted} 条学习任务${missing}。`;
}

function openBulkTag() {
  if (selectedCount.value === 0) return;
  bulkTag.value = "";
  bulkError.value = "";
  showBulkTag.value = true;
}

function closeBulkTag() {
  if (busy.value) return;
  showBulkTag.value = false;
  bulkError.value = "";
}

async function applyBulkTag() {
  const nextTag = bulkTag.value.trim();
  if (!nextTag) {
    bulkError.value = "标签不能为空。";
    return;
  }
  if (nextTag.length > 20) {
    bulkError.value = "标签最多 20 字。";
    return;
  }
  const ids = [...selectedIds.value];
  if (ids.length === 0) return;
  bulkError.value = "";
  const result = await run("批量修改标签", () => api.bulkTagManualTasks(ids, nextTag));
  if (!result?.ok) {
    bulkError.value = result?.error || "批量修改标签失败。";
    return;
  }
  showBulkTag.value = false;
  selectedIds.value = [];
  await loadTasks();
  const missing = result.missing?.length ? `，${result.missing.length} 条已不存在` : "";
  message.value = `已更新 ${result.updated} 条学习任务的标签${missing}。`;
}

onMounted(async () => {
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged(() => loadTasks());
  }
  await loadTasks();
  clock = setInterval(() => {
    nowTs.value = Date.now();
  }, 60_000);
});

onBeforeUnmount(() => {
  if (unsubscribeData) unsubscribeData();
  unsubscribeData = null;
  if (clock) clearInterval(clock);
  clock = null;
});
</script>

<template>
  <section class="view manual-view">
    <header class="view-head">
      <div>
        <h1>自添学习任务</h1>
        <p class="muted">仅保存在本机，不上传到学习通。</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" :disabled="Boolean(busy)" @click="openNewTask">新增学习任务</button>
      </div>
    </header>

    <p v-if="message" class="message">{{ message }}</p>

    <div class="manual-toolbar">
      <label class="field-inline manual-search-field">
        <span>搜索</span>
        <input v-model="keyword" type="search" placeholder="名称 / 标签 / 备注" :disabled="Boolean(busy)" />
      </label>
      <label class="field-inline">
        <span>标签</span>
        <select v-model="tagFilter" :disabled="Boolean(busy)">
          <option value="">全部标签</option>
          <option v-for="tag in tags" :key="tag" :value="tag">{{ tag }}</option>
        </select>
      </label>
      <label class="field-inline">
        <span>时间</span>
        <select v-model="timeFilter" :disabled="Boolean(busy)">
          <option value="all">全部时间</option>
          <option value="upcoming">未开始</option>
          <option value="active">进行中</option>
          <option value="ended">已结束</option>
        </select>
      </label>
      <label class="field-inline">
        <span>排序</span>
        <select v-model="sortBy" :disabled="Boolean(busy)">
          <option value="startAsc">开始时间升序</option>
          <option value="startDesc">开始时间降序</option>
          <option value="endAsc">截止时间升序</option>
          <option value="updatedDesc">最近更新</option>
        </select>
      </label>
      <button class="btn" :disabled="Boolean(busy)" @click="resetFilters">重置筛选</button>
    </div>

    <div class="manual-stats" role="status">显示 {{ filteredTasks.length }} / {{ tasks.length }} 条</div>

    <div v-if="selectedCount > 0" class="manual-bulk-bar">
      <strong>已选 {{ selectedCount }} 条</strong>
      <button class="btn small" :disabled="Boolean(busy) || allFilteredSelected" @click="toggleSelectAll({ target: { checked: true } })">
        全选当前筛选
      </button>
      <button class="btn small" :disabled="Boolean(busy)" @click="clearSelection">取消选择</button>
      <span class="spacer"></span>
      <button class="btn small" :disabled="Boolean(busy)" @click="openBulkTag">批量修改标签</button>
      <button class="btn small danger" :disabled="Boolean(busy)" @click="deleteSelected">删除所选</button>
    </div>

    <div class="table-shell manual-table-shell">
      <div class="table-head manual-table-head">
        <span class="manual-check">
          <input
            ref="selectAllBox"
            type="checkbox"
            aria-label="全选当前筛选的任务"
            :checked="allFilteredSelected"
            :disabled="Boolean(busy) || filteredTasks.length === 0"
            @change="toggleSelectAll"
          />
        </span>
        <span>标签</span>
        <span>任务</span>
        <span>开始</span>
        <span>截止</span>
        <span>状态</span>
        <span>操作</span>
      </div>

      <div v-if="tasks.length === 0" class="table-empty">
        <h2>还没有自添学习任务</h2>
        <p class="muted">添加考试、复习计划或其他学习安排。</p>
        <button class="btn primary" :disabled="Boolean(busy)" @click="openNewTask">添加第一条任务</button>
      </div>

      <div v-else-if="filteredTasks.length === 0" class="table-empty">
        <h2>没有符合筛选条件的任务</h2>
        <p class="muted">换个关键词或标签，或者重置筛选。</p>
        <button class="btn" :disabled="Boolean(busy)" @click="resetFilters">重置筛选</button>
      </div>

      <div v-for="task in filteredTasks" :key="task.id" class="manual-row">
        <span class="manual-check">
          <input
            type="checkbox"
            :aria-label="`选择任务：${task.title || '未命名任务'}`"
            :checked="selectedIds.includes(task.id)"
            :disabled="Boolean(busy)"
            @change="toggleTask(task.id, $event.target.checked)"
          />
        </span>
        <span><span class="status-pill">{{ task.tag }}</span></span>
        <span class="manual-title">
          <strong>{{ task.title || "未命名任务" }}</strong>
          <small v-if="task.note" class="row-sub">{{ noteExcerpt(task.note) }}</small>
        </span>
        <span class="muted">{{ task.startTime }}</span>
        <span class="muted">{{ task.endTime }}</span>
        <span><span class="manual-state" :class="timeStateClass(task)">{{ timeStateLabel(task) }}</span></span>
        <span class="manual-actions">
          <button class="btn small" :disabled="Boolean(busy)" @click="openEditTask(task)">编辑</button>
          <button class="btn small danger" :disabled="Boolean(busy)" @click="deleteTask(task)">删除</button>
        </span>
      </div>
    </div>

    <ManualTaskEditor
      v-if="showEditor"
      :task="editingTask"
      @close="closeEditor"
      @saved="handleTaskSaved"
      @deleted="handleTaskDeleted"
    />

    <div v-if="showBulkTag" class="modal-backdrop" @click.self="closeBulkTag">
      <div class="modal manual-bulk-modal">
        <h3>批量修改标签</h3>
        <p class="hint">将选中的 {{ selectedCount }} 条任务统一改为：</p>
        <label class="field">
          <span>新标签（必填，最多 20 字）</span>
          <input v-model="bulkTag" maxlength="20" :disabled="Boolean(busy)" @keyup.enter="applyBulkTag" />
        </label>
        <p v-if="bulkError" class="hint bad">{{ bulkError }}</p>
        <div class="modal-actions">
          <button class="btn" :disabled="Boolean(busy)" @click="closeBulkTag">取消</button>
          <button class="btn primary" :disabled="Boolean(busy)" @click="applyBulkTag">
            {{ busy ? "处理中…" : "应用标签" }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
