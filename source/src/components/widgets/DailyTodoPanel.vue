<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../../lib/api";
import {
  DEFAULT_TODO_COLOR,
  formatDateLabel,
  localDateKey,
  todoColor,
  todoColorSoft,
  validateTodoInput,
} from "../../lib/todo";

const props = defineProps({
  todos: { type: Array, default: () => [] },
  initialRange: { type: String, default: "today" },
});
const emit = defineEmits(["changed", "view-change"]);

const range = ref(props.initialRange === "recent" ? "recent" : "today");
const todayKey = ref(localDateKey());
const editing = ref(null);
const editForm = ref(null);
const titleInput = ref(null);
const pendingDeleteId = ref("");
const busy = ref("");
const message = ref("");
let clock = null;

function rowStyle(todo) {
  return {
    "--todo-color": todoColor(todo.color),
    "--todo-color-soft": todoColorSoft(todo.color),
  };
}

const recentFloorKey = computed(() => {
  const date = new Date(`${todayKey.value}T00:00:00`);
  date.setDate(date.getDate() - 14);
  return localDateKey(date);
});
const recentHorizonKey = computed(() => {
  const date = new Date(`${todayKey.value}T00:00:00`);
  date.setDate(date.getDate() + 7);
  return localDateKey(date);
});

const visibleTodos = computed(() => {
  const list = props.todos.filter((todo) => {
    if (range.value === "today") return todo.date === todayKey.value;
    if (todo.completed) return todo.date === todayKey.value;
    return String(todo.date || "") >= recentFloorKey.value && String(todo.date || "") <= recentHorizonKey.value;
  });
  return list.sort((left, right) => {
    const byDate = String(left.date || "").localeCompare(String(right.date || ""));
    if (byDate !== 0) return byDate;
    return String(left.createdAt || "").localeCompare(String(right.createdAt || ""));
  });
});

const groups = computed(() => {
  const map = new Map();
  for (const todo of visibleTodos.value) {
    if (!map.has(todo.date)) map.set(todo.date, []);
    map.get(todo.date).push(todo);
  }
  return [...map.entries()].map(([date, items]) => ({ date, items }));
});
const unfinishedCount = computed(() => visibleTodos.value.filter((todo) => !todo.completed).length);
const hasUnsaved = computed(() => Boolean(editForm.value));
defineExpose({ hasUnsaved });
const rangeLabel = computed(() => (range.value === "today" ? "今天" : "近期"));
const emptyText = computed(() =>
  props.todos.length === 0 ? "还没有待办" : `此范围（${rangeLabel.value}）没有待办`,
);

function setRange(next) {
  if (next !== "today" && next !== "recent") return;
  range.value = next;
  emit("view-change", { todoRange: next });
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

function openNewTodo() {
  if (busy.value) return;
  editing.value = null;
  editForm.value = { title: "", note: "", date: todayKey.value, color: DEFAULT_TODO_COLOR };
  pendingDeleteId.value = "";
  message.value = "";
  nextTick(() => titleInput.value?.focus());
}

function beginEdit(todo) {
  editing.value = todo;
  editForm.value = {
    title: todo.title || "",
    note: todo.note || "",
    date: todo.date || todayKey.value,
    color: todoColor(todo.color),
  };
  pendingDeleteId.value = "";
  message.value = "";
  nextTick(() => titleInput.value?.focus());
}

function cancelEdit() {
  editing.value = null;
  editForm.value = null;
  pendingDeleteId.value = "";
}

async function saveEdit() {
  if (busy.value || !editForm.value) return;
  const active = editing.value;
  const form = editForm.value;
  const creating = !active;
  const result = await run(creating ? "新增待办" : "保存待办", async () => {
    const payload = validateTodoInput({
      date: form.date,
      title: form.title,
      note: form.note,
      color: form.color,
      completed: active?.completed === true,
    });
    const response = creating ? await api.addTodo(payload) : await api.updateTodo(active.id, payload);
    if (!response?.ok) throw new Error(response?.error || "待办保存失败。");
    return response;
  });
  if (!result) return;
  cancelEdit();
  message.value = creating ? "待办已添加。" : "待办已更新。";
  emit("changed");
}

async function toggleTodo(todo) {
  if (busy.value) return;
  const result = await run("更新待办", async () => {
    const response = await api.updateTodo(todo.id, { completed: !todo.completed });
    if (!response?.ok) throw new Error(response?.error || "更新待办失败。");
    return response;
  });
  if (!result) return;
  emit("changed");
}

function askDelete(todo) {
  pendingDeleteId.value = todo.id;
}

async function deleteTodo(todo) {
  if (busy.value) return;
  const result = await run("删除待办", async () => {
    const response = await api.deleteTodo(todo.id);
    if (!response?.ok) throw new Error(response?.error || "删除失败。");
    return response;
  });
  if (!result) return;
  if (editing.value?.id === todo.id) cancelEdit();
  pendingDeleteId.value = "";
  message.value = "待办已删除。";
  emit("changed");
}

onMounted(() => {
  clock = setInterval(() => {
    const next = localDateKey();
    if (next === todayKey.value) return;
    todayKey.value = next;
  }, 60_000);
  window.addEventListener("keydown", onEditorKeydown);
});

function onEditorKeydown(event) {
  if (event.key === "Escape" && editForm.value) cancelEdit();
}

watch(
  () => props.initialRange,
  (next) => {
    if ((next === "today" || next === "recent") && next !== range.value) range.value = next;
  },
);

onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
  clock = null;
  window.removeEventListener("keydown", onEditorKeydown);
});
</script>

