<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../lib/api";
import {
  createTodoForm,
  TODO_COLOR_PRESETS,
  TODO_NOTE_MAX,
  TODO_TITLE_MAX,
  todoToForm,
  validateTodoInput,
} from "../lib/todo";

const props = defineProps({
  todo: { type: Object, default: null },
  date: { type: String, default: "" },
});
const emit = defineEmits(["close", "saved", "deleted"]);

const isEditing = computed(() => Boolean(props.todo?.id));
const form = ref(props.todo ? todoToForm(props.todo) : createTodoForm(props.date));
const error = ref("");
const busy = ref(false);

function resetForm() {
  form.value = props.todo ? todoToForm(props.todo) : createTodoForm(props.date);
  error.value = "";
}

watch(
  () => [props.todo, props.date],
  () => resetForm(),
);

function close() {
  if (!busy.value) emit("close");
}

function onKeydown(event) {
  if (event.key === "Escape" && !busy.value) emit("close");
}

async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const payload = validateTodoInput(form.value);
    const result = isEditing.value
      ? await api.updateTodo(props.todo.id, payload)
      : await api.addTodo(payload);
    if (!result?.ok) throw new Error(result?.error || "待办保存失败。");
    emit("saved", { action: isEditing.value ? "updated" : "created", item: result.item });
  } catch (saveError) {
    error.value = saveError?.message || String(saveError);
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (busy.value || !isEditing.value) return;
  if (!window.confirm("删除这条待办？只删除本地，不影响学习通。")) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api.deleteTodo(props.todo.id);
    if (!result?.ok) throw new Error(result?.error || "删除失败。");
    emit("deleted", { item: props.todo });
  } catch (deleteError) {
    error.value = deleteError?.message || String(deleteError);
  } finally {
    busy.value = false;
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="modal-backdrop" @click.self="close">
    <div class="modal task-modal todo-editor-modal">
      <h3>{{ isEditing ? "编辑待办" : "新增待办" }}</h3>
      <p class="hint">待办只保存在本机，不进入作业甘特图，也不会同步到学习通。</p>
      <div class="task-form">
        <label class="field">
          <span>标题（必填，最多 {{ TODO_TITLE_MAX }} 字）</span>
          <input v-model="form.title" :maxlength="TODO_TITLE_MAX" :disabled="busy" autofocus />
        </label>
        <label class="field">
          <span>备注（可选，最多 {{ TODO_NOTE_MAX }} 字）</span>
          <textarea v-model="form.note" rows="4" :maxlength="TODO_NOTE_MAX" :disabled="busy"></textarea>
        </label>
        <label class="field">
          <span>日期</span>
          <input v-model="form.date" type="date" :disabled="busy" />
        </label>
        <label class="field">
          <span>颜色</span>
          <div class="todo-color-field">
            <input v-model="form.color" type="color" :disabled="busy" />
            <span class="hint">{{ form.color }}</span>
          </div>
        </label>
        <div class="todo-color-presets" aria-label="待办颜色预设">
          <button
            v-for="color in TODO_COLOR_PRESETS"
            :key="color"
            type="button"
            class="todo-color-preset"
            :class="{ active: form.color.toLowerCase() === color }"
            :style="{ background: color }"
            :title="color"
            :aria-label="`使用颜色 ${color}`"
            :disabled="busy"
            @click="form.color = color"
          ></button>
        </div>
        <label v-if="isEditing" class="check todo-completed-check">
          <input v-model="form.completed" type="checkbox" :disabled="busy" />
          已完成
        </label>
        <p v-if="error" class="hint bad">{{ error }}</p>
      </div>
      <div class="modal-actions">
        <button v-if="isEditing" class="btn danger" :disabled="busy" @click="remove">删除</button>
        <span class="spacer"></span>
        <button class="btn" :disabled="busy" @click="close">取消</button>
        <button class="btn primary" :disabled="busy" @click="save">
          {{ busy ? "处理中…" : isEditing ? "保存修改" : "添加待办" }}
        </button>
      </div>
    </div>
  </div>
</template>
