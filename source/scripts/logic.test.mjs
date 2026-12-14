import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assignmentStatusClass,
  buildHalfYearGantt,
  buildRangeGantt,
  buildWeekGantt,
  isLongTermAssignment,
  startOfHalfYear,
  startOfWeek,
  weekNumber,
} from "../src/lib/gantt-model.mjs";
import * as todoModel from "../src/lib/todo.js";
import { habitProgress } from "../src/lib/habits.mjs";
import {
  buildDailySuggestions,
  collectRecentItems,
} from "../src/lib/daily-suggestions.mjs";
import {
  approvedForCarousel,
  approveCandidate,
  defaultProviderRegistry,
  editApprovedCandidate,
  toPendingReview,
} from "../src/lib/suggestion-provider.js";

const require = createRequire(import.meta.url);
const { shouldReadWorkTime, runWithConcurrency } = require("../electron/work-time-sync.js");
const { LocalStore } = require("../electron/store.js");
const habitUtils = require("../electron/habit-utils.js");
const todoUtils = require("../electron/todo-utils.js");
const desktopSettingsUtil = require("../electron/desktop-settings.js");
const visibilityUtil = require("../electron/visibility.js");
const { WidgetManager } = require("../electron/widget-manager.js");
const startupUtil = require("../electron/startup.js");
const weatherProvider = require("../electron/weather/provider.js");
const weatherCache = require("../electron/weather/cache.js");

const WEEK_START = new Date(2026, 10, 23); // Monday 2026-11-23

test("startOfWeek snaps to Monday midnight and weekNumber matches ISO weeks", () => {
  assert.equal(WEEK_START.getDay(), 1);
  const snapped = startOfWeek(new Date(2026, 10, 30, 15, 30));
  assert.equal(snapped.getTime(), new Date(2026, 10, 30, 0, 0, 0, 0).getTime());
  assert.equal(weekNumber(new Date(2026, 0, 1)), 1);
  assert.equal(weekNumber(new Date(2025, 11, 29)), 1);
});

test("week view keeps Sunday midnight and excludes next Monday midnight", () => {
  const sundayEarly = {
    id: "sun",
    title: "周日凌晨",
    startTime: "2026-11-29 00:00",
    deadline: "2026-11-29 02:00",
    statusKind: "unfinished",
  };
  const endingMidnight = {
    id: "mid",
    title: "周日晚到午夜",
    startTime: "2026-11-29 22:00",
    deadline: "2026-11-30 00:00",
    statusKind: "pendingReview",
  };
  const nextMonday = {
    id: "mon",
    title: "下周一",
    startTime: "2026-11-30 00:00",
    deadline: "2026-11-30 02:00",
    statusKind: "unfinished",
  };
  const model = buildWeekGantt({
    assignments: [sundayEarly, endingMidnight, nextMonday],
    weekStart: WEEK_START,
  });
  assert.deepEqual(model.weekAssignments.map((item) => item.id).sort(), ["mid", "sun"]);
  assert.equal(model.tasks[0].id, "__week_range__");
  assert.equal(model.tasks[0].end, "2026-11-29 00:00");
});

test("week view clips tasks that cross the visible range", () => {
  const spanning = {
    id: "span",
    title: "跨周任务",
    startTime: "2026-11-20 10:00",
    deadline: "2026-11-25 12:30",
    statusKind: "unfinished",
  };
  const overflow = {
    id: "over",
    title: "溢出任务",
    startTime: "2026-11-22 00:00",
    deadline: "2026-12-05 00:00",
    statusKind: "unfinished",
  };
  const model = buildWeekGantt({ assignments: [spanning, overflow], weekStart: WEEK_START });
  const spanTask = model.tasks.find((task) => task.id === "span");
  const overTask = model.tasks.find((task) => task.id === "over");
  assert.equal(spanTask.start, "2026-11-23 00:00");
  assert.equal(spanTask.end, "2026-11-25 12:30");
  assert.equal(overTask.start, "2026-11-23 00:00");
  assert.equal(overTask.end, "2026-11-30 00:00");
});

test("week view separates unknown times and keeps long-term tasks out", () => {
  const missingDeadline = { id: "unknown", startTime: "2026-11-24 10:00", statusKind: "unfinished" };
  const longTerm = {
    id: "long",
    startTime: "2026-09-01 00:00",
    deadline: "2026-12-01 00:00",
    statusKind: "unfinished",
  };
  const model = buildWeekGantt({ assignments: [missingDeadline, longTerm], weekStart: WEEK_START });
  assert.deepEqual(model.unknownAssignments.map((item) => item.id), ["unknown"]);
  assert.equal(model.weekAssignments.length, 0);
  assert.equal(model.tasks.length, 0);
});

test("manual tasks render inside the week with their tag", () => {
  const manual = {
    id: "manual:1",
    title: "复习",
    tag: "数学",
    startTime: "2026-11-24 18:00",
    endTime: "2026-11-24 20:00",
  };
  const model = buildWeekGantt({ manualTasks: [manual], weekStart: WEEK_START });
  assert.equal(model.weekManualTasks.length, 1);
  const task = model.tasks.find((entry) => entry.sourceId === "manual:1");
  assert.equal(task.name, "[数学] 复习");
  assert.equal(task.id, "manual_1");
  assert.equal(task.start, "2026-11-24 18:00");
  assert.equal(task.custom_class, "gantt-manual");
});

test("long-term threshold is strictly more than one calendar month", () => {
  assert.equal(
    isLongTermAssignment({ startTime: "2026-01-10 09:00", deadline: "2026-02-10 09:00" }),
    false,
  );
  assert.equal(
    isLongTermAssignment({ startTime: "2026-01-10 09:00", deadline: "2026-02-10 09:01" }),
    true,
  );
  assert.equal(
    isLongTermAssignment({ startTime: "2025-12-15 00:00", deadline: "2026-01-20 00:00" }),
    true,
  );
});

test("gantt chart ids are selector-safe and preserve source ids", () => {
  const longId = "269231961:159822159:work:58425808";
  const collisionId = "269231961_159822159_work_58425808";
  const model = buildWeekGantt({
    assignments: [
      {
        id: longId,
        title: "作业一",
        startTime: "2026-11-24 09:00",
        deadline: "2026-11-24 10:00",
        statusKind: "unfinished",
      },
      {
        id: collisionId,
        title: "作业二",
        startTime: "2026-11-24 11:00",
        deadline: "2026-11-24 12:00",
        statusKind: "unfinished",
      },
    ],
    weekStart: WEEK_START,
  });
  const tasks = model.tasks.filter((task) => task.sourceId);
  assert.equal(tasks.length, 2);
  assert.notEqual(tasks[0].id, tasks[1].id);
  assert.deepEqual(tasks.map((task) => task.sourceId).sort(), [collisionId, longId].sort());
  for (const task of tasks) {
    assert.match(task.id, /^[A-Za-z0-9_-]+$/);
    assert.equal(task.id.includes(":"), false);
  }
});