<template>
  <section class="daily-inner-block todo-panel">
    <div class="daily-section-head">
      <div>
        <p class="widget-eyebrow">TODO</p>
        <h3>待办</h3>
      </div>
      <div class="todo-head-actions">
        <div class="widget-segmented" role="group" aria-label="待办范围">
          <button type="button" :class="{ active: range === 'today' }" @click="setRange('today')">今天</button>
          <button type="button" :class="{ active: range === 'recent' }" @click="setRange('recent')">近期</button>
        </div>
        <button class="widget-small-btn primary" type="button" :disabled="Boolean(busy)" @click="openNewTodo">＋ 新增待办</button>
      </div>
    </div>
    <p class="widget-note">
      {{ range === "today" ? "今天未完成和今天已完成的事项。" : "今天前 14 天至后 7 天，以及今天已完成。" }}
      未完成 {{ unfinishedCount }} 项
    </p>

    <div v-if="editForm" class="todo-editor-backdrop">
      <form class="todo-editor" role="dialog" aria-modal="true" :aria-label="editing ? '编辑待办' : '新增待办'" @submit.prevent="saveEdit">
        <h4>{{ editing ? "编辑待办" : "新增待办" }}</h4>
        <input ref="titleInput" v-model="editForm.title" maxlength="120" placeholder="待办标题" :disabled="Boolean(busy)" />
        <div class="widget-form-row">
          <input v-model="editForm.date" type="date" :disabled="Boolean(busy)" aria-label="待办日期" />
          <input v-model="editForm.color" type="color" :disabled="Boolean(busy)" aria-label="待办颜色" />
        </div>
        <textarea v-model="editForm.note" rows="3" maxlength="2000" placeholder="备注（可选）" :disabled="Boolean(busy)"></textarea>
        <p v-if="message" class="widget-message bad" role="alert">{{ message }}</p>
        <div v-if="editing && pendingDeleteId === editing.id" class="todo-delete-confirm" role="alert">
          <span>确认删除此待办？</span>
          <button class="widget-small-btn danger" type="button" :disabled="Boolean(busy)" @click="deleteTodo(editing)">确认删除</button>
          <button class="widget-small-btn" type="button" :disabled="Boolean(busy)" @click="pendingDeleteId = ''">取消</button>
        </div>
        <div v-else class="todo-editor-actions">
          <button v-if="editing" class="widget-small-btn danger" type="button" :disabled="Boolean(busy)" @click="askDelete(editing)">删除</button>
          <span class="widget-spacer"></span>
          <button class="widget-small-btn" type="button" :disabled="Boolean(busy)" @click="cancelEdit">取消</button>
          <button class="widget-small-btn primary" type="submit" :disabled="Boolean(busy)">{{ busy ? "保存中…" : "保存" }}</button>
        </div>
      </form>
    </div>

    <p v-if="message && !editForm" class="widget-message">{{ message }}</p>

    <div class="todo-list">
      <div v-if="visibleTodos.length === 0" class="widget-empty todo-inline-empty">
        <strong>{{ emptyText }}</strong>
        <span v-if="props.todos.length > 0">切换“今天 / 近期”或到主界面查看。</span>
        <span v-else>添加一条待办开始规划。</span>
      </div>
      <div v-for="group in groups" :key="group.date" class="todo-group-widget">
      <header class="todo-group-widget-head">
        <strong>{{ group.date === todayKey ? "今天" : formatDateLabel(group.date) }}</strong>
        <span>{{ group.items.filter((todo) => !todo.completed).length }} 项未完成</span>
      </header>
      <div
        v-for="todo in group.items"
        :key="todo.id"
        class="todo-row-widget"
        :class="{ completed: todo.completed, overdue: !todo.completed && todo.date < todayKey }"
        :style="rowStyle(todo)"
      >
        <input
          type="checkbox"
          :checked="todo.completed"
          :disabled="Boolean(busy)"
          :aria-label="todo.completed ? '标记为未完成' : '标记为已完成'"
          @change="toggleTodo(todo)"
        />
        <button class="todo-row-widget-main" type="button" :title="todo.note || todo.title" @click="beginEdit(todo)">
          <strong>{{ todo.title }}</strong>
          <small v-if="todo.note">{{ todo.note }}</small>
        </button>
        <button class="widget-icon-btn small" type="button" title="编辑待办" @click="beginEdit(todo)">✎</button>
      </div>
      </div>
    </div>
    <p class="widget-footnote">只保存在本机 · 未完成 {{ unfinishedCount }} 项</p>
  </section>
</template>
