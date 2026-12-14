<script setup>
import { computed, ref, watch } from "vue";
import { api } from "../../lib/api";
import {
  addDays,
  buildRangeGantt,
  buildWeekGantt,
  formatDate,
  startOfWeek,
} from "../../lib/gantt-model.mjs";
import {
  buildManualTaskPayload,
  createEmptyManualTaskForm,
  readManualTaskTimes,
} from "../../lib/manual-task";

const props = defineProps({
  assignments: { type: Array, default: () => [] },
  manualTasks: { type: Array, default: () => [] },
  initialRange: { type: String, default: "week" },
});
const emit = defineEmits(["changed", "view-change"]);

const range = ref(props.initialRange === "range30" ? "range30" : "week");
const weekStart = ref(startOfWeek(new Date()));
const rangeStart = ref(new Date());
const showForm = ref(false);
const form = ref(createEmptyManualTaskForm());
const busy = ref(false);
const message = ref("");

const weekModel = computed(() =>
  buildWeekGantt({
    assignments: props.assignments,
    manualTasks: props.manualTasks,
    weekStart: weekStart.value,
  }),
);
const rangeModel = computed(() =>
  buildRangeGantt({
    assignments: props.assignments,
    manualTasks: props.manualTasks,
    rangeStart: rangeStart.value,
    days: 30,
  }),
);
const items = computed(() => {
  const tasks = range.value === "week" ? weekModel.value.tasks : rangeModel.value.tasks;
  return tasks
    .filter((task) => task.sourceId)
    .map((task) => ({
      ...task,
      statusLabel: task.custom_class === "gantt-manual"
        ? "学习任务"
        : task.custom_class === "gantt-completed"
          ? "已完成"
          : task.custom_class === "gantt-pending-review"
            ? "待批阅"
            : "未完成",
    }));
});
const rangeLabel = computed(() => {
  if (range.value === "week") {
    return `${formatDate(weekStart.value)} ~ ${formatDate(addDays(weekStart.value, 6))}`;
  }
  return `${formatDate(rangeModel.value.rangeStart)} ~ ${formatDate(addDays(rangeModel.value.rangeEnd, -1))}`;
});
const hasUnsaved = computed(() =>
  showForm.value
  && Boolean(
    String(form.value.tag || "").trim()
    || String(form.value.title || "").trim()
    || String(form.value.note || "").trim(),
  ),
);
defineExpose({ hasUnsaved });

function setRange(next) {
  if (next !== "week" && next !== "range30") return;
  range.value = next;
  emit("view-change", { timelineRange: next });
}

function move(offset) {
  if (range.value === "week") weekStart.value = addDays(weekStart.value, offset * 7);
  else rangeStart.value = addDays(rangeStart.value, offset * 30);
}

function openForm() {
  form.value = createEmptyManualTaskForm();
  message.value = "";
  showForm.value = true;
}

function closeForm() {
  if (!busy.value) showForm.value = false;
}

async function saveTask() {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  try {
    if (!form.value.tag.trim()) throw new Error("标签不能为空。");
    if (!form.value.title.trim()) throw new Error("任务名称不能为空。");
    const times = readManualTaskTimes("picker", form.value);
    const result = await api.addManualTask(buildManualTaskPayload(form.value, times));
    if (!result?.ok) throw new Error(result?.error || "任务保存失败。");
    showForm.value = false;
    message.value = "学习任务已新增。";
    emit("changed");
  } catch (error) {
    message.value = error?.message || String(error);
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.initialRange,
  (next) => {
    if ((next === "week" || next === "range30") && next !== range.value) range.value = next;
  },
);
</script>

<template>
  <section class="daily-inner-block timeline-panel">
    <div class="daily-section-head">
      <div>
        <p class="widget-eyebrow">TIMELINE</p>
        <h3>学习任务时间线</h3>
      </div>
      <div class="timeline-head-actions">
        <div class="widget-segmented" role="group" aria-label="时间线范围">
          <button type="button" :class="{ active: range === 'week' }" @click="setRange('week')">本周</button>
          <button type="button" :class="{ active: range === 'range30' }" @click="setRange('range30')">30天</button>
        </div>
        <button class="widget-small-btn primary" type="button" @click="openForm">＋ 学习任务</button>
      </div>
    </div>

    <div class="widget-subtoolbar">
      <button class="widget-small-btn" type="button" @click="move(-1)">上一{{ range === "week" ? "周" : "段" }}</button>
      <span class="widget-range-label">{{ rangeLabel }}</span>
      <button class="widget-small-btn" type="button" @click="move(1)">下一{{ range === "week" ? "周" : "段" }}</button>
    </div>

    <p v-if="message" class="widget-message">{{ message }}</p>

    <form v-if="showForm" class="widget-form daily-timeline-form" @submit.prevent="saveTask">
      <div class="widget-form-row">
        <input v-model="form.tag" maxlength="20" placeholder="标签（必填）" :disabled="busy" />
        <input v-model="form.title" maxlength="120" placeholder="任务名称（必填）" :disabled="busy" />
      </div>
      <div class="widget-form-row">
        <label>开始<input v-model="form.startPicker" type="datetime-local" :disabled="busy" /></label>
        <label>截止<input v-model="form.endPicker" type="datetime-local" :disabled="busy" /></label>
      </div>
      <textarea v-model="form.note" rows="2" maxlength="2000" placeholder="备注（可选）" :disabled="busy"></textarea>
      <div class="widget-form-actions">
        <button class="widget-small-btn" type="button" :disabled="busy" @click="closeForm">取消</button>
        <button class="widget-small-btn primary" type="submit" :disabled="busy">
          {{ busy ? "保存中…" : "保存任务" }}
        </button>
      </div>
    </form>

    <div class="timeline-list">
      <div v-if="items.length === 0" class="widget-empty timeline-inline-empty">
        <strong>{{ range === "week" ? "这一周没有可绘制任务" : "未来 30 天没有可绘制任务" }}</strong>
        <span>{{ range === "week" ? "只有同时有开始和截止时间的任务会显示。" : "可以切换上一段/下一段查看其他时间。" }}</span>
      </div>
      <div v-for="item in items" :key="item.sourceId" class="timeline-row">
        <span class="timeline-dot" :class="item.custom_class"></span>
        <div class="timeline-main">
          <strong :title="item.name">{{ item.name }}</strong>
          <small>{{ item.start }} → {{ item.end }}</small>
        </div>
        <span class="timeline-state">{{ item.statusLabel }}</span>
      </div>
    </div>
    <p class="widget-footnote">作业与自添学习任务 · 时间未知事项仍可在主界面查看</p>
  </section>
</template>