test("half-year view clips long-term tasks to the selected half year", () => {
  const start = startOfHalfYear(new Date(2026, 6, 15));
  assert.equal(start.getTime(), new Date(2026, 6, 1, 0, 0, 0, 0).getTime());
  const spanning = {
    id: "lt",
    title: "长期作业",
    courseName: "高等数学",
    startTime: "2026-05-01 00:00",
    deadline: "2026-12-01 00:00",
    statusKind: "completed",
  };
  const otherHalf = {
    id: "old",
    title: "上学期",
    startTime: "2026-01-01 00:00",
    deadline: "2026-03-01 00:00",
    statusKind: "unfinished",
  };
  const model = buildHalfYearGantt({
    assignments: [spanning, otherHalf],
    halfYearStart: new Date(2026, 6, 15),
  });
  assert.deepEqual(model.windowAssignments.map((item) => item.id), ["lt"]);
  assert.equal(model.tasks[0].id, "__half_year_range__");
  assert.equal(model.tasks[0].end, "2026-12-31 23:59");
  assert.equal(model.tasks[1].start, "2026-07-01 00:00");
  assert.equal(model.tasks[1].name, "[高等数学] 长期作业");
  assert.equal(model.tasks[1].progress, 100);
});

test("status classes share one mapping", () => {
  assert.equal(assignmentStatusClass({ statusKind: "pendingReview" }), "gantt-pending-review");
  assert.equal(assignmentStatusClass({ statusKind: "completed" }), "gantt-completed");
  assert.equal(assignmentStatusClass({}), "gantt-pending");
});

test("time reads respect the complete TTL and failure cooldown", () => {
  const now = Date.parse("2026-11-30T12:00:00Z");
  const item = { detailUrl: "https://mooc1.chaoxing.com/mooc2/work/view?workId=1" };
  const isoAgo = (hours) => new Date(now - hours * 60 * 60 * 1000).toISOString();

  assert.equal(shouldReadWorkTime(item, null, now), true);
  assert.equal(shouldReadWorkTime({ detailUrl: "" }, null, now), false);
  assert.equal(
    shouldReadWorkTime(item, { startTime: "2026-11-01 10:00", deadline: "2026-11-02 10:00", timeReadAt: isoAgo(1) }, now),
    false,
  );
  assert.equal(
    shouldReadWorkTime(item, { startTime: "2026-11-01 10:00", deadline: "2026-11-02 10:00", timeReadAt: isoAgo(25) }, now),
    true,
  );
  assert.equal(shouldReadWorkTime(item, { timeAttemptAt: isoAgo(1), timeAttemptStatus: "partial" }, now), false);
  assert.equal(shouldReadWorkTime(item, { timeAttemptAt: isoAgo(25), timeAttemptStatus: "empty" }, now), true);
  assert.equal(
    shouldReadWorkTime(
      item,
      {
        startTime: "2026-11-01 10:00",
        deadline: "2026-11-02 10:00",
        timeReadAt: isoAgo(25),
        timeAttemptAt: isoAgo(1),
        timeAttemptStatus: "page-error",
      },
      now,
    ),
    false,
  );
});

test("bounded concurrency keeps order and respects the limit", async () => {
  let active = 0;
  let maxActive = 0;
  const seen = [];
  const results = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    seen.push(value);
    return value * 2;
  });
  assert.deepEqual(results, [2, 4, 6, 8, 10]);
  assert.deepEqual(seen.sort((left, right) => left - right), [1, 2, 3, 4, 5]);
  assert.ok(maxActive <= 2);
});

test("bounded concurrency stops scheduling after an auth failure", async () => {
  const results = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { value, stopQueue: value === 2 };
  });
  assert.equal(results[0]?.value, 1);
  assert.equal(results[1]?.value, 2);
  // The other lane may already have one request in flight when the failure
  // lands; it must not keep pulling the rest of the queue.
  assert.ok(results.slice(3).every((result) => result === undefined));
  if (results[2]) assert.equal(results[2].value, 3);
});

