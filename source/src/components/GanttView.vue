<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import {
  addDays,
  addMonths,
  buildHalfYearGantt,
  buildWeekGantt,
  formatDate,
  GANTT_STATUS_LEGEND,
  startOfHalfYear,
  startOfWeek,
  weekNumber,
} from "../lib/gantt-model.mjs";
import GanttChart from "./GanttChart.vue";
import ManualTaskEditor from "./ManualTaskEditor.vue";
import TodoCalendar from "./TodoCalendar.vue";
import HabitTodayPanel from "./HabitTodayPanel.vue";

const assignments = ref([]);
const manualTasks = ref([]);
const todos = ref([]);
const busy = ref("");
const message = ref("");
const weekStart = ref(startOfWeek(new Date()));
const halfYearStart = ref(startOfHalfYear(new Date()));
const showTaskModal = ref(false);
const editingTask = ref(null);
let unsubscribeData = null;

const legendItems = GANTT_STATUS_LEGEND;

const weekModel = computed(() =>
  buildWeekGantt({
    assignments: assignments.value,
    manualTasks: manualTasks.value,
    weekStart: weekStart.value,
  }),
);
const chartTasks = computed(() => weekModel.value.tasks);
const weekAssignments = computed(() => weekModel.value.weekAssignments);
const weekManualTasks = computed(() => weekModel.value.weekManualTasks);
const unknownAssignments = computed(() => weekModel.value.unknownAssignments);
const weekLabel = computed(
  () => `${formatDate(weekStart.value)} ~ ${formatDate(addDays(weekStart.value, 6))} · 第 ${weekNumber(weekStart.value)} 周`,
);
const weekRangeText = computed(() => `${formatDate(weekStart.value)} 至 ${formatDate(addDays(weekStart.value, 6))}`);

const longTermModel = computed(() =>
  buildHalfYearGantt({
    assignments: assignments.value,
    halfYearStart: halfYearStart.value,
  }),
);
const longTermAssignments = computed(() => longTermModel.value.longTermAssignments);
const longTermWindowAssignments = computed(() => longTermModel.value.windowAssignments);
const longTermChartTasks = computed(() => longTermModel.value.tasks);
const halfYearEnd = computed(() => longTermModel.value.halfYearEnd);
const halfYearLabel = computed(
  () => `${halfYearStart.value.getFullYear()}年${halfYearStart.value.getMonth() < 6 ? "上" : "下"}半年`,
);
const halfYearRangeText = computed(
  () => `${formatDate(halfYearStart.value)} 至 ${formatDate(addDays(halfYearEnd.value, -1))}`,
);

async function loadTodos() {
  todos.value = await api.listTodos();
}

async function loadAll() {
  const [assignmentItems, manualItems, todoItems] = await Promise.all([
    api.listVisibleAssignments(),
    api.listManualTasks(),
    api.listTodos(),
  ]);
  assignments.value = assignmentItems;
  manualTasks.value = manualItems;
  todos.value = todoItems;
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

function goWeek(offset) {
  weekStart.value = addDays(weekStart.value, offset * 7);
}

function goToday() {
  weekStart.value = startOfWeek(new Date());
}

function goHalfYear(offset) {
  halfYearStart.value = addMonths(halfYearStart.value, offset * 6);
}

function goCurrentHalfYear() {
  halfYearStart.value = startOfHalfYear(new Date());
}

function openNewTask() {
  editingTask.value = null;
  showTaskModal.value = true;
}

function openEditTask(task) {
  editingTask.value = task;
  showTaskModal.value = true;
}

async function handleTaskSaved({ action } = {}) {
  showTaskModal.value = false;
  editingTask.value = null;
  await loadAll();
  message.value = action === "updated" ? "手动任务已更新。" : "手动任务已新增，并显示在甘特图。";
}

async function handleTaskDeleted() {
  showTaskModal.value = false;
  editingTask.value = null;
  await loadAll();
  message.value = "手动任务已删除。";
}

function closeTaskModal() {
  showTaskModal.value = false;
  editingTask.value = null;
}

async function handleTaskClick(task) {
  const taskId = task?.sourceId || task?.id;
  const assignment = assignments.value.find((item) => item.id === taskId);
  if (assignment) {
    if (!assignment.detailUrl) {
      message.value = "这条作业缺少详情链接，请先同步。";
      return;
    }
    const result = await run("打开作业详情", () => api.openWorkDetail(assignment));
    if (result?.canceled) message.value = "已关闭详情窗口，未保存内容。";
    else if (result?.ok) message.value = "已在内置浏览器打开作业详情；不会自动答题或提交。";
    else if (result?.error) message.value = result.error;
    return;
  }
  const manual = manualTasks.value.find((item) => item.id === taskId);
  if (manual) openEditTask(manual);
}

onMounted(async () => {
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged(() => loadAll());
  }
  await loadAll();
});

