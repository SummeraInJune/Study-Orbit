<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../lib/api";

const catalog = ref({ courses: [], assignments: [], hiddenCourseCount: 0, hiddenDirectAssignmentCount: 0, hiddenTotalCount: 0 });
const query = ref("");
const onlyHidden = ref(false);
const busy = ref("");
const message = ref("");
const error = ref("");
let unsubscribeData = null;

const terms = computed(() =>
  query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),
);

function matches(row, haystack) {
  if (onlyHidden.value && !row.hidden) return false;
  if (!terms.value.length) return true;
  const text = haystack.toLocaleLowerCase();
  return terms.value.every((term) => text.includes(term));
}

const courseRows = computed(() =>
  (catalog.value.courses || []).filter((row) => matches(row, `${row.title} ${row.id}`)),
);

const assignmentRows = computed(() =>
  (catalog.value.assignments || []).filter((row) =>
    matches(row, `${row.title} ${row.courseName} ${row.id} ${row.status}`),
  ),
);

function courseLabel(row) {
  if (row.title) return row.title;
  return row.missing ? "（本地已无此课程记录）" : "未命名课程";
}

function assignmentLabel(row) {
  if (row.title) return row.title;
  return row.missing ? "（本地已无此作业记录）" : "未命名作业";
}

function assignmentCourseLabel(row) {
  if (row.courseName) return row.courseName;
  return row.courseId || "未知课程";
}

async function load() {
  try {
    const result = await api.getVisibilityCatalog();
    if (!result?.ok) {
      error.value = result?.error || "读取屏蔽清单失败。";
      return;
    }
    catalog.value = result.catalog;
    error.value = "";
  } catch (err) {
    error.value = err?.message || "读取屏蔽清单失败。";
  }
}

async function setHidden(kind, id, hidden, successText) {
  if (busy.value) return;
  busy.value = `${kind}:${id}`;
  message.value = "";
  error.value = "";
  try {
    const result = await api.setItemHidden({ kind, id, hidden });
    if (!result?.ok) throw new Error(result?.error || "屏蔽保存失败。");
    await load();
    message.value = successText;
  } catch (err) {
    error.value = err?.message || "屏蔽保存失败。";
  } finally {
    busy.value = "";
  }
}

async function restoreCourse(row) {
  await setHidden("course", row.id, false, `已恢复课程“${courseLabel(row)}”；其作业重新出现在浏览中（仍直接屏蔽的作业除外）。`);
}

async function hideCourse(row) {
  await setHidden("course", row.id, true, `已屏蔽课程“${courseLabel(row)}”。`);
}

async function restoreAssignment(row) {
  await setHidden("assignment", row.id, false, `已恢复作业“${assignmentLabel(row)}”。`);
  if (row.hiddenByCourse) {
    message.value += " 该作业所属课程仍被屏蔽，恢复课程后可见。";
  }
}

async function hideAssignment(row) {
  await setHidden("assignment", row.id, true, `已屏蔽作业“${assignmentLabel(row)}”。`);
}

onMounted(async () => {
  if (typeof api.onDataChanged === "function") {
    unsubscribeData = api.onDataChanged((payload) => {
      if (payload?.kind === "visibility") load();
    });
  }
  await load();
});

onBeforeUnmount(() => {
  if (unsubscribeData) unsubscribeData();
  unsubscribeData = null;
});
</script>

<template>
  <article class="panel visibility-panel">
    <div class="panel-head">
      <div>
        <h2>课程与作业屏蔽</h2>
        <p class="muted">
          只影响主界面、甘特图和日常组件的浏览结果；同步范围、原始记录、已缓存正文和同步日志不受影响。
        </p>
      </div>
      <span class="pill">{{ catalog.hiddenCourseCount }} 课程 / {{ catalog.hiddenDirectAssignmentCount }} 作业</span>
    </div>

    <p v-if="message" class="message">{{ message }}</p>
    <p v-if="error" class="hint bad">{{ error }}</p>

    <div class="visibility-toolbar">
      <label class="field-inline visibility-search">
        <span>搜索</span>
        <input v-model="query" type="search" placeholder="课程名 / 作业名 / ID" aria-label="搜索屏蔽清单" />
      </label>
      <label class="check">
        <input v-model="onlyHidden" type="checkbox" />
        仅看已屏蔽
      </label>
      <span class="hint">已屏蔽 {{ catalog.hiddenTotalCount }} 项</span>
    </div>

    <div class="visibility-groups">
      <section class="visibility-group">
        <h3>课程</h3>
        <p v-if="courseRows.length === 0" class="hint">
          {{ onlyHidden || terms.length ? "没有匹配的课程。" : "还没有课程；刷新课程后会显示在这里。" }}
        </p>
        <div v-else class="visibility-list">
          <div v-for="row in courseRows" :key="`course-${row.id}`" class="visibility-row">
            <div class="visibility-main">
              <strong>{{ courseLabel(row) }}</strong>
              <small v-if="row.missing">屏蔽记录仍在，恢复后会重新应用偏好</small>
            </div>
            <span v-if="row.hidden" class="visibility-badge">已屏蔽</span>
            <button
              v-if="row.hidden"
              class="btn small"
              type="button"
              :disabled="Boolean(busy)"
              @click="restoreCourse(row)"
            >
              恢复
            </button>
            <button
              v-else
              class="btn small"
              type="button"
              :disabled="Boolean(busy)"
              @click="hideCourse(row)"
            >
              屏蔽
            </button>
          </div>
        </div>
      </section>

      <section class="visibility-group">
        <h3>作业</h3>
        <p v-if="assignmentRows.length === 0" class="hint">
          {{ onlyHidden || terms.length ? "没有匹配的作业。" : "还没有作业；同步后会显示在这里。" }}
        </p>
        <div v-else class="visibility-list">
          <div v-for="row in assignmentRows" :key="`assignment-${row.id}`" class="visibility-row">
            <div class="visibility-main">
              <strong>{{ assignmentLabel(row) }}</strong>
              <small>
                {{ assignmentCourseLabel(row) }}<span v-if="row.status"> · {{ row.status }}</span>
                <span v-if="row.missing"> · 本地已无此记录</span>
              </small>
            </div>
            <span v-if="row.hiddenByCourse" class="visibility-badge muted-badge">随课程屏蔽</span>
            <span v-if="row.hiddenDirectly" class="visibility-badge">已屏蔽</span>
            <button
              v-if="row.hiddenDirectly"
              class="btn small"
              type="button"
              :disabled="Boolean(busy)"
              @click="restoreAssignment(row)"
            >
              恢复
            </button>
            <button
              v-else
              class="btn small"
              type="button"
              :disabled="Boolean(busy) || row.hiddenByCourse"
              :title="row.hiddenByCourse ? '先恢复所属课程，或恢复课程后再单独屏蔽此作业' : '单独屏蔽此作业'"
              @click="hideAssignment(row)"
            >
              屏蔽
            </button>
          </div>
        </div>
      </section>
    </div>

    <p class="hint">
      同名课程/作业请按所属课程区分。课程被屏蔽时其作业标记“随课程屏蔽”；单独屏蔽的作业在课程恢复后仍保持隐藏。
    </p>
  </article>
</template>