test("store keeps higher-priority times and persists attempt metadata", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-store-debug-"));
  try {
    const file = path.join(dir, "store.json");
    const store = new LocalStore(file);
    const course = { id: "c1", title: "调试课程" };
    store.mergeCourses([course]);
    store.mergeAssignments(course, [
      {
        id: "debug:w1",
        title: "作业A",
        status: "待批阅",
        statusKind: "pendingReview",
        startTime: "2026-01-01 10:00",
        deadline: "2026-01-02 10:00",
        timeSource: "answer-time",
        timeReadAt: "2026-01-02T00:00:00.000Z",
        detailUrl: "https://mooc1.chaoxing.com/mooc2/work/view?workId=1",
      },
    ]);

    // A later list row with only a title-derived deadline must not downgrade
    // the answer-time values already stored.
    store.mergeAssignments(course, [
      {
        id: "debug:w1",
        title: "作业A",
        status: "待批阅",
        deadline: "2026-01-03 10:00",
        timeSource: "list-title",
        detailUrl: "https://mooc1.chaoxing.com/mooc2/work/view?workId=1",
      },
    ]);
    const merged = store.getAssignment("debug:w1");
    assert.equal(merged.startTime, "2026-01-01 10:00");
    assert.equal(merged.deadline, "2026-01-02 10:00");
    assert.equal(merged.timeSource, "answer-time");

    // A partial refresh may update one field but must keep the other.
    store.updateAssignment("debug:w1", {
      startTime: "2026-01-01 11:00",
      timeAttemptAt: "2026-01-03T00:00:00.000Z",
      timeAttemptStatus: "partial",
      timeAttemptError: null,
    });
    const patched = store.getAssignment("debug:w1");
    assert.equal(patched.startTime, "2026-01-01 11:00");
    assert.equal(patched.deadline, "2026-01-02 10:00");

    const reloaded = new LocalStore(file);
    const persisted = reloaded.getAssignment("debug:w1");
    assert.equal(persisted.timeAttemptStatus, "partial");
    assert.equal(persisted.timeReadAt, "2026-01-02T00:00:00.000Z");
    assert.equal(reloaded.getAssignment("missing"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("todo date keys are strict local dates and month grids are Monday-first", () => {
  assert.equal(todoModel.localDateKey(new Date(2026, 0, 2, 23, 59)), "2026-01-02");
  assert.equal(todoUtils.localDateKey(new Date(2026, 0, 2, 23, 59)), "2026-01-02");

  const cases = [
    ["2026-01-01", true],
    ["2028-02-29", true],
    ["2026-02-29", false],
    ["2026-02-31", false],
    ["2026-13-01", false],
    ["2026-1-1", false],
    ["", false],
    [null, false],
  ];
  for (const [value, expected] of cases) {
    assert.equal(todoModel.isValidDateKey(value), expected, `renderer ${value}`);
    assert.equal(todoUtils.isValidDateKey(value), expected, `main ${value}`);
  }

  const january = todoModel.buildMonthCalendar(2026, 1, "2026-01-15");
  assert.equal(january.cells.length, 35);
  assert.equal(january.cells[0].dateKey, "2025-12-29");
  assert.equal(january.cells[0].weekday, 0);
  assert.equal(january.cells[34].dateKey, "2026-02-01");
  assert.equal(january.cells.find((cell) => cell.dateKey === "2026-01-01").inCurrentMonth, true);
  assert.equal(january.cells.find((cell) => cell.dateKey === "2026-01-01").isToday, false);

  const august = todoModel.buildMonthCalendar(2026, 8, "2026-08-15");
  assert.equal(august.cells.length, 42);
  assert.equal(august.cells[0].dateKey, "2026-07-27");
  assert.equal(august.cells[41].dateKey, "2026-09-06");

  const leap = todoModel.buildMonthCalendar(2028, 2, "2028-02-29");
  assert.ok(leap.cells.some((cell) => cell.dateKey === "2028-02-29" && cell.inCurrentMonth));
});

test("todo validation rules stay consistent between renderer and main", () => {
  const valid = { date: "2026-12-01", title: "  写作业  ", note: "  备注  ", completed: false };
  assert.deepEqual(todoModel.validateTodoInput(valid), {
    date: "2026-12-01",
    title: "写作业",
    note: "备注",
    color: todoModel.DEFAULT_TODO_COLOR,
    completed: false,
  });
  assert.deepEqual(todoUtils.normalizeTodoCreate(valid), {
    date: "2026-12-01",
    title: "写作业",
    note: "备注",
    color: todoUtils.DEFAULT_TODO_COLOR,
    completed: false,
  });
  assert.equal(todoModel.DEFAULT_TODO_COLOR, todoUtils.DEFAULT_TODO_COLOR);
  assert.equal(todoModel.createTodoForm("2026-12-01").color, todoModel.DEFAULT_TODO_COLOR);
  assert.equal(todoModel.todoToForm({ color: "#AABBCC" }).color, "#aabbcc");
  assert.equal(todoModel.todoToForm({}).color, todoModel.DEFAULT_TODO_COLOR);
  assert.equal(todoModel.todoColor(undefined), todoModel.DEFAULT_TODO_COLOR);
  assert.equal(todoModel.todoColor("#AABBCC"), "#aabbcc");

  assert.throws(() => todoModel.validateTodoInput({ ...valid, date: "2026-02-31" }), /日期/);
  assert.throws(() => todoUtils.normalizeTodoCreate({ ...valid, date: "2026-02-31" }), /日期/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, title: "   " }), /标题/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, title: "字".repeat(121) }), /标题/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, note: "字".repeat(2001) }), /备注/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, note: 123 }), /备注格式/);
  assert.throws(() => todoUtils.normalizeTodoCreate({ ...valid, note: 123 }), /备注格式/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, color: "red" }), /颜色/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, color: "#fff" }), /颜色/);
  assert.throws(() => todoUtils.normalizeTodoCreate({ ...valid, color: "red" }), /颜色/);
  assert.throws(() => todoModel.validateTodoInput({ ...valid, completed: "yes" }), /完成状态/);
  assert.throws(() => todoUtils.normalizeTodoUpdate({ id: "todo:x" }), /没有可更新/);
  assert.deepEqual(todoUtils.normalizeTodoUpdate({ completed: true }), { completed: true });
  assert.deepEqual(todoUtils.normalizeTodoUpdate({ color: "#FF0000" }), { color: "#ff0000" });
  assert.throws(() => todoUtils.normalizeTodoUpdate({ completed: "yes" }), /完成状态/);
  assert.throws(() => todoUtils.normalizeTodoUpdate({ color: "#12" }), /颜色/);
  assert.equal(todoUtils.isTodoId("todo:abc-123"), true);
  assert.equal(todoUtils.isTodoId("manual:abc"), false);

  const emoji120 = "😀".repeat(120);
  assert.doesNotThrow(() => todoModel.validateTodoInput({ ...valid, title: emoji120 }));
  assert.throws(() => todoModel.validateTodoInput({ ...valid, title: `${emoji120}😀` }), /标题/);
});

test("todo filters, grouping and sorting are deterministic", () => {
  const todayKey = "2026-12-01";
  const todos = [
    { id: "todo:1", date: "2026-12-01", title: "今天作业", note: "数学", completed: false, createdAt: "2026-12-01T01:00:00.000Z" },
    { id: "todo:2", date: "2026-12-01", title: "复习", note: "英语", completed: true, createdAt: "2026-12-01T02:00:00.000Z" },
    { id: "todo:3", date: "2026-11-30", title: "过期", note: "", completed: false, createdAt: "2026-11-30T01:00:00.000Z" },
    { id: "todo:4", date: "2026-12-05", title: "未来", note: "", completed: false, createdAt: "2026-12-05T01:00:00.000Z" },
  ];

  const ids = (list) => list.map((todo) => todo.id).sort();
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey })), ["todo:1", "todo:2", "todo:3", "todo:4"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, range: "today" })), ["todo:1", "todo:2"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, range: "future" })), ["todo:4"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, range: "overdue" })), ["todo:3"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, range: "completed" })), ["todo:2"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, query: "数学" })), ["todo:1"]);
  assert.deepEqual(ids(todoModel.filterTodos(todos, { todayKey, query: "英语 复习" })), ["todo:2"]);
  assert.deepEqual(todoModel.filterTodos(todos, { todayKey, query: "不存在" }), []);

  const groups = todoModel.groupTodosByDate(todos, "asc");
  assert.deepEqual(groups.map((group) => group.dateKey), ["2026-11-30", "2026-12-01", "2026-12-05"]);
  assert.deepEqual(groups[1].items.map((todo) => todo.id), ["todo:1", "todo:2"]);
  assert.equal(groups[1].unfinished, 1);
  assert.equal(groups[1].total, 2);

  const descGroups = todoModel.groupTodosByDate(todos, "desc");
  assert.deepEqual(descGroups.map((group) => group.dateKey), ["2026-12-05", "2026-12-01", "2026-11-30"]);
  assert.deepEqual(descGroups[1].items.map((todo) => todo.id), ["todo:2", "todo:1"]);
});

