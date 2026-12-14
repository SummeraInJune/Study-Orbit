<script setup>
import { computed, ref, watch } from "vue";
import { api } from "../lib/api";
import {
  buildManualTaskPayload,
  createEmptyManualTaskForm,
  manualTaskToForm,
  readManualTaskTimes,
} from "../lib/manual-task";

const props = defineProps({
  task: { type: Object, default: null },
});
const emit = defineEmits(["close", "saved", "deleted"]);

const isEditing = computed(() => Boolean(props.task?.id));
const form = ref(props.task ? manualTaskToForm(props.task) : createEmptyManualTaskForm());
const timeMode = ref("picker");
const error = ref("");
const busy = ref(false);

watch(
  () => props.task,
  (task) => {
    form.value = task ? manualTaskToForm(task) : createEmptyManualTaskForm();
    timeMode.value = "picker";
    error.value = "";
  },
);

function close() {
  if (!busy.value) emit("close");
}

async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const times = readManualTaskTimes(timeMode.value, form.value);
    const payload = buildManualTaskPayload(form.value, times);
    const result = isEditing.value
      ? await api.updateManualTask(props.task.id, payload)
      : await api.addManualTask(payload);
    if (!result?.ok) throw new Error(result?.error || "任务保存失败。");
    emit("saved", { action: isEditing.value ? "updated" : "created", item: result.item });
  } catch (saveError) {
    error.value = saveError?.message || String(saveError);
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (busy.value || !isEditing.value) return;
  if (!window.confirm("删除这条手动学习任务？只删除本地，不影响学习通。")) return;
  busy.value = true;
  error.value = "";
  try {
    const result = await api.deleteManualTask(props.task.id);
    if (!result?.ok) throw new Error(result?.error || "删除失败。");
    emit("deleted", { item: props.task });
  } catch (deleteError) {
    error.value = deleteError?.message || String(deleteError);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="close">
    <div class="modal task-modal">
      <h3>{{ isEditing ? "编辑学习任务" : "新增学习任务" }}</h3>
      <div class="task-form">
        <label class="field">
          <span>标签（必填，最多 20 字）</span>
          <input v-model="form.tag" maxlength="20" :disabled="busy" />
        </label>
        <label class="field">
          <span>任务名称（必填）</span>
          <input v-model="form.title" maxlength="120" :disabled="busy" />
        </label>
        <label class="field">
          <span>时间输入方式</span>
          <select v-model="timeMode" :disabled="busy">
            <option value="picker">日期时间选择器</option>
            <option value="manual">手动输入 YYYY-MM-DD HH:mm</option>
          </select>
        </label>
        <template v-if="timeMode === 'picker'">
          <label class="field">
            <span>开始时间</span>
            <input v-model="form.startPicker" type="datetime-local" :disabled="busy" />
          </label>
          <label class="field">
            <span>截止时间</span>
            <input v-model="form.endPicker" type="datetime-local" :disabled="busy" />
          </label>
        </template>
        <template v-else>
          <label class="field">
            <span>开始时间</span>
            <input v-model="form.startText" placeholder="2026-11-12 09:00" :disabled="busy" />
          </label>
          <label class="field">
            <span>截止时间</span>
            <input v-model="form.endText" placeholder="2026-11-12 10:00" :disabled="busy" />
          </label>
        </template>
        <label class="field">
          <span>备注（可选，最多 2000 字）</span>
          <textarea v-model="form.note" rows="3" maxlength="2000" :disabled="busy"></textarea>
        </label>
        <p v-if="error" class="hint bad">{{ error }}</p>
      </div>
      <div class="modal-actions">
        <button v-if="isEditing" class="btn danger" :disabled="busy" @click="remove">删除</button>
        <span class="spacer"></span>
        <button class="btn" :disabled="busy" @click="close">取消</button>
        <button class="btn primary" :disabled="busy" @click="save">
          {{ busy ? "处理中…" : isEditing ? "保存修改" : "添加任务" }}
        </button>
      </div>
    </div>
  </div>
</template>
