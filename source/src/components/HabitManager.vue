<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";
import { localDateKey, habitProgress } from "../lib/habits.mjs";

const emit = defineEmits(["close", "changed"]);
const habits = ref([]);
const checkins = ref([]);
const archived = ref(false);
const editing = ref(null);
const title = ref("");
const note = ref("");
const frequency = ref("daily");
const weekdays = ref([1, 3, 5]);
const startDate = ref(localDateKey());
const error = ref("");
const busy = ref(false);
const selected = ref(null);
const historyOffset = ref(0);
const progressCheckins = ref([]);
const today = localDateKey();
const visibleHabits = computed(() => habits.value.filter((item) =>
  Boolean(item.archivedFromDate && item.archivedFromDate <= today) === archived.value,
));
const selectedHabit = computed(() => habits.value.find((item) => item.id === selected.value) || null);
const selectedProgress = computed(() => selectedHabit.value ? habitProgress(selectedHabit.value, progressCheckins.value, today) : null);
const dayNames = ["一", "二", "三", "四", "五", "六", "日"];
let unsubscribe = null;

async function load() {
  habits.value = await api.listHabits();
  if (selected.value) await loadSelectedHistory();
}
function shiftDate(value, amount) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return localDateKey(date);
}
function historyStart(end = today) { return shiftDate(end, -365); }
async function loadSelectedHistory() {
  if (!selected.value) return;
  const end = shiftDate(today, -365 * historyOffset.value);
  const [history, recent] = await Promise.all([
    api.listHabitHistory(selected.value, historyStart(end), end),
    api.listHabitHistory(selected.value, historyStart(), today),
  ]);
  checkins.value = history;
  progressCheckins.value = recent;
}
function beginCreate() {
  editing.value = null; title.value = ""; note.value = ""; frequency.value = "daily";
  weekdays.value = [1, 3, 5]; startDate.value = today; error.value = "";
}
function beginEdit(item) {
  editing.value = item; title.value = item.title; note.value = item.note || "";
  const rule = item.scheduleVersions.at(-1);
  frequency.value = rule.frequency; weekdays.value = [...rule.weekdays]; startDate.value = today; error.value = "";
}
async function save() {
  error.value = "";
  const schedule = { frequency: frequency.value, weekdays: frequency.value === "weekly" ? weekdays.value : [] };
  if (frequency.value === "weekly" && !weekdays.value.length) { error.value = "每周至少选择一天。"; return; }
  busy.value = true;
  try {
    const result = editing.value
      ? await api.updateHabit(editing.value.id, { title: title.value, note: note.value, schedule })
      : await api.addHabit({ title: title.value, note: note.value, startDate: startDate.value, schedule });
    if (!result?.ok) throw new Error(result?.error || "保存失败");
    editing.value = null; title.value = ""; note.value = "";
    await load(); emit("changed");
  } catch (err) { error.value = err?.message || "保存失败"; }
  finally { busy.value = false; }
}
async function setArchived(item, value) {
  const result = await api.updateHabit(item.id, { archived: value });
  if (result?.ok) { await load(); emit("changed"); }
  else error.value = result?.error || "更新失败";
}
async function showHistory(item) {
  selected.value = item.id;
  historyOffset.value = 0;
  await loadSelectedHistory();
}
async function moveHistory(amount) {
  historyOffset.value = Math.max(0, historyOffset.value + amount);
  await loadSelectedHistory();
}
function keydown(event) { if (event.key === "Escape") emit("close"); }
onMounted(() => {
  load();
  window.addEventListener("keydown", keydown);
  unsubscribe = api.onDataChanged?.((payload) => { if (payload?.kind === "habits") load(); });
});
onBeforeUnmount(() => { window.removeEventListener("keydown", keydown); unsubscribe?.(); });
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <section class="modal habit-manager" role="dialog" aria-modal="true" aria-labelledby="habit-manager-title">
      <header class="habit-manager-head">
        <div><h3 id="habit-manager-title">习惯养成器</h3><p class="muted">重复日程按本地日期计算，修改后从次日生效。</p></div>
        <button class="btn small" type="button" @click="emit('close')">关闭</button>
      </header>
      <div class="habit-tabs">
        <button class="btn small" :aria-pressed="!archived" @click="archived = false">进行中</button>
        <button class="btn small" :aria-pressed="archived" @click="archived = true">已归档</button>
      </div>
      <form class="habit-form" @submit.prevent="save">
        <label>名称<input v-model="title" maxlength="80" required placeholder="例如：阅读 20 分钟" /></label>
        <label>备注<textarea v-model="note" maxlength="500" rows="2" placeholder="可选" /></label>
        <fieldset><legend>重复日程</legend>
          <label><input v-model="frequency" type="radio" value="daily" /> 每天</label>
          <label><input v-model="frequency" type="radio" value="weekly" /> 每周选定星期</label>
          <div v-if="frequency === 'weekly'" class="habit-weekdays">
            <label v-for="(day, index) in dayNames" :key="day"><input v-model="weekdays" type="checkbox" :value="index + 1" /> 周{{ day }}</label>
          </div>
        </fieldset>
        <label v-if="!editing">开始日期<input v-model="startDate" type="date" :min="today" required /></label>
        <p v-if="error" class="message bad" role="alert">{{ error }}</p>
        <div class="modal-actions"><button v-if="editing" class="btn" type="button" @click="beginCreate">取消编辑</button>
          <button class="btn primary" type="submit" :disabled="busy">{{ editing ? "保存修改" : "保存习惯" }}</button></div>
      </form>
      <div class="habit-list">
        <div v-for="item in visibleHabits" :key="item.id" class="habit-row">
          <div><strong>{{ item.title }}</strong><small>{{ item.note || "无备注" }} · {{ item.scheduleVersions.at(-1).frequency === "daily" ? "每天" : `每周${item.scheduleVersions.at(-1).weekdays.map((day) => dayNames[day - 1]).join("、")}` }}</small></div>
          <div class="habit-row-actions">
            <button class="btn small" @click="beginEdit(item)">编辑</button>
            <button class="btn small" @click="showHistory(item)">历史</button>
            <button class="btn small" @click="setArchived(item, !archived)">{{ archived ? "恢复" : "归档" }}</button>
          </div>
        </div>
        <p v-if="!visibleHabits.length" class="muted">暂无{{ archived ? "已归档" : "进行中" }}习惯。</p>
      </div>
      <section v-if="selectedHabit" class="habit-history"><header class="habit-manager-head">
          <h4>{{ selectedHabit.title }} · 历史记录</h4>
          <div class="habit-row-actions">
            <button class="btn small" :disabled="historyOffset >= 20" @click="moveHistory(1)">更早</button>
            <button class="btn small" :disabled="historyOffset === 0" @click="moveHistory(-1)">最近一年</button>
          </div>
        </header>
        <p v-if="selectedProgress">
          当前连续 {{ selectedProgress.streak }} 天 · 近 30 天 {{ selectedProgress.planned ? `${selectedProgress.completed}/${selectedProgress.planned}（${selectedProgress.rate}%）` : "暂无已结束计划日" }}
        </p>
        <p>{{ checkins.filter((item) => item.habitId === selected).map((item) => item.date).join("、") || "暂无完成记录" }}</p>
      </section>
    </section>
  </div>
</template>