test("todo store migrates old data to schema 4 and keeps other data", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-todo-store-"));
  try {
    const file = path.join(dir, "store.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 2,
        courses: [{ id: "c1", title: "课程" }],
        assignments: [{ id: "a1", title: "作业", status: "未完成" }],
        manualTasks: [{ id: "manual:1", title: "手动任务" }],
        syncLogs: [{ at: "2026-11-01T00:00:00.000Z" }],
        settings: { autoReadWorkTime: false },
      }),
      "utf8",
    );

    const store = new LocalStore(file);
    assert.equal(store.listCourses().length, 1);
    assert.equal(store.listAssignments().length, 1);
    assert.equal(store.listManualTasks().length, 1);
    assert.equal(store.listTodos().length, 0);
    assert.equal(store.getSetting("autoReadWorkTime"), false);

    const added = store.addTodo({ date: "2026-12-02", title: " 第一条 ", note: " 备注 " });
    assert.match(added.id, /^todo:/);
    assert.equal(added.title, "第一条");
    assert.equal(added.note, "备注");
    assert.equal(added.color, todoUtils.DEFAULT_TODO_COLOR);
    assert.equal(added.completed, false);
    assert.ok(added.createdAt);
    assert.ok(added.updatedAt);

    const onDisk = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(onDisk.schemaVersion, 4);
    assert.equal(onDisk.todos.length, 1);
    assert.equal(onDisk.courses.length, 1);
    assert.equal(onDisk.assignments.length, 1);

    const updated = store.updateTodo(added.id, { completed: true, title: "已修改", color: "#FF0000" });
    assert.equal(updated.completed, true);
    assert.equal(updated.title, "已修改");
    assert.equal(updated.note, "备注");
    assert.equal(updated.color, "#ff0000");
    assert.equal(store.updateTodo("todo:missing", { completed: true }), null);
    assert.equal(store.deleteTodo("todo:missing"), false);
    assert.equal(store.deleteTodo("manual:1"), false);

    const reloaded = new LocalStore(file);
    assert.equal(reloaded.listCourses().length, 1);
    assert.equal(reloaded.listAssignments().length, 1);
    assert.equal(reloaded.listManualTasks().length, 1);
    assert.equal(reloaded.listTodos().length, 1);
    assert.equal(reloaded.listTodos()[0].completed, true);
    assert.equal(reloaded.listTodos()[0].color, "#ff0000");
    const copy = reloaded.listTodos();
    copy[0].title = "外部修改";
    assert.equal(reloaded.listTodos()[0].title, "已修改");
    assert.equal(reloaded.deleteTodo(added.id), true);
    assert.equal(reloaded.listTodos().length, 0);

    reloaded.clearAll();
    assert.equal(reloaded.listCourses().length, 0);
    assert.equal(reloaded.listAssignments().length, 0);
    assert.equal(reloaded.listManualTasks().length, 0);
    assert.equal(reloaded.listTodos().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("todo store refuses to write a future schema", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-todo-readonly-"));
  try {
    const file = path.join(dir, "store.json");
  const content = JSON.stringify({ schemaVersion: 5, courses: [], assignments: [] });
    fs.writeFileSync(file, content, "utf8");
    const store = new LocalStore(file);
    assert.equal(store.readOnly, true);
    assert.throws(() => store.addTodo({ date: "2026-12-01", title: "不会写入" }), /版本|不可写/);
    assert.equal(fs.readFileSync(file, "utf8"), content);
    assert.equal(store.listTodos().length, 0);
    assert.throws(() => store.addManualTask({ title: "不会写入" }), /版本|不可写/);
    assert.throws(() => store.deleteManualTask("manual:missing"), /版本|不可写/);
    assert.throws(() => store.mergeCourses([{ id: "c1" }]), /版本|不可写/);
    assert.throws(() => store.clearAll(), /版本|不可写/);
    assert.equal(store.listManualTasks().length, 0);
    assert.equal(store.listCourses().length, 0);
    assert.equal(fs.readFileSync(file, "utf8"), content);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("habit rules honor versioned weekly schedules and archive dates", () => {
  const habit = {
    scheduleVersions: [
      { effectiveFrom: "2026-12-01", frequency: "weekly", weekdays: [1, 3, 5] },
      { effectiveFrom: "2026-12-15", frequency: "daily", weekdays: [] },
    ],
    archivedFromDate: "2026-12-20",
  };
  assert.equal(habitUtils.isScheduled(habit, "2026-12-14"), true);
  assert.equal(habitUtils.isScheduled(habit, "2026-12-13"), false);
  assert.equal(habitUtils.isScheduled(habit, "2026-12-16"), true);
  assert.equal(habitUtils.isScheduled(habit, "2026-12-20"), false);
  const paused = {
    scheduleVersions: [{ effectiveFrom: "2026-12-01", frequency: "daily", weekdays: [] }],
    archivePeriods: [{ from: "2026-12-10", to: "2026-12-15" }],
  };
  assert.equal(habitUtils.isScheduled(paused, "2026-12-14"), false);
  assert.equal(habitUtils.isScheduled(paused, "2026-12-15"), true);
  assert.throws(() => habitUtils.normalizeHabitInput({
    title: "散步", startDate: "2026-12-14",
    schedule: { frequency: "weekly", weekdays: [] },
  }, "2026-12-14"), /至少选择/);
});

test("habit progress skips rest days and leaves an open today out of the streak", () => {
  const habit = { id: "habit:example", scheduleVersions: [
    { effectiveFrom: "2026-12-01", frequency: "weekly", weekdays: [1, 3, 5] },
  ] };
  const checkins = ["2026-12-07", "2026-12-09"].map((date) => ({ habitId: habit.id, date }));
  const stats = habitProgress(habit, checkins, "2026-12-11");
  assert.equal(stats.streak, 2);
  assert.equal(stats.planned, 4);
  assert.equal(stats.completed, 2);
});

test("habit store migrates schema 3, keeps checkins unique and clears them", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-habit-store-"));
  try {
    const file = path.join(dir, "store.json");
    fs.writeFileSync(file, JSON.stringify({
      schemaVersion: 3, courses: [{ id: "c1" }], assignments: [],
      manualTasks: [], todos: [], settings: { keep: true },
    }));
    const store = new LocalStore(file);
    assert.equal(store.listCourses().length, 1);
    assert.equal(store.listHabits().length, 0);
    const habit = store.addHabit({
      title: "阅读", note: "", scheduleVersions: [
        { effectiveFrom: "2026-12-14", frequency: "daily", weekdays: [] },
      ],
    });
    const first = store.setHabitCheckin(habit.id, "2026-12-14", true);
    const again = store.setHabitCheckin(habit.id, "2026-12-14", true);
    assert.equal(first.id, again.id);
    assert.equal(store.listHabitCheckins(habit.id).length, 1);
    const disk = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(disk.schemaVersion, 4);
    assert.equal(disk.courses.length, 1);
    assert.equal(disk.settings.keep, true);
    store.clearAll();
    assert.equal(store.listHabits().length, 0);
    assert.equal(store.listHabitCheckins().length, 0);
    assert.equal(store.getSetting("keep"), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("habit modules remain optional and default widget selection stays unchanged", () => {
  assert.deepEqual(desktopSettingsUtil.normalizeWidgetModules(null), ["weather", "suggestions", "todo", "timeline"]);
  assert.deepEqual(
    desktopSettingsUtil.normalizeWidgetModules(["weather", "checkins", "habits", "checkins", "unknown"]),
    ["weather", "checkins", "habits"],
  );
});


test("V5 daily widget supports bounded geometry and rejects invalid positions", () => {
  const settings = desktopSettingsUtil.normalizeDesktopWidgets(null);
  assert.deepEqual(settings.enabled, { daily: true });
  assert.equal(settings.state.daily.width, 460);
  assert.equal(settings.state.daily.height, 720);
  assert.equal(settings.view.todoRange, "today");
  assert.equal(settings.view.timelineRange, "week");
  assert.equal(settings.view.fontPercentOverride, null);
  assert.deepEqual(settings.view.modules, ["weather", "suggestions", "todo", "timeline"]);
  assert.equal(settings.desktopIntegration.enabled, true);
  assert.equal(settings.settingsVersion, 5);

  const bounds = desktopSettingsUtil.normalizeWidgetBounds("daily", {
    x: "not-a-number",
    y: null,
    width: -50,
    height: 99999,
    collapsed: "yes",
  });
  assert.equal(bounds.x, null);
  assert.equal(bounds.y, null);
  assert.equal(bounds.width, desktopSettingsUtil.WIDGET_META.daily.minWidth);
  assert.equal(bounds.height, desktopSettingsUtil.WIDGET_META.daily.maxHeight);
  assert.equal(bounds.collapsed, false);
  assert.throws(() => desktopSettingsUtil.normalizeWidgetBounds("gantt", null), /未知桌面组件/);
  assert.throws(() => desktopSettingsUtil.normalizeWidgetBounds("unknown", null), /未知桌面组件/);
});

test("V4 daily widget bounds return to a visible display after it is removed", () => {
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const secondary = { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 1040 } };
  const visible = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: 2000, y: 100, width: 900, height: 900, collapsed: false },
    [primary, secondary],
    1,
  );
  assert.equal(visible.x, 2000);
  assert.equal(visible.y, 100);

  const moved = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: 2500, y: 100, width: 900, height: 900, collapsed: false },
    [primary],
    1,
  );
  assert.equal(moved.x, 996);
  assert.equal(moved.y, 24);

  const oversized = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: 100, y: 100, width: 5000, height: 5000, collapsed: false },
    [primary],
    1,
  );
  assert.equal(oversized.width, desktopSettingsUtil.WIDGET_META.daily.maxWidth);
  assert.equal(oversized.height, 1040);
});

