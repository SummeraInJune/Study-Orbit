<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Gantt from "frappe-gantt";
import "../frappe-gantt.css";
import { buildGanttOptions, ganttColumnWidth } from "../lib/gantt-view-config";

const props = defineProps({
  tasks: { type: Array, default: () => [] },
  mode: { type: String, default: "week" },
});
const emit = defineEmits(["task-click"]);
const host = ref(null);
let chart = null;
let lastSignature = "";
let lastWidth = 0;
let rafId = 0;

function parseTaskDate(value) {
  const date = new Date(String(value || "").replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

// frappe-gantt counts task duration in whole days. With an 8h step that turns
// a one-hour task into a 24h-wide bar, so restore the exact time width.
// This depends on frappe-gantt 1.2.2 internals and stays inside this adapter.
function applyExactWidths(targetChart) {
  const { column_width: columnWidth, step, unit } = targetChart.config;
  if (unit !== "hour" || !columnWidth) return;
  for (const bar of targetChart.bars) {
    if (!bar?.$bar || !bar.task) continue;
    const start = parseTaskDate(bar.task.start);
    const end = parseTaskDate(bar.task.end);
    if (!start || !end || end <= start) continue;
    const duration = (end - start) / 3600000 / step;
    bar.duration = duration;
    bar.width = columnWidth * duration;
    bar.$bar.setAttribute("width", bar.width);
    if (bar.$bar_progress) {
      const progressWidth = bar.calculate_progress_width();
      bar.progress_width = progressWidth;
      bar.$bar_progress.setAttribute("width", progressWidth);
    }
    if (bar.$date_highlight) bar.$date_highlight.style.width = `${bar.width}px`;
    bar.update_label_position();
  }
}

function taskSignature(tasks) {
  return tasks
    .map((task) =>
      [task.id, task.sourceId, task.name, task.start, task.end, task.progress, task.custom_class, task.isLongTerm ? 1 : 0].join("\u0001"),
    )
    .join("\u0002");
}

function destroy() {
  if (host.value) host.value.innerHTML = "";
  chart = null;
}

function render({ force = false } = {}) {
  if (!host.value) return;
  const width = Math.round(host.value.clientWidth || 900);
  const signature = `${props.mode}\u0003${taskSignature(props.tasks)}`;
  if (!force && signature === lastSignature && Math.abs(width - lastWidth) < 1) return;

  destroy();
  if (!props.tasks.length) {
    lastSignature = signature;
    lastWidth = width;
    return;
  }

  const columnWidth = ganttColumnWidth(props.mode, width);
  try {
    chart = new Gantt(
      host.value,
      props.tasks,
      buildGanttOptions({
        mode: props.mode,
        columnWidth,
        onTaskClick: (task) =>
          emit("task-click", task?.sourceId ? { ...task, id: task.sourceId } : task),
      }),
    );
  } catch (error) {
    lastSignature = "";
    console.error("甘特图渲染失败", error);
    return;
  }

  for (const bar of chart.bars) {
    if (bar?.task?.isLongTerm && bar.group) bar.group.classList.add("gantt-long-term");
  }
  // frappe marks one upper-text as "current" and makes it sticky. With the 8h
  // view that can land on an invisible placeholder, whose sticky background
  // then covers the first date. The lower current-date highlight and the
  // vertical line already convey "now", so drop the duplicate sticky label.
  for (const node of host.value.querySelectorAll(".upper-text.current-upper")) {
    node.classList.remove("current-upper");
  }
  if (props.mode !== "half-year") applyExactWidths(chart);
  lastSignature = signature;
  lastWidth = width;
}

function scheduleRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    render();
  });
}

const resizeObserver =
  typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => scheduleRender()) : null;

watch(
  () => [props.tasks, props.mode],
  async () => {
    await nextTick();
    render();
  },
);

onMounted(async () => {
  await nextTick();
  render({ force: true });
  if (resizeObserver && host.value) resizeObserver.observe(host.value);
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
  if (resizeObserver) resizeObserver.disconnect();
  destroy();
});
</script>

<template>
  <div ref="host" class="gantt-host"></div>
</template>
