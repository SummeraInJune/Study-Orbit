<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import {
  buildMonthCalendar,
  formatDateLabel,
  localDateKey,
  parseLocalDateKey,
  shiftMonth,
  sortTodos,
  todoColor,
  todoColorSoft,
} from "../lib/todo";
import TodoDayPanel from "./TodoDayPanel.vue";
import TodoEditor from "./TodoEditor.vue";

const MAX_VISIBLE_TODOS = 3;

const props = defineProps({
  todos: { type: Array, default: () => [] },
});
const emit = defineEmits(["changed"]);

const todayKey = ref(localDateKey());
const today = new Date();
const cursor = ref({ year: today.getFullYear(), month: today.getMonth() + 1 });
const selectedDateKey = ref("");
const showDayPanel = ref(false);
const showEditor = ref(false);
const editingTodo = ref(null);
const editorDate = ref(todayKey.value);
const message = ref("");
let clock = null;

const calendar = computed(() => buildMonthCalendar(cursor.value.year, cursor.value.month, todayKey.value));
const todosByDate = computed(() => {
  const map = new Map();
  for (const todo of sortTodos(props.todos, "asc")) {
    if (!map.has(todo.date)) map.set(todo.date, []);
    map.get(todo.date).push(todo);
  }
  return map;
});
const selectedTodos = computed(() => todosByDate.value.get(selectedDateKey.value) || []);

function todosForCell(cell) {
  return todosByDate.value.get(cell.dateKey) || [];
}

function visibleTodos(cell) {
  return todosForCell(cell).slice(0, MAX_VISIBLE_TODOS);
}

function extraCount(cell) {
  return Math.max(0, todosForCell(cell).length - MAX_VISIBLE_TODOS);
}

function dayAria(cell) {
  const count = todosForCell(cell).length;
  return `${formatDateLabel(cell.dateKey)}，${count ? `${count} 条待办` : "无待办"}`;
}

function chipStyle(todo) {
  return {
    "--todo-color": todoColor(todo.color),
    "--todo-color-soft": todoColorSoft(todo.color),
  };
}

function closeDayPanel() {
  showDayPanel.value = false;
}

function closeEditor() {
  showEditor.value = false;
  editingTodo.value = null;
}

function moveMonth(offset) {
  cursor.value = shiftMonth(cursor.value.year, cursor.value.month, offset);
  selectedDateKey.value = "";
  showDayPanel.value = false;
  message.value = "";
}

function goToday() {
  const now = new Date();
  cursor.value = { year: now.getFullYear(), month: now.getMonth() + 1 };
  todayKey.value = localDateKey(now);
  selectedDateKey.value = "";
  showDayPanel.value = false;
  message.value = "";
}

function openDay(cell) {
  const parsed = parseLocalDateKey(cell.dateKey);
  if (parsed) cursor.value = { year: parsed.year, month: parsed.month };
  selectedDateKey.value = cell.dateKey;
  showEditor.value = false;
  editingTodo.value = null;
  showDayPanel.value = true;
  message.value = "";
}

function openToday() {
  const now = new Date();
  todayKey.value = localDateKey(now);
  cursor.value = { year: now.getFullYear(), month: now.getMonth() + 1 };
  selectedDateKey.value = todayKey.value;
  showDayPanel.value = true;
  showEditor.value = false;
  editingTodo.value = null;
  message.value = "";
}

function editTodo(todo) {
  selectedDateKey.value = todo.date;
  showDayPanel.value = false;
  editingTodo.value = todo;
  editorDate.value = todo.date;
  showEditor.value = true;
  message.value = "";
}

function startAdd(dateKey) {
  showDayPanel.value = false;
  editingTodo.value = null;
  editorDate.value = dateKey;
  showEditor.value = true;
  message.value = "";
}

function handleSaved({ action = "created", item = null } = {}) {
  closeEditor();
  showDayPanel.value = false;
  message.value = action === "updated" ? "待办已更新。" : "待办已新增。";
  if (item?.date && !item.date.startsWith(`${cursor.value.year}-${String(cursor.value.month).padStart(2, "0")}`)) {
    message.value += ` 已保存到 ${item.date}，当前月历不跳转。`;
  }
  emit("changed");
}

function handleDeleted() {
  closeEditor();
  showDayPanel.value = false;
  message.value = "待办已删除。";
  emit("changed");
}

function handleDayChanged(payload = {}) {
  message.value = payload?.message || "待办已更新。";
  emit("changed");
}

onMounted(() => {
  clock = setInterval(() => {
    todayKey.value = localDateKey();
  }, 60_000);
});

onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
  clock = null;
});
</script>

<template>
  <section class="todo-calendar-block">
    <header class="todo-calendar-head">
      <div>
        <p class="eyebrow">TODO</p>
        <h2>待办日历</h2>
        <p class="hint">按本地日期保存的单日待办；点击日期查看或新增，不进入作业甘特图，也不同步到学习通。</p>
      </div>
      <div class="todo-calendar-actions">
        <button class="btn small" @click="moveMonth(-1)">上一月</button>
        <button class="btn small" @click="goToday">本月</button>
        <button class="btn small" @click="moveMonth(1)">下一月</button>
        <button class="btn primary" @click="openToday">新增待办</button>
      </div>
    </header>

    <div class="todo-calendar-meta">
      <strong>{{ calendar.label }}</strong>
      <span class="hint">今天 {{ todayKey }}</span>
    </div>

    <div class="todo-weekdays" aria-hidden="true">
      <span v-for="weekday in calendar.weekdays" :key="weekday">{{ weekday }}</span>
    </div>

    <div class="todo-grid">
      <div
        v-for="cell in calendar.cells"
        :key="cell.dateKey"
        class="todo-day-cell"
        :class="{
          outside: !cell.inCurrentMonth,
          today: cell.isToday,
          selected: cell.dateKey === selectedDateKey,
        }"
        role="button"
        tabindex="0"
        :aria-label="dayAria(cell)"
        @click="openDay(cell)"
        @keydown.enter.prevent="openDay(cell)"
        @keydown.space.prevent="openDay(cell)"
      >
        <div class="todo-day-top">
          <span class="todo-day-number">{{ cell.day }}</span>
          <span v-if="todosForCell(cell).length" class="todo-day-count">{{ todosForCell(cell).length }}</span>
        </div>
        <div class="todo-day-items">
          <button
            v-for="todo in visibleTodos(cell)"
            :key="todo.id"
            type="button"
            class="todo-chip"
            :class="{ completed: todo.completed }"
            :style="chipStyle(todo)"
            :title="todo.title"
            @click.stop="editTodo(todo)"
          >
            {{ todo.title }}
          </button>
          <span v-if="extraCount(cell)" class="todo-more">另有 {{ extraCount(cell) }} 项</span>
        </div>
      </div>
    </div>

    <p v-if="message" class="message todo-calendar-message">{{ message }}</p>

    <TodoDayPanel
      v-if="showDayPanel"
      :date-key="selectedDateKey"
      :todos="selectedTodos"
      @close="closeDayPanel"
      @add="startAdd"
      @edit="editTodo"
      @changed="handleDayChanged"
    />
    <TodoEditor
      v-if="showEditor"
      :todo="editingTodo"
      :date="editorDate"
      @close="closeEditor"
      @saved="handleSaved"
      @deleted="handleDeleted"
    />
  </section>
</template>