test("target-display selection handles negative origins and small work areas", () => {
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const left = { id: 2, workArea: { x: -1280, y: 0, width: 1280, height: 1024 } };
  const onLeft = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: -1200, y: 100, width: 460, height: 720, collapsed: false },
    [primary, left],
    1,
  );
  assert.equal(onLeft.x, -1200);
  assert.equal(onLeft.width, 460);
  assert.equal(onLeft.height, 720);

  const tiny = { id: 3, workArea: { x: 0, y: 0, width: 320, height: 500 } };
  const small = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: 0, y: 0, width: 900, height: 1200, collapsed: false },
    [tiny],
    3,
  );
  assert.equal(small.width, 320);
  assert.equal(small.height, 500);

  // The saved expanded size is not rewritten by the small display.
  const tall = { id: 4, workArea: { x: 0, y: 0, width: 1920, height: 1400 } };
  const large = desktopSettingsUtil.resolveWidgetBounds(
    "daily",
    { x: 0, y: 0, width: 900, height: 1200, collapsed: false },
    [tall],
    4,
  );
  assert.equal(large.width, 900);
  assert.equal(large.height, 1200);
});

test("V2 to V5 migration preserves position, collapse and known size", () => {
  const migrated = desktopSettingsUtil.migrateDesktopWidgets({
    settingsVersion: 2,
    enabled: { daily: true },
    state: { daily: { x: 321, y: 123, width: 900, height: 1100, collapsed: true } },
    view: { todoRange: "recent", timelineRange: "range30" },
    desktopIntegration: { enabled: false },
  });
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.settings.settingsVersion, 5);
  assert.deepEqual(migrated.settings.state.daily, { x: 321, y: 123, width: 900, height: 1100, collapsed: true });
  assert.deepEqual(migrated.settings.view, {
    todoRange: "recent",
    timelineRange: "range30",
    fontPercentOverride: null,
    modules: ["weather", "suggestions", "todo", "timeline"],
  });
  assert.equal(migrated.settings.desktopIntegration.enabled, false);
  assert.equal(desktopSettingsUtil.migrateDesktopWidgets(migrated.settings).migrated, false);
});

test("V1 three-widget settings migrate once into one daily widget", () => {
  const v1 = {
    enabled: { gantt: true, todo: true, daily: true },
    state: {
      gantt: { x: 10, y: 20, width: 480, height: 380, collapsed: false },
      todo: { x: 30, y: 40, width: 340, height: 430, collapsed: false },
      daily: { x: 50, y: 60, width: 360, height: 470, collapsed: true },
    },
  };
  const migrated = desktopSettingsUtil.migrateDesktopWidgets(v1);
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.settings.settingsVersion, 5);
  assert.deepEqual(migrated.settings.enabled, { daily: true });
  assert.equal(migrated.settings.state.daily.x, 50);
  assert.equal(migrated.settings.state.daily.y, 60);
  assert.equal(migrated.settings.state.daily.collapsed, true);
  assert.equal(migrated.settings.migrationNoticePending, true);
  assert.equal(migrated.settings.legacyV1.enabled.gantt, true);

  const again = desktopSettingsUtil.migrateDesktopWidgets(migrated.settings);
  assert.equal(again.migrated, false);
  assert.deepEqual(again.settings.enabled, { daily: true });
  assert.equal(again.settings.state.daily.x, 50);

  const onlyGantt = desktopSettingsUtil.migrateDesktopWidgets({
    enabled: { gantt: true, todo: false, daily: false, missing: undefined },
    state: { gantt: { x: 100, y: 120, width: 500, height: 400 }, todo: { x: 1, y: 2, width: 340, height: 430 }, daily: { x: 7, y: 8, width: 360, height: 470 } },
  });
  assert.deepEqual(onlyGantt.settings.enabled, { daily: true });
  assert.equal(onlyGantt.settings.state.daily.x, 100);
  assert.equal(onlyGantt.settings.state.daily.height, 640);

  const allOff = desktopSettingsUtil.migrateDesktopWidgets({
    enabled: { gantt: false, todo: false, daily: false },
    state: {},
  });
  assert.deepEqual(allOff.settings.enabled, { daily: false });

  const partialEnabled = desktopSettingsUtil.migrateDesktopWidgets({ enabled: { gantt: true } });
  assert.deepEqual(partialEnabled.settings.enabled, { daily: true });

  const future = desktopSettingsUtil.migrateDesktopWidgets({ settingsVersion: 99, enabled: { daily: false } });
  assert.equal(future.blocked, true);
  assert.match(future.warning, /版本/);
});

test("V3 to V4 migration keeps expanded size and is idempotent", () => {
  const migrated = desktopSettingsUtil.migrateDesktopWidgets({
    settingsVersion: 3,
    enabled: { daily: true },
    state: { daily: { x: -120, y: 50, width: 460, height: 720, collapsed: false } },
    view: { todoRange: "recent", timelineRange: "range30" },
    desktopIntegration: { enabled: true },
  });
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.settings.settingsVersion, 5);
  assert.deepEqual(migrated.settings.state.daily, { x: -120, y: 50, width: 460, height: 720, collapsed: false });
  const again = desktopSettingsUtil.migrateDesktopWidgets(migrated.settings);
  assert.equal(again.migrated, false);
  assert.deepEqual(again.settings.state.daily, migrated.settings.state.daily);
});

