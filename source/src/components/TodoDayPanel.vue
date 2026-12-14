<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import { formatDateLabel, noteExcerpt, todoColor, todoColorSoft } from "../lib/todo";

const props = defineProps({
  dateKey: { type: String, required: true },
  todos: { type: Array, default: () => [] },
});
const emit = defineEmits(["close", "add", "edit", "changed"]);

const busy = ref("");
const error = ref("");

function close() {
  if (!busy.value) emit("close");
}

function editTodo(todo) {
  emit("edit", todo);
}

function addTodo() {
  emit("add", props.dateKey);
}

function itemStyle(todo) {
  return {
    "--todo-color": todoColor(todo.color),
    "--todo-color-soft": todoColorSoft(todo.color),
  };
}

function onKeydown(event) {
  if (event.key === "Escape" && !busy.value) emit("close");
}

async function toggle(todo, checked) {
  if (busy.value) return;
  busy.value = `toggle:${todo.id}`;
  error.value = "";
  try {
    const result = await api.updateTodo(todo.id, { completed: checked });
    if (!result?.ok) throw new Error(result?.error || "更新完成状态失败。");
    emit("changed", { message: checked ? "待办已完成。" : "待办已重新打开。" });
  } catch (toggleError) {
    error.value = toggleError?.message || String(toggleError);
  } finally {
    busy.value = "";
  }
}

async function remove(todo) {
  if (busy.value) return;
  if (!window.confirm(`删除“${todo.title}”？只删除本地，不影响学习通。`)) return;
  busy.value = `delete:${todo.id}`;
  error.value = "";
  try {
    const result = await api.deleteTodo(todo.id);
    if (!result?.ok) throw new Error(result?.error || "删除失败。");
    emit("changed", { message: "待办已删除。" });
  } catch (deleteError) {
    error.value = deleteError?.message || String(deleteError);
  } finally {
    busy.value = "";
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="modal-backdrop" @click.self="close">
    <div class="modal todo-day-modal">
      <header class="todo-day-head">
        <div>
          <p class="eyebrow">DAY TODOS</p>
          <h3>{{ formatDateLabel(dateKey) }}</h3>
          <p class="hint">未完成 {{ todos.filter((todo) => !todo.completed).length }} / 共 {{ todos.length }} 条</p>
        </div>
        <button class="btn small" :disabled="Boolean(busy)" @click="close">关闭</button>
      </header>

      <div class="todo-day-list">
        <p v-if="todos.length === 0" class="todo-inline-empty">这一天还没有待办，可以先创建第一条。</p>
        <div v-for="todo in todos" :key="todo.id" class="todo-day-item" :class="{ completed: todo.completed }" :style="itemStyle(todo)">
          <input
            type="checkbox"
            :checked="todo.completed"
            :disabled="Boolean(busy)"
            :aria-label="todo.completed ? '标记为未完成' : '标记为已完成'"
            @change="toggle(todo, $event.target.checked)"
          />
          <div class="todo-day-item-main">
            <strong>{{ todo.title }}</strong>
            <p v-if="todo.note" class="todo-note">{{ noteExcerpt(todo.note, 120) }}</p>
          </div>
          <div class="todo-day-item-actions">
            <button class="btn small" :disabled="Boolean(busy)" @click="editTodo(todo)">编辑</button>
            <button class="btn small danger" :disabled="Boolean(busy)" @click="remove(todo)">删除</button>
          </div>
        </div>
      </div>

      <p v-if="error" class="hint bad">{{ error }}</p>

      <div class="modal-actions">
        <button class="btn primary" :disabled="Boolean(busy)" @click="addTodo">新增待办</button>
        <span class="spacer"></span>
        <button class="btn" :disabled="Boolean(busy)" @click="close">关闭</button>
      </div>
    </div>
  </div>
</template>
