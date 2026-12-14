<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";

const percent = ref(100);
const busy = ref(false);
const message = ref("");
const error = ref("");
let unsubscribeAppearance = null;

const steps = [80, 90, 100, 110, 120, 130, 140, 150];

async function save(nextPercent, successText) {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  error.value = "";
  try {
    const result = await api.setAppearance({ fontPercent: nextPercent });
    if (!result?.ok) throw new Error(result?.error || "字号保存失败。");
    percent.value = result.appearance?.fontPercent ?? nextPercent;
    message.value = successText;
  } catch (err) {
    error.value = err?.message || "字号保存失败。";
  } finally {
    busy.value = false;
  }
}

function onSelect(event) {
  const next = Number(event.target.value);
  save(next, `软件字号已设为 ${next}%。`);
}

function reset() {
  save(100, "软件字号已恢复 100%。");
}

onMounted(async () => {
  if (typeof api.onAppearanceChanged === "function") {
    unsubscribeAppearance = api.onAppearanceChanged((payload) => {
      if (payload?.appearance?.fontPercent) percent.value = payload.appearance.fontPercent;
    });
  }
  try {
    const result = await api.getAppearance();
    if (result?.ok && result.appearance?.fontPercent) percent.value = result.appearance.fontPercent;
  } catch {
    // The default 100% remains.
  }
});

onBeforeUnmount(() => {
  if (unsubscribeAppearance) unsubscribeAppearance();
  unsubscribeAppearance = null;
});
</script>

<template>
  <article class="panel appearance-panel">
    <div class="panel-head">
      <div>
        <h2>外观</h2>
        <p class="muted">软件字号即时应用到导航、图表标签、列表、日历、设置和应用内弹层；不改变窗口尺寸。</p>
      </div>
      <span class="pill">{{ percent }}%</span>
    </div>

    <p v-if="message" class="message">{{ message }}</p>
    <p v-if="error" class="hint bad">{{ error }}</p>

    <div class="appearance-row">
      <label class="field-inline">
        <span>软件字号</span>
        <select :value="percent" :disabled="busy" aria-label="软件字号档位" @change="onSelect">
          <option v-for="step in steps" :key="step" :value="step">{{ step }}%</option>
        </select>
      </label>
      <button class="btn small" type="button" :disabled="busy || percent === 100" @click="reset">恢复 100%</button>
      <span class="hint">范围 80–150%，每档 10%；当前 {{ percent }}%</span>
    </div>
    <p class="hint">
      桌面组件默认跟随这里；在组件标题栏点 A− / A+ 可设置独立字号，“跟随软件字号”可恢复跟随。
      系统缩放和网页缩放与这里的字号相互独立。
    </p>
  </article>
</template>