test("V4 to V5 migration keeps the layout and adds module/font defaults without a merge notice", () => {
  const migrated = desktopSettingsUtil.migrateDesktopWidgets({
    settingsVersion: 4,
    enabled: { daily: true },
    state: { daily: { x: 11, y: 22, width: 500, height: 700, collapsed: false } },
    view: { todoRange: "recent", timelineRange: "range30" },
    desktopIntegration: { enabled: false },
  });
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.hadLegacy, false);
  assert.equal(migrated.settings.settingsVersion, 5);
  assert.deepEqual(migrated.settings.state.daily, { x: 11, y: 22, width: 500, height: 700, collapsed: false });
  assert.deepEqual(migrated.settings.view, {
    todoRange: "recent",
    timelineRange: "range30",
    fontPercentOverride: null,
    modules: ["weather", "suggestions", "todo", "timeline"],
  });
  assert.equal(migrated.settings.migrationNoticePending, false);
  assert.equal(migrated.settings.desktopIntegration.enabled, false);
  const again = desktopSettingsUtil.migrateDesktopWidgets(migrated.settings);
  assert.equal(again.migrated, false);
});

test("module lists keep order, drop duplicates and preserve an explicit empty layout", () => {
  assert.deepEqual(
    desktopSettingsUtil.normalizeWidgetModules(undefined),
    ["weather", "suggestions", "todo", "timeline"],
  );
  assert.deepEqual(
    desktopSettingsUtil.normalizeWidgetModules(["todo", "weather", "todo", "bogus", 3, ""]),
    ["todo", "weather"],
  );
  assert.deepEqual(desktopSettingsUtil.normalizeWidgetModules([]), []);
  assert.deepEqual(
    desktopSettingsUtil.normalizeWidgetModules("weather"),
    ["weather", "suggestions", "todo", "timeline"],
  );
  const stored = desktopSettingsUtil.normalizeDesktopWidgets({
    settingsVersion: 5,
    view: { modules: [], fontPercentOverride: 999 },
  });
  assert.deepEqual(stored.view.modules, []);
  assert.equal(stored.view.fontPercentOverride, null);
});

test("font percentage writes accept only ten-percent steps inside 80-150", () => {
  assert.equal(desktopSettingsUtil.validateFontPercent(100), 100);
  assert.equal(desktopSettingsUtil.validateFontPercent("150"), 150);
  assert.throws(() => desktopSettingsUtil.validateFontPercent(125), /字号/);
  assert.throws(() => desktopSettingsUtil.validateFontPercent(70), /字号/);
  assert.throws(() => desktopSettingsUtil.validateFontPercent("big"), /字号/);
  assert.deepEqual(desktopSettingsUtil.normalizeAppearance({ fontPercent: 200 }), { fontPercent: 100 });
  assert.deepEqual(desktopSettingsUtil.normalizeAppearance({ fontPercent: 120 }), { fontPercent: 120 });
  assert.deepEqual(desktopSettingsUtil.normalizeAppearance(null), { fontPercent: 100 });
});

test("visibility filters by course and direct assignment while keeping local data", () => {
  const courses = [{ id: "A", title: "同名课" }, { id: "B", title: "同名课" }];
  const assignments = [
    { id: "A1", courseId: "A", title: "同名作业" },
    { id: "A2", courseId: "A", title: "同名作业" },
    { id: "B1", courseId: "B", title: "同名作业" },
    { id: "M1", courseId: "manual", title: "本地事项" },
  ];
  const ids = (items) => items.map((item) => item.id);
  const filter = (visibility, courseId = null) =>
    ids(visibilityUtil.filterAssignments(assignments, visibility, courseId));

  assert.deepEqual(filter({ hiddenAssignmentIds: ["A1"] }), ["A2", "B1", "M1"]);
  assert.deepEqual(filter({ hiddenCourseIds: ["A"], hiddenAssignmentIds: ["A1"] }), ["B1", "M1"]);
  // Restoring the course exposes A2 but keeps the direct A1 choice.
  assert.deepEqual(filter({ hiddenAssignmentIds: ["A1"] }), ["A2", "B1", "M1"]);
  assert.deepEqual(filter({}), ["A1", "A2", "B1", "M1"]);
  assert.deepEqual(filter({}, "A"), ["A1", "A2"]);
  assert.deepEqual(
    ids(visibilityUtil.filterCourses(courses, { hiddenCourseIds: ["A"] })),
    ["B"],
  );
});

test("visibility catalog reports course and direct sources plus evicted-id stubs", () => {
  const courses = [{ id: "A", title: "课程 A" }, { id: "B", title: "课程 B" }];
  const assignments = [
    { id: "A1", courseId: "A", title: "A1", courseName: "课程 A", status: "未完成" },
    { id: "A2", courseId: "A", title: "A2", courseName: "课程 A", status: "未完成" },
    { id: "B1", courseId: "B", title: "B1", courseName: "课程 B", status: "未完成" },
  ];
  const catalog = visibilityUtil.buildVisibilityCatalog(courses, assignments, {
    hiddenCourseIds: ["A", "course-gone"],
    hiddenAssignmentIds: ["A1", "assignment-gone"],
  });
  const byId = (id) => catalog.assignments.find((row) => row.id === id);
  assert.equal(byId("A1").hiddenByCourse, true);
  assert.equal(byId("A1").hiddenDirectly, true);
  assert.equal(byId("A2").hiddenByCourse, true);
  assert.equal(byId("A2").hiddenDirectly, false);
  assert.equal(byId("B1").hidden, false);
  assert.equal(byId("assignment-gone").missing, true);
  assert.equal(catalog.courses.find((row) => row.id === "course-gone").missing, true);
  assert.equal(catalog.hiddenCourseCount, 2);
  assert.equal(catalog.hiddenDirectAssignmentCount, 2);
});

