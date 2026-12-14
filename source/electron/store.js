const fs = require("node:fs");
const path = require("node:path");
const {
  normalizeTodoCreate,
  normalizeTodoUpdate,
  isTodoId,
  compareTodos,
} = require("./todo-utils");

const SCHEMA_VERSION = 4;

function atomicWrite(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tempPath, data, "utf8");
    try {
      fs.renameSync(tempPath, filePath);
    } catch (renameError) {
      if (!fs.existsSync(filePath)) throw renameError;
      fs.copyFileSync(tempPath, filePath);
      fs.rmSync(tempPath, { force: true });
    }
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
    throw error;
  }
}

function classifyStatus(status) {
  const value = String(status || "");
  if (/待批阅/.test(value)) return "pendingReview";
  if (/已完成|已批阅|已通过|已提交/.test(value)) return "completed";
  return "unfinished";
}

function deadlineTs(item) {
  const raw = item.deadline || item.startTime || item.collectedAt || "";
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sameFields(left, right, fields) {
  return fields.every((field) => String(left[field] ?? "") === String(right[field] ?? ""));
}

function timeSourceRank(source) {
  if (source === "answer-time") return 3;
  if (source === "detail") return 2;
  if (source === "list-title") return 1;
  return 0;
}

class LocalStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.loadError = null;
    this.readOnly = false;
    this.state = {
      schemaVersion: SCHEMA_VERSION,
      courses: [],
      assignments: [],
      manualTasks: [],
      todos: [],
      habits: [],
      habitCheckins: [],
      syncLogs: [],
      settings: {},
      updatedAt: null,
    };
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.courses) || !Array.isArray(parsed.assignments)) {
        this.loadError = "本地数据格式无效；为避免覆盖，当前不会写入本地数据。";
        this.readOnly = true;
        return;
      }
      const version = Number.isInteger(parsed.schemaVersion) ? parsed.schemaVersion : 0;
      if (version > SCHEMA_VERSION) {
        this.loadError = `本地数据版本 ${version} 高于当前支持的 ${SCHEMA_VERSION}；为避免覆盖，当前不会写入本地数据。`;
        this.readOnly = true;
      }
      const migratedAssignments = parsed.assignments.map((item) => ({
        ...item,
        statusKind: item.statusKind || classifyStatus(item.status),
      }));
      this.state = {
        schemaVersion: SCHEMA_VERSION,
        courses: parsed.courses,
        assignments: migratedAssignments,
        manualTasks: Array.isArray(parsed.manualTasks) ? parsed.manualTasks : [],
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        habits: Array.isArray(parsed.habits) ? parsed.habits.filter((item) =>
          item && typeof item.id === "string" && item.id.startsWith("habit:")
          && typeof item.title === "string" && Array.isArray(item.scheduleVersions),
        ).map((item) => ({
          ...item,
          archivePeriods: Array.isArray(item.archivePeriods)
            ? item.archivePeriods.filter((period) => period && /^\d{4}-\d{2}-\d{2}$/.test(period.from)
              && (period.to == null || /^\d{4}-\d{2}-\d{2}$/.test(period.to)))
            : (item.archivedFromDate ? [{ from: item.archivedFromDate, to: null }] : []),
        })) : [],
        habitCheckins: dedupeCheckins(Array.isArray(parsed.habitCheckins) ? parsed.habitCheckins : []),
        syncLogs: Array.isArray(parsed.syncLogs) ? parsed.syncLogs : [],
        settings: parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {},
        updatedAt: parsed.updatedAt || null,
      };
    } catch (error) {
      if (error.code === "ENOENT") return;
      this.loadError = `本地数据读取失败：${error.message}；为避免覆盖，当前不会写入本地数据。`;
      this.readOnly = true;
    }
  }

  save() {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    this.state.updatedAt = new Date().toISOString();
    this.state.schemaVersion = SCHEMA_VERSION;
    atomicWrite(this.filePath, JSON.stringify(this.state, null, 2));
  }

  listCourses() {
    return [...this.state.courses].sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-CN"));
  }

  mergeCourses(incoming) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const map = new Map(this.state.courses.map((course) => [course.id, course]));
    let added = 0;
    let updated = 0;
    for (const course of incoming || []) {
      if (!course || !course.id) continue;
      const existing = map.get(course.id);
      if (!existing) {
        map.set(course.id, { ...course });
        added += 1;
      } else {
        const changed = !sameFields(existing, course, ["title", "url", "progress"]);
        map.set(course.id, { ...existing, ...course, lastSyncAt: existing.lastSyncAt || null });
        if (changed) updated += 1;
      }
    }
    this.state.courses = [...map.values()];
    this.save();
    return { added, updated, total: this.state.courses.length };
  }

  listAssignments(courseId = null) {
    const items = courseId
      ? this.state.assignments.filter((item) => item.courseId === courseId)
      : this.state.assignments;
    return [...items].sort((a, b) => String(a.time || a.deadline || "").localeCompare(String(b.time || b.deadline || "")));
  }

  mergeAssignments(course, incoming) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const map = new Map(this.state.assignments.map((item) => [item.id, item]));
    let added = 0;
    let updated = 0;
    let skipped = 0;
    const now = new Date().toISOString();
    for (const item of incoming || []) {
      if (!item || !item.id) continue;
      const existing = map.get(item.id);
      const statusKind = classifyStatus(item.status);
      if (!existing) {
        map.set(item.id, {
          ...item,
          statusKind,
          courseId: course.id,
          courseName: course.title,
          kind: "work",
          source: "workList",
          collectedAt: now,
          syncedAt: now,
        });
        added += 1;
      } else {
        const fields = ["title", "status", "time", "detailUrl", "timeSource"];
        if (item.startTime !== undefined) fields.push("startTime");
        if (item.deadline !== undefined) fields.push("deadline");
        const next = {
          ...existing,
          ...item,
          statusKind,
          courseId: course.id,
          courseName: course.title,
          kind: "work",
          source: "workList",
          syncedAt: now,
        };
        if ((existing.startTime || existing.deadline) && timeSourceRank(existing.timeSource) > timeSourceRank(item.timeSource)) {
          next.startTime = existing.startTime;
          next.deadline = existing.deadline;
          next.timeSource = existing.timeSource;
        }
        const changed = !sameFields(existing, next, fields);
        map.set(item.id, next);
        if (changed) updated += 1;
        else skipped += 1;
      }
    }
    this.state.assignments = [...map.values()];
    const retention = this.applyRetention(this.getSetting("maxWorksTotal", 300));

    const courseIndex = this.state.courses.findIndex((entry) => entry.id === course.id);
    if (courseIndex >= 0) {
      this.state.courses[courseIndex] = { ...this.state.courses[courseIndex], lastSyncAt: now };
    }
    const log = {
      at: now,
      courseId: course.id,
      courseName: course.title,
      added,
      updated,
      skipped,
      evicted: retention.evicted,
      retentionWarning: retention.overLimit
        ? "未完成数量超过全局保留上限；已保留全部未完成并淘汰已完成。"
        : null,
    };
    this.state.syncLogs = [log, ...this.state.syncLogs].slice(0, 100);
    this.save();
    return { ...log, total: incoming.length };
  }

  applyRetention(maxTotal = 300) {
    const limit = Math.max(1, Number(maxTotal) || 300);
    const items = this.state.assignments;
    const unfinished = items.filter((item) => (item.statusKind || classifyStatus(item.status)) !== "completed");
    const completed = items
      .filter((item) => (item.statusKind || classifyStatus(item.status)) === "completed")
      .sort((left, right) => deadlineTs(right) - deadlineTs(left));
    const room = Math.max(0, limit - unfinished.length);
    const keepCompleted = new Set(completed.slice(0, room).map((item) => item.id));
    const keep = new Set([...unfinished.map((item) => item.id), ...keepCompleted]);
    const evicted = items.filter((item) => !keep.has(item.id));
    this.state.assignments = items.filter((item) => keep.has(item.id));
    return {
      evicted: evicted.length,
      total: this.state.assignments.length,
      overLimit: unfinished.length > limit,
    };
  }

  getAssignment(id) {
    return this.state.assignments.find((item) => item.id === id) || null;
  }

  updateAssignment(id, patch) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const index = this.state.assignments.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const next = { ...this.state.assignments[index], ...patch };
    if (patch.status !== undefined) next.statusKind = classifyStatus(patch.status);
    this.state.assignments[index] = next;
    this.save();
    return next;
  }

  listManualTasks() {
    return [...this.state.manualTasks].sort((left, right) => String(left.startTime || "").localeCompare(String(right.startTime || "")));
  }

  addManualTask(task) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const now = new Date().toISOString();
    const next = {
      ...task,
      id: `manual:${crypto.randomUUID()}`,
      kind: "manual",
      createdAt: now,
      updatedAt: now,
    };
    this.state.manualTasks.push(next);
    this.save();
    return next;
  }

  updateManualTask(id, patch) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const index = this.state.manualTasks.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const next = { ...this.state.manualTasks[index], ...patch, id, kind: "manual", updatedAt: new Date().toISOString() };
    this.state.manualTasks[index] = next;
    this.save();
    return next;
  }

  deleteManualTask(id) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const before = this.state.manualTasks.length;
    this.state.manualTasks = this.state.manualTasks.filter((item) => item.id !== id);
    if (this.state.manualTasks.length !== before) this.save();
    return true;
  }

  deleteManualTasks(ids) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const wanted = new Set(ids);
    const existing = new Set(this.state.manualTasks.map((item) => item.id));
    const removed = [...wanted].filter((id) => existing.has(id));
    if (removed.length > 0) {
      this.state.manualTasks = this.state.manualTasks.filter((item) => !wanted.has(item.id));
      this.save();
    }
    return {
      deleted: removed.length,
      missing: [...wanted].filter((id) => !existing.has(id)),
    };
  }

  bulkTagManualTasks(ids, tag) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const wanted = new Set(ids);
    const existing = new Set(this.state.manualTasks.map((item) => item.id));
    const updatedAt = new Date().toISOString();
    let updated = 0;
    this.state.manualTasks = this.state.manualTasks.map((item) => {
      if (!wanted.has(item.id)) return item;
      updated += 1;
      return { ...item, tag, updatedAt };
    });
    if (updated > 0) this.save();
    return {
      updated,
      missing: [...wanted].filter((id) => !existing.has(id)),
    };
  }

  listSyncLogs() {
    return [...this.state.syncLogs];
  }

  listTodos() {
    return this.state.todos.map((item) => ({ ...item })).sort(compareTodos);
  }

  addTodo(input) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const value = normalizeTodoCreate(input);
    const now = new Date().toISOString();
    const next = {
      id: `todo:${crypto.randomUUID()}`,
      ...value,
      createdAt: now,
      updatedAt: now,
    };
    this.state.todos.push(next);
    this.save();
    return { ...next };
  }

  updateTodo(id, patch) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    if (!isTodoId(id)) return null;
    const index = this.state.todos.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const value = normalizeTodoUpdate(patch);
    const next = {
      ...this.state.todos[index],
      ...value,
      id,
      updatedAt: new Date().toISOString(),
    };
    this.state.todos[index] = next;
    this.save();
    return { ...next };
  }

  deleteTodo(id) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    if (!isTodoId(id)) return false;
    const before = this.state.todos.length;
    this.state.todos = this.state.todos.filter((item) => item.id !== id);
    if (this.state.todos.length === before) return false;
    this.save();
    return true;
  }

  listHabits() {
    return this.state.habits.map((item) => ({ ...item, scheduleVersions: item.scheduleVersions.map((version) => ({ ...version, weekdays: [...version.weekdays] })) }));
  }

  addHabit(habit) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const now = new Date().toISOString();
    const item = { ...habit, archivePeriods: [], id: `habit:${crypto.randomUUID()}`, createdAt: now, updatedAt: now, archivedFromDate: null };
    this.commitHabitMutation(() => this.state.habits.push(item));
    return item;
  }

  updateHabit(id, patch) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const index = this.state.habits.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const current = this.state.habits[index];
    const next = { ...current, ...patch, id, createdAt: current.createdAt, updatedAt: new Date().toISOString() };
    this.commitHabitMutation(() => { this.state.habits[index] = next; });
    return next;
  }

  setHabitCheckin(habitId, date, completed) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const index = this.state.habitCheckins.findIndex((item) => item.habitId === habitId && item.date === date);
    if (completed && index < 0) {
      const item = { id: `checkin:${crypto.randomUUID()}`, habitId, date, completedAt: new Date().toISOString() };
      this.commitHabitMutation(() => this.state.habitCheckins.push(item));
      return item;
    }
    if (!completed && index >= 0) {
      const item = this.state.habitCheckins[index];
      this.commitHabitMutation(() => this.state.habitCheckins.splice(index, 1));
      return item;
    }
    return index >= 0 ? this.state.habitCheckins[index] : null;
  }

  listHabitCheckins(habitId = null, from = null, to = null) {
    return this.state.habitCheckins
      .filter((item) => (!habitId || item.habitId === habitId) && (!from || item.date >= from) && (!to || item.date <= to))
      .map((item) => ({ ...item }));
  }

  commitHabitMutation(mutate) {
    const snapshot = JSON.parse(JSON.stringify(this.state));
    try {
      mutate();
      this.save();
    } catch (error) {
      this.state = snapshot;
      throw error;
    }
  }

  getSetting(key, fallback = null) {
    return Object.prototype.hasOwnProperty.call(this.state.settings, key) ? this.state.settings[key] : fallback;
  }

  setSetting(key, value) {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    const hadValue = Object.prototype.hasOwnProperty.call(this.state.settings, key);
    const previousValue = this.state.settings[key];
    const previousUpdatedAt = this.state.updatedAt;
    this.state.settings[key] = value;
    try {
      this.save();
      return true;
    } catch (error) {
      // save() updates updatedAt before writing. Restore both so a later
      // successful save cannot carry the failed value or timestamp forward.
      if (hadValue) this.state.settings[key] = previousValue;
      else delete this.state.settings[key];
      this.state.updatedAt = previousUpdatedAt;
      throw error;
    }
  }

  clearAll() {
    if (this.readOnly) throw new Error(this.loadError || "本地数据不可写。");
    this.state.courses = [];
    this.state.assignments = [];
    this.state.manualTasks = [];
    this.state.todos = [];
    this.state.habits = [];
    this.state.habitCheckins = [];
    this.state.syncLogs = [];
    this.save();
  }
}

function dedupeCheckins(items) {
  const byKey = new Map();
  for (const item of items) {
    if (!item || typeof item.habitId !== "string" || typeof item.date !== "string"
      || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || !Number.isFinite(Date.parse(item.completedAt))) continue;
    const key = `${item.habitId}\u0000${item.date}`;
    const previous = byKey.get(key);
    if (!previous || Date.parse(item.completedAt) > Date.parse(previous.completedAt)) byKey.set(key, item);
  }
  return [...byKey.values()];
}

module.exports = { LocalStore, SCHEMA_VERSION };
