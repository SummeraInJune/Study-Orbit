<script setup>
defineProps({ habits: { type: Array, default: () => [] }, completedIds: { type: Set, default: () => new Set() }, busy: { type: Boolean, default: false } });
const emit = defineEmits(["toggle"]);
</script>

<template>
  <section class="daily-inner-block habit-widget-panel">
    <div class="daily-section-head"><div><p class="widget-eyebrow">CHECK IN</p><h3>每日打卡</h3></div><span class="widget-count">{{ completedIds.size }}/{{ habits.length }}</span></div>
    <p v-if="!habits.length" class="widget-note">今天没有安排打卡的习惯。</p>
    <button v-for="habit in habits" :key="habit.id" class="habit-widget-row" type="button" :disabled="busy" :aria-pressed="completedIds.has(habit.id)" @click="emit('toggle', habit)">
      <span aria-hidden="true">{{ completedIds.has(habit.id) ? "✓" : "○" }}</span><strong>{{ habit.title }}</strong><small>{{ completedIds.has(habit.id) ? "已完成" : "打卡" }}</small>
    </button>
  </section>
</template>