test("failed setting writes restore the previous value and timestamp", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-settings-"));
  const file = path.join(dir, "store.json");
  try {
    const store = new LocalStore(file);
    store.setSetting("keep", "old");
    const updatedAt = store.state.updatedAt;
    store.save = () => {
      store.state.updatedAt = "mutated";
      throw new Error("disk full");
    };
    assert.throws(() => store.setSetting("keep", "new"), /disk full/);
    assert.equal(store.getSetting("keep"), "old");
    assert.equal(store.state.updatedAt, updatedAt);
    assert.throws(() => store.setSetting("fresh", 1), /disk full/);
    assert.equal(store.getSetting("fresh"), null);
    assert.equal(store.state.updatedAt, updatedAt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("widget view and module writes only touch their own fields", () => {
  let current = desktopSettingsUtil.normalizeDesktopWidgets(null);
  const manager = new WidgetManager({
    getWidgets: () => current,
    persistWidgets: (next) => {
      current = desktopSettingsUtil.normalizeDesktopWidgets(next);
    },
    onStateChanged: () => {},
  });

  manager.updateView({ todoRange: "recent" });
  assert.equal(manager.settings().view.todoRange, "recent");
  assert.deepEqual(manager.settings().view.modules, ["weather", "suggestions", "todo", "timeline"]);

  // Adding an existing module is idempotent.
  manager.changeWidgetModule({ op: "add", id: "weather" });
  assert.deepEqual(manager.settings().view.modules, ["weather", "suggestions", "todo", "timeline"]);

  manager.changeWidgetModule({ op: "remove", id: "weather" });
  assert.deepEqual(manager.settings().view.modules, ["suggestions", "todo", "timeline"]);
  manager.changeWidgetModule({ op: "add", id: "weather" });
  assert.deepEqual(manager.settings().view.modules, ["suggestions", "todo", "timeline", "weather"]);
  manager.changeWidgetModule({ op: "move", id: "weather", beforeId: "suggestions" });
  assert.deepEqual(manager.settings().view.modules, ["weather", "suggestions", "todo", "timeline"]);
  manager.changeWidgetModule({ op: "move", id: "weather", beforeId: null });
  assert.deepEqual(manager.settings().view.modules, ["suggestions", "todo", "timeline", "weather"]);

  // A stale move cannot resurrect a removed module.
  manager.changeWidgetModule({ op: "remove", id: "weather" });
  manager.changeWidgetModule({ op: "move", id: "weather", beforeId: "todo" });
  assert.deepEqual(manager.settings().view.modules, ["suggestions", "todo", "timeline"]);

  assert.throws(() => manager.changeWidgetModule({ op: "add", id: "unknown" }), /未知模块/);
  assert.throws(() => manager.changeWidgetModule({ op: "explode", id: "todo" }), /未知的模块操作/);
  assert.throws(() => manager.updateView({ modules: [] }), /模块布局/);
  assert.throws(() => manager.updateView({ fontPercentOverride: 125 }), /字号/);
  manager.updateView({ fontPercentOverride: 130 });
  assert.equal(manager.settings().view.fontPercentOverride, 130);
  assert.equal(manager.settings().view.todoRange, "recent");
  manager.updateView({ fontPercentOverride: null });
  assert.equal(manager.settings().view.fontPercentOverride, null);
});

test("display-edge snapping works on four sides, corners, negative coordinates and thresholds", () => {
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 2, bounds: { x: -1280, y: 0, width: 1280, height: 1024 } },
  ];
  const snap = (bounds) => desktopSettingsUtil.snapBoundsToDisplay(bounds, displays, 12);
  assert.deepEqual(snap({ x: 8, y: 8, width: 400, height: 500 }), { x: 0, y: 0, width: 400, height: 500 });
  assert.deepEqual(snap({ x: 1512, y: 572, width: 400, height: 500 }), { x: 1520, y: 580, width: 400, height: 500 });
  assert.deepEqual(snap({ x: -1272, y: 516, width: 400, height: 500 }), { x: -1280, y: 524, width: 400, height: 500 });
  assert.deepEqual(snap({ x: 500, y: 300, width: 400, height: 500 }), { x: 500, y: 300, width: 400, height: 500 });
  assert.deepEqual(snap({ x: 13, y: 13, width: 400, height: 500 }), { x: 13, y: 13, width: 400, height: 500 });
});

test("V4 geometry clamps variable sizes and display-bounds coordinates", () => {
  const small = desktopSettingsUtil.normalizeWidgetBounds("daily", { width: 100, height: 100 });
  assert.equal(small.width, 360);
  assert.equal(small.height, 640);
  const large = desktopSettingsUtil.normalizeWidgetBounds("daily", { width: 9999, height: 9999 });
  assert.equal(large.width, 900);
  assert.equal(large.height, 1200);
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 2, bounds: { x: -1280, y: 0, width: 1280, height: 1024 } },
  ];
  assert.deepEqual(
    desktopSettingsUtil.clampBoundsToDisplay({ x: -20, y: -20, width: 400, height: 500 }, displays),
    { x: 0, y: 0, width: 400, height: 500 },
  );
  assert.deepEqual(
    desktopSettingsUtil.clampBoundsToDisplay({ x: -1300, y: 600, width: 400, height: 500 }, displays),
    { x: -1280, y: 524, width: 400, height: 500 },
  );
});

test("launch course selection is all-on-first-run and respects an explicit empty choice", () => {
  const courses = [{ id: "c1" }, { id: "c2" }, { id: "c3" }];
  const first = desktopSettingsUtil.selectLaunchCourseIds(courses, {
    syncCourseIds: [],
    syncCourseIdsInitialized: false,
  });
  assert.deepEqual(first, { ids: ["c1", "c2", "c3"], initialized: true, changed: true });

  const explicit = desktopSettingsUtil.selectLaunchCourseIds(courses, {
    syncCourseIds: [],
    syncCourseIdsInitialized: true,
  });
  assert.deepEqual(explicit, { ids: [], initialized: true, changed: false });

  const subset = desktopSettingsUtil.selectLaunchCourseIds(
    [...courses, { id: "c4" }],
    { syncCourseIds: ["c2"], syncCourseIdsInitialized: true },
  );
  assert.deepEqual(subset, { ids: ["c2"], initialized: true, changed: false });
});

test("autostart argv is explicit and only suppresses the main window for OS startup", () => {
  assert.equal(startupUtil.isAutostartArgv(["--autostart"]), true);
  assert.equal(startupUtil.isAutostartArgv(["C:\\app.exe"]), false);
  assert.equal(startupUtil.shouldShowMainWindowOnStart({ autostart: false, startupSettings: {} }), true);
  assert.equal(startupUtil.shouldShowMainWindowOnStart({ autostart: true, startupSettings: { showMainWindowOnLaunch: false } }), false);
  assert.equal(startupUtil.shouldShowMainWindowOnStart({ autostart: true, startupSettings: { showMainWindowOnLaunch: true } }), true);
});

test("weather response normalization is bounded and keeps no request coordinates", () => {
  const weather = weatherProvider.normalizeOpenMeteoResponse(
    {
      current: {
        temperature_2m: 12.34,
        apparent_temperature: 10.1,
        weather_code: 61,
        precipitation: 0.26,
        is_day: 1,
      },
      daily: { precipitation_probability_max: [72.4] },
      timezone: "Asia/Shanghai",
    },
    "2026-12-01T04:00:00.000Z",
  );
  assert.equal(weather.condition, "小雨");
  assert.equal(weather.temperature, 12.3);
  assert.equal(weather.apparentTemperature, 10.1);
  assert.equal(weather.precipitationProbability, 72.4);
  assert.equal(weather.isDay, true);
  assert.equal(weather.fetchedAt, "2026-12-01T04:00:00.000Z");
  assert.equal(Object.prototype.hasOwnProperty.call(weather, "latitude"), false);
  assert.throws(() => weatherProvider.normalizeOpenMeteoResponse({ current: {} }), /有效天气数据/);

  const now = Date.parse("2026-12-01T04:00:00.000Z");
  assert.equal(weatherCache.shouldRefreshWeather("2026-12-01T03:50:00.000Z", now), false);
  assert.equal(weatherCache.shouldRefreshWeather("2026-12-01T03:40:00.000Z", now), true);
  assert.equal(weatherCache.weatherIsStale("2026-11-30T21:00:00.000Z", now), true);
});

test("daily recent tasks merge, exclude completed and sort deterministically", () => {
  const now = new Date(2026, 11, 1, 9, 0, 0);
  const assignments = [
    {
      id: "work:late",
      title: "B 作业",
      deadline: "2026-12-02 10:00",
      statusKind: "unfinished",
    },
    {
      id: "work:done",
      title: "已完成",
      deadline: "2026-12-01 10:00",
      statusKind: "completed",
    },
    {
      id: "work:same",
      title: "A 作业",
      deadline: "2026-12-02 10:00",
      statusKind: "pendingReview",
      status: "待批阅",
    },
    {
      id: "work:dateonly",
      title: "只有日期",
      deadline: "2026-12-01",
      statusKind: "unfinished",
    },
  ];
  const manualTasks = [
    { id: "manual:1", title: "学习任务", startTime: "2026-12-01 08:00", endTime: "2026-12-02 10:00" },
  ];
  const recent = collectRecentItems({ assignments, manualTasks, now, limit: 3 });
  assert.deepEqual(recent.map((item) => item.id), ["work:dateonly", "work:same", "work:late"]);
  assert.equal(recent[0].precise, false);
  assert.equal(recent[1].sourceLabel, "作业");
});

