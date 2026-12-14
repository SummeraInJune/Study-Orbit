<script setup>
import { habitProgress } from "../../lib/habits.mjs";
defineProps({ habits: { type: Array, default: () => [] }, completedIds: { type: Set, default: () => new Set() }, checkins: { type: Array, default: () => [] } });
const emit = defineEmits(["manage"]);
</script>

<template>
  <section class="daily-inner-block habit-widget-panel">
    <div class="daily-section-head"><div><p class="widget-eyebrow">HABITS</p><h3>习惯养成器</h3></div></div>
    <p class="widget-note">进行中 {{ habits.length }} 项 · 今日完成 {{ completedIds.size }} 项</p>
    <p v-for="habit in habits.slice(0, 3)" :key="habit.id" class="widget-note">
      {{ habit.title }} · 连续 {{ habitProgress(habit, checkins).streak }} 天
    </p>
    <button class="widget-small-btn primary" type="button" @click="emit('manage')">打开习惯管理</button>
  </section>
</template>