onBeforeUnmount(() => {
  if (unsubscribeData) unsubscribeData();
  unsubscribeData = null;
});
</script>

<template>
  <section class="view">
    <header class="view-head">
      <h1>学习计划</h1>
      <div class="head-actions">
        <button class="btn primary" :disabled="Boolean(busy)" @click="openNewTask">新增学习任务</button>
      </div>
    </header>

    <p v-if="message" class="message">{{ message }}</p>

    <HabitTodayPanel />

    <div class="gantt-shell">
      <div class="gantt-module-head">
        <div>
          <h2>作业甘特图</h2>
          <p class="period-meta" aria-live="polite">
            {{ weekLabel }} · 作业 {{ weekAssignments.length }} · 手动任务 {{ weekManualTasks.length }}
          </p>
        </div>
        <div class="week-toolbar" role="group" aria-label="切换周">
          <button class="btn small" @click="goWeek(-1)">上一周</button>
          <button class="btn small" @click="goToday">本周</button>
          <button class="btn small" @click="goWeek(1)">下一周</button>
        </div>
      </div>
      <GanttChart v-if="chartTasks.length" :tasks="chartTasks" @task-click="handleTaskClick" />
      <div v-else class="gantt-empty">
        <strong :title="weekRangeText">这周暂无任务排期</strong>
        <p class="muted">有开始和截止时间的作业与学习任务会显示在这里。</p>
      </div>
      <div v-if="chartTasks.length" class="gantt-legend">
        <span v-for="item in legendItems" :key="item.key">
          <i class="legend-swatch" :class="item.swatch"></i>{{ item.label }}
        </span>
        <span class="gantt-period-note">时段 00–08 · 08–16 · 16–24</span>
      </div>
    </div>

    <div class="long-term-block">
      <div class="long-term-head">
        <div>
          <h2>长期任务</h2>
          <p class="period-meta" :title="halfYearRangeText" aria-live="polite">
            {{ halfYearLabel }} · 跨度超过一个自然月的作业 {{ longTermWindowAssignments.length }} 项
          </p>
        </div>
        <div class="long-term-actions" role="group" aria-label="切换半年">
          <button class="btn small" :disabled="Boolean(busy)" @click="goHalfYear(-1)">前半年</button>
          <button class="btn small" :disabled="Boolean(busy)" @click="goCurrentHalfYear">本半年</button>
          <button class="btn small" :disabled="Boolean(busy)" @click="goHalfYear(1)">后半年</button>
        </div>
      </div>
      <div class="long-term-shell">
        <GanttChart
          v-if="longTermWindowAssignments.length"
          mode="half-year"
          :tasks="longTermChartTasks"
          @task-click="handleTaskClick"
        />
        <div v-else class="gantt-empty">
          <p class="muted">{{ longTermAssignments.length ? "这半年暂无长期任务，可切换时段查看。" : "暂无长期任务" }}</p>
        </div>
      </div>
    </div>

    <TodoCalendar :todos="todos" @changed="loadTodos" />

    <div class="unknown-block">
      <h2>时间不完整的作业（{{ unknownAssignments.length }}）</h2>
      <div v-for="item in unknownAssignments" :key="item.id" class="unknown-row">
        <span class="status-pill">{{ item.status || "未知" }}</span>
        <span>{{ item.title }}</span>
        <span class="hint">{{ item.deadline ? `截止 ${item.deadline}` : "无截止时间" }}</span>
        <button v-if="item.detailUrl" class="btn small" :disabled="Boolean(busy)" @click="handleTaskClick({ id: item.id })">
          打开详情
        </button>
      </div>
    </div>

    <ManualTaskEditor
      v-if="showTaskModal"
      :task="editingTask"
      @close="closeTaskModal"
      @saved="handleTaskSaved"
      @deleted="handleTaskDeleted"
    />
  </section>
</template>