test("daily suggestions obey weather, countdown and todo boundaries", () => {
  const now = new Date(2026, 11, 1, 12, 0, 0);
  const fetchedAt = now.toISOString();
  const tasks = [
    {
      id: "work:soon",
      title: "四小时后",
      deadlineMs: now.getTime() + 3.2 * 60 * 60 * 1000,
      precise: true,
      statusKind: "unfinished",
    },
    {
      id: "work:day",
      title: "二十四小时后",
      deadlineMs: now.getTime() + 24 * 60 * 60 * 1000,
      precise: true,
      statusKind: "unfinished",
    },
    {
      id: "work:over",
      title: "刚刚过期",
      deadlineMs: now.getTime() - 60 * 1000,
      precise: true,
      statusKind: "unfinished",
    },
    {
      id: "work:far",
      title: "超过一天",
      deadlineMs: now.getTime() + 24 * 60 * 60 * 1000 + 1,
      precise: true,
      statusKind: "unfinished",
    },
    {
      id: "work:done",
      title: "已完成",
      deadlineMs: now.getTime() + 60 * 60 * 1000,
      precise: true,
      statusKind: "completed",
    },
  ];
  const todos = [
    { id: "todo:1", title: "写报告", date: "2026-12-01", completed: false, createdAt: "2026-12-01T01:00:00.000Z" },
    { id: "todo:2", title: "复习", date: "2026-12-01", completed: true },
    { id: "todo:3", title: "明天", date: "2026-12-02", completed: false },
  ];
  const weather = {
    fetchedAt,
    weatherCode: 61,
    temperature: 10,
    apparentTemperature: 5,
    precipitation: 0.2,
    precipitationProbability: 80,
  };
  const suggestions = buildDailySuggestions({ now, tasks, todos, weather });
  const texts = suggestions.map((item) => item.text);
  assert.ok(texts.includes("今天有降雨可能，出门记得带伞。"));
  assert.ok(texts.includes("体感较冷，注意添衣。"));
  assert.ok(texts.some((text) => text.includes("四小时后") && text.includes("还有约 4 小时")));
  assert.ok(texts.some((text) => text.includes("二十四小时后") && text.includes("还有约 24 小时")));
  assert.ok(texts.some((text) => text.includes("刚刚过期") && text.includes("已截止")));
  assert.ok(texts.some((text) => text.includes("今天有 1 项待办：写报告")));
  assert.equal(texts.some((text) => text.includes("超过一天")), false);
  assert.equal(texts.some((text) => text.includes("已完成")), false);
  for (const item of suggestions) {
    assert.equal(item.source, "local-rule");
    assert.equal(item.status, "approved");
  }

  const noWeather = buildDailySuggestions({
    now,
    tasks: [],
    todos: [],
    weather: { ...weather, fetchedAt: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString() },
  });
  assert.deepEqual(noWeather, []);
});

test("settings writes respect the read-only schema guard", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-settings-readonly-"));
  try {
    const file = path.join(dir, "store.json");
    const content = JSON.stringify({ schemaVersion: 5, courses: [], assignments: [] });
    fs.writeFileSync(file, content, "utf8");
    const store = new LocalStore(file);
    assert.equal(store.readOnly, true);
    assert.throws(() => store.setSetting("desktopWidgets", {}), /版本|不可写/);
    assert.equal(fs.readFileSync(file, "utf8"), content);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("local suggestion provider is the only default and future candidates stay in review", () => {
  assert.deepEqual(defaultProviderRegistry.list().map((provider) => provider.id), ["local-rule"]);
  const local = defaultProviderRegistry.generate("local-rule", {
    now: new Date(2026, 11, 1, 12, 0, 0),
    tasks: [],
    todos: [],
    weather: null,
  });
  assert.deepEqual(local, []);
  assert.throws(() => defaultProviderRegistry.generate("model", {}), /未知建议 provider/);

  const pending = toPendingReview(
    { text: "模型候选文本", kind: "weather", relatedItemId: null, expiresAt: null },
    "future-model",
    new Date("2026-12-01T04:00:00.000Z"),
  );
  assert.equal(pending.status, "pending-review");
  assert.equal(pending.source, "provider");
  assert.deepEqual(approvedForCarousel([pending]), []);

  const approved = approveCandidate(
    pending,
    "用户确认后的文本",
    new Date("2026-12-01T04:05:00.000Z"),
  );
  assert.equal(approved.status, "approved");
  assert.equal(approved.text, "用户确认后的文本");
  assert.equal(approvedForCarousel([approved]).length, 1);

  const edited = editApprovedCandidate(approved, "再次修改", new Date("2026-12-01T04:10:00.000Z"));
  assert.equal(edited.status, "pending-review");
  assert.equal(edited.reviewedAt, null);
  assert.deepEqual(approvedForCarousel([edited]), []);
  assert.throws(() => approveCandidate(approved), /待审核/);
});

test("range gantt includes overlapping work and clips it to the requested window", () => {
  const start = new Date(2026, 11, 1);
  const model = buildRangeGantt({
    rangeStart: start,
    days: 30,
    assignments: [
      {
        id: "work:span",
        title: "跨月任务",
        startTime: "2026-11-28 09:00",
        deadline: "2026-12-03 12:00",
        statusKind: "unfinished",
      },
      {
        id: "work:inside",
        title: "范围内",
        startTime: "2026-12-10 09:00",
        deadline: "2026-12-10 10:00",
        statusKind: "completed",
      },
      {
        id: "work:outside",
        title: "范围外",
        startTime: "2027-01-10 09:00",
        deadline: "2027-01-10 10:00",
        statusKind: "unfinished",
      },
      { id: "work:unknown", title: "未知" },
    ],
    manualTasks: [
      { id: "manual:inside", title: "复习", tag: "数学", startTime: "2026-12-04 18:00", endTime: "2026-12-04 20:00" },
    ],
  });
  assert.deepEqual(model.rangeAssignments.map((item) => item.id), ["work:span", "work:inside"]);
  assert.deepEqual(model.unknownAssignments.map((item) => item.id), ["work:unknown"]);
  assert.equal(model.rangeManualTasks.length, 1);
  const span = model.tasks.find((task) => task.sourceId === "work:span");
  assert.equal(span.start, "2026-12-01 00:00");
  assert.equal(span.end, "2026-12-03 12:00");
  const manual = model.tasks.find((task) => task.sourceId === "manual:inside");
  assert.equal(manual.name, "[数学] 复习");
  assert.equal(manual.custom_class, "gantt-manual");
  assert.equal(model.tasks.some((task) => task.sourceId === "work:outside"), false);
});
