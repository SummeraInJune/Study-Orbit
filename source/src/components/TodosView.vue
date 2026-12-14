<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import {
  filterTodos,
  formatDateLabel,
  groupTodosByDate,
  localDateKey,
  noteExcerpt,
  sortTodos,
  TODO_RANGE_OPTIONS,
  TODO_SORT_OPTIONS,
  todoColor,
  todoColorSoft,
} from "../lib/todo";
import TodoEditor from "./TodoEditor.vue";

const todos = ref([]);
const query = ref("");
const range = ref("all");
const sortDirection = ref("asc");
const busy = ref("");
const message = ref("");
const showEditor = ref(false);
const editingTodo = ref(null);
const todayKey = ref(localDateKey());
const editorDate = ref(todayKey.value);
let clock = null;
let unsubscribeData = null;

const filteredTodos = computed(() =>
  sortTodos(
    filterTodos(todos.value, { query: query.value, range: range.value, todayKey: todayKey.value }),
    sortDirection.value,
  ),
);
const groups = computed(() => groupTodosByDate(filteredTodos.value, sortDirection.value));
const unfinishedCount = computed(() => todos.value.filter((todo) => !todo.completed).length);

async function loadTodos() {
  todos.value = await api.listTodos();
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

function openNew() {
  editingTodo.value = null;
  editorDate.value = todayKey.value;
  showEditor.value = true;
}

function openEdit(todo) {
  editingTodo.value = todo;
  editorDate.value = todo.date;
  showEditor.value = true;
}

function closeEditor() {
  showEditor.value = false;
  editingTodo.value = null;
}

async function handleSaved({ action = "created", item = null } = {}) {
  closeEditor();
  await loadTodos();
  message.value = action === "updated" ? "待办已更新。" : "待办已新增。";
  if (item && !filteredTodos.value.some((todo) => todo.id === item.id)) {
    message.value += " 当前筛选未显示这条待办，可重置筛选查看。";
  }
}

async function handleDeleted() {
  closeEditor();
  await loadTodos();
  message.value = "待办已删除。";
}

async function toggleTodo(todo, checked) {
  const result = await run("更新待办", () => api.updateTodo(todo.id, { completed: checked }));
  if (!result) return;
  if (!result.ok) {
    message.value = result.error || "更新完成状态失败。";
    return;
  }
  await loadTodos();
  message.value = checked ? "待办已完成。" : "待办已重新打开。";
}

async function removeTodo(todo) {
  if (!window.confirm(`删除“${todo.title}”？只删除本地，不影响学习通。`)) return;
  const result = await run("删除待办", () => api.deleteTodo(todo.id));
  if (!result) return;
  if (!result.ok) {
    message.value = result.error || "删除失败。";
    return;
  }
  await loadTodos();
  message.value = "待办已删除。";
}

function resetFilters() {
  query.value = "";
  range.value = "all";
  sortDirection.value = "asc";
}

function rowStyle(todo) {
  return {
    "--todo-color": todoColor(todo.color),
    "--todo-color-soft": todoColorSoft(todo.color),
  };
}

onMounted(async () => {
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged(() => loadTodos());
  }
  await loadTodos();
  clock = setInterval(() => {
    todayKey.value = localDateKey();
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
  <section class="view todo-view">
    <header class="view-head">
      <div>
        <h1>待办</h1>
        <p class="muted">按天保存在本机，不进入甘特图，也不同步到学习通。</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" :disabled="Boolean(busy)" @click="openNew">新增待办</button>
      </div>
    </header>

    <p v-if="message" class="message">{{ message }}</p>

    <div class="todo-toolbar">
      <label class="field-inline todo-search-field">
        <span>搜索</span>
        <input v-model="query" type="search" placeholder="标题 / 备注" :disabled="Boolean(busy)" />
      </label>
      <label class="field-inline">
        <span>筛选</span>
        <select v-model="range" :disabled="Boolean(busy)">
          <option v-for="option in TODO_RANGE_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <label class="field-inline">
        <span>排序</span>
        <select v-model="sortDirection" :disabled="Boolean(busy)">
          <option v-for="option in TODO_SORT_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <button class="btn" :disabled="Boolean(busy)" @click="resetFilters">重置筛选</button>
    </div>

    <div class="todo-stats" role="status">
      <span>显示 {{ filteredTodos.length }} / {{ todos.length }} 条</span>
      <span>共 {{ unfinishedCount }} 条未完成</span>
    </div>

    <div v-if="todos.length === 0" class="table-shell todo-empty-shell">
      <div class="table-empty">
        <h2>还没有待办</h2>
        <p class="muted">记下今天要做的事。</p>
        <button class="btn primary" :disabled="Boolean(busy)" @click="openNew">添加第一条待办</button>
      </div>
    </div>

    <div v-else-if="filteredTodos.length === 0" class="table-shell todo-empty-shell">
      <div class="table-empty">
        <h2>没有符合筛选条件的待办</h2>
        <p class="muted">换个关键词或日期范围，或者重置筛选。</p>
        <button class="btn" :disabled="Boolean(busy)" @click="resetFilters">重置筛选</button>
      </div>
    </div>

    <div v-else class="todo-groups">
      <section v-for="group in groups" :key="group.dateKey" class="todo-group">
        <header class="todo-group-head">
          <strong>{{ formatDateLabel(group.dateKey) }}</strong>
          <span class="hint">未完成 {{ group.unfinished }} / 共 {{ group.total }}</span>
        </header>
        <div v-for="todo in group.items" :key="todo.id" class="todo-row" :class="{ completed: todo.completed }" :style="rowStyle(todo)">
          <label class="todo-check">
            <input
              type="checkbox"
              :checked="todo.completed"
              :disabled="Boolean(busy)"
              :aria-label="todo.completed ? '标记为未完成' : '标记为已完成'"
              @change="toggleTodo(todo, $event.target.checked)"
            />
          </label>
          <div class="todo-row-main">
            <strong :class="{ 'todo-completed-title': todo.completed }">{{ todo.title }}</strong>
            <p v-if="todo.note" class="todo-note">{{ noteExcerpt(todo.note, 100) }}</p>
          </div>
          <span class="todo-row-date">{{ todo.date }}</span>
          <span class="todo-row-actions">
            <button class="btn small" :disabled="Boolean(busy)" @click="openEdit(todo)">编辑</button>
            <button class="btn small danger" :disabled="Boolean(busy)" @click="removeTodo(todo)">删除</button>
          </span>
        </div>
      </section>
    </div>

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
