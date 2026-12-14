<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { api } from "../lib/api";
import { localDateKey, habitScheduledOn } from "../lib/habits.mjs";
import HabitManager from "./HabitManager.vue";

const habits = ref([]);
const checkins = ref([]);
const loading = ref(false);
const error = ref("");
const managerOpen = ref(false);
const nowTs = ref(Date.now());
const today = computed(() => localDateKey(new Date(nowTs.value)));
const todaysHabits = computed(() => habits.value.filter((item) => habitScheduledOn(item, today.value)));
const completed = computed(() => new Set(checkins.value.filter((item) => item.date === today.value).map((item) => item.habitId)));
let unsubscribe = null;
let request = 0;
let clock = null;
function openManager() { managerOpen.value = true; }

async function load() {
  const sequence = ++request;
  loading.value = true;
  try {
    const all = await api.listHabits();
    const histories = await Promise.all(all.map((habit) => api.listHabitHistory(habit.id, today.value, today.value)));
    if (sequence !== request) return;
    habits.value = all;
    checkins.value = histories.flat();
    error.value = "";
  } catch (err) { if (sequence === request) error.value = err?.message || "读取习惯失败"; }
  finally { if (sequence === request) loading.value = false; }
}
async function toggle(item) {
  const result = await api.setHabitCheckin(item.id, today.value, !completed.value.has(item.id));
  if (!result?.ok) { error.value = result?.error || "打卡失败"; return; }
  await load();
}
onMounted(() => {
  load();
  clock = setInterval(() => { nowTs.value = Date.now(); }, 30_000);
  window.addEventListener("habits:open-manager", openManager);
  unsubscribe = api.onDataChanged?.((payload) => { if (payload?.kind === "habits") load(); });
});
watch(today, () => load());
onBeforeUnmount(() => {
  unsubscribe?.();
  if (clock) clearInterval(clock);
  window.removeEventListener("habits:open-manager", openManager);
});
</script>

<template>
  <section class="habit-today-card" aria-labelledby="habit-today-title">
    <header><div><h2 id="habit-today-title">今日打卡</h2><p class="muted">已完成 {{ completed.size }} / {{ todaysHabits.length }} 项</p></div>
      <div class="habit-row-actions"><button class="btn small" @click="managerOpen = true">习惯管理</button><button class="btn small primary" @click="managerOpen = true">新增习惯</button></div>
    </header>
    <p v-if="loading" class="muted">正在读取习惯…</p>
    <p v-else-if="error" class="message bad" role="alert">{{ error }} <button class="btn small" @click="load">重试</button></p>
    <p v-else-if="!todaysHabits.length" class="muted">今天还没有安排打卡的习惯，可创建习惯。</p>
    <ul v-else class="habit-today-list">
      <li v-for="item in todaysHabits" :key="item.id">
        <button class="habit-check" :aria-pressed="completed.has(item.id)" @click="toggle(item)">
          <span aria-hidden="true">{{ completed.has(item.id) ? "✓" : "○" }}</span>
          <span>{{ item.title }}</span><small>{{ completed.has(item.id) ? "已完成" : "待打卡" }}</small>
        </button>
      </li>
    </ul>
    <HabitManager v-if="managerOpen" @close="managerOpen = false" @changed="load" />
  </section>
</template>
