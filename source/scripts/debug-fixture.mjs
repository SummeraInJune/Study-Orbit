import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = path.join(os.tmpdir(), "xxt-electron-debug");
const userData = path.join(base, "userdata");
fs.rmSync(base, { recursive: true, force: true });
fs.mkdirSync(userData, { recursive: true });

const now = new Date();
const dayOffset = (now.getDay() + 6) % 7;
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset);
const pad = (value) => String(value).padStart(2, "0");
const at = (day, hour, minute = 0) => {
  const date = new Date(monday);
  date.setDate(date.getDate() + day);
  date.setHours(hour, minute, 0, 0);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const assignments = [
  {
    id: "mock:a1",
    title: "数组与循环练习",
    courseName: "程序设计基础",
    courseId: "mock:c1",
    status: "未完成",
    statusKind: "unfinished",
    startTime: at(0, 8),
    deadline: at(0, 12),
    timeSource: "detail",
    detailUrl: "",
  },
  {
    id: "mock:a2",
    title: "函数作业",
    courseName: "程序设计基础",
    courseId: "mock:c1",
    status: "待批阅",
    statusKind: "pendingReview",
    startTime: at(2, 14),
    deadline: at(2, 18),
    timeSource: "detail",
    detailUrl: "https://example.com/not-allowed",
  },
  {
    id: "mock:a3",
    title: "期中测试",
    courseName: "高等数学",
    courseId: "mock:c2",
    status: "已完成",
    statusKind: "completed",
    startTime: at(1, 0),
    deadline: at(1, 8),
    timeSource: "detail",
    detailUrl: "https://mooc1.chaoxing.com/mooc-ans/mooc2/work/view?workId=mock",
  },
  {
    id: "mock:a5",
    title: "长期课程项目",
    courseName: "英语",
    courseId: "mock:c3",
    status: "未完成",
    statusKind: "unfinished",
    startTime: at(-45, 0),
    deadline: at(50, 0),
    timeSource: "detail",
    detailUrl: "",
  },
  {
    id: "mock:a6",
    title: "时间未知作业",
    courseName: "英语",
    courseId: "mock:c3",
    status: "未完成",
    statusKind: "unfinished",
    detailUrl: "",
    timeAttemptAt: now.toISOString(),
    timeAttemptStatus: "empty",
  },
];

const manualTasks = [
  {
    id: "manual:mock-1",
    title: "复习线性代数",
    tag: "数学",
    startTime: at(3, 18),
    endTime: at(3, 20),
    color: "#a78bfa",
  },
];

const dateKey = (offset) => {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const todoTimestamp = (offsetMinutes) => new Date(now.getTime() - offsetMinutes * 60_000).toISOString();
const todos = [
  {
    id: "todo:mock-1",
    date: dateKey(0),
    title: "今日待办 A",
    note: "数学复习",
    color: "#8fb7ff",
    completed: false,
    createdAt: todoTimestamp(3),
    updatedAt: todoTimestamp(3),
  },
  {
    id: "todo:mock-2",
    date: dateKey(0),
    title: "今日待办 B",
    note: "",
    color: "#a78bfa",
    completed: true,
    createdAt: todoTimestamp(2),
    updatedAt: todoTimestamp(2),
  },
  {
    id: "todo:mock-3",
    date: dateKey(-1),
    title: "昨天未完成",
    note: "补交材料",
    color: "#fb7185",
    completed: false,
    createdAt: todoTimestamp(1),
    updatedAt: todoTimestamp(1),
  },
  {
    id: "todo:mock-4",
    date: dateKey(1),
    title: "明天待办",
    note: "英语",
    color: "#4ade80",
    completed: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  },
  {
    id: "todo:mock-5",
    date: dateKey(40),
    title: "下月待办",
    note: "",
    color: "#fbbf24",
    completed: false,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  },
];

const fixtureSettings = { autoReadWorkTime: false };
if (process.env.FIXTURE_V3_WIDGETS === "1") {
  fixtureSettings.desktopWidgets = {
    settingsVersion: 3,
    enabled: { daily: true },
    state: { daily: { x: 321, y: 123, width: 460, height: 720, collapsed: false } },
    view: { todoRange: "recent", timelineRange: "range30" },
    desktopIntegration: { enabled: true },
  };
}

if (process.env.FIXTURE_V1_WIDGETS === "1") {
  fixtureSettings.desktopWidgets = {
    enabled: { gantt: true, todo: true, daily: true },
    state: {
      gantt: { x: 20, y: 30, width: 480, height: 380, collapsed: false },
      todo: { x: 40, y: 50, width: 340, height: 430, collapsed: false },
      daily: { x: 60, y: 70, width: 360, height: 470, collapsed: true },
    },
  };
  fixtureSettings.startup = {
    launchAtLogin: false,
    showMainWindowOnLaunch: true,
    syncOnLaunch: false,
    syncCourseIds: ["mock:c1"],
    syncCourseIdsInitialized: true,
  };
  fixtureSettings.weather = {
    enabled: false,
    useLocation: false,
    manualCity: { id: "beijing", name: "北京" },
    lastLocation: null,
    cache: null,
    fetchedAt: null,
  };
  fixtureSettings.dailySuggestions = {
    rotationEnabled: false,
    intervalSeconds: 12,
    approvedExtensions: [],
  };
}

const state = {
  schemaVersion: 3,
  courses: [
    {
      id: "mock:c1",
      title: "程序设计基础",
      url: "https://mooc1.chaoxing.com/visit/stucoursemiddle?courseid=1",
      progress: "1/10",
    },
    {
      id: "mock:c2",
      title: "高等数学",
      url: "https://mooc1.chaoxing.com/visit/stucoursemiddle?courseid=2",
      progress: "2/10",
    },
  ],
  assignments,
  manualTasks,
  todos,
  syncLogs: [],
  settings: fixtureSettings,
  updatedAt: now.toISOString(),
};

fs.writeFileSync(path.join(userData, "assignment-assistant-store.json"), JSON.stringify(state, null, 2), "utf8");
console.log(userData);
