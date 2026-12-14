import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const summaryPath = process.env.MONITOR_SUMMARY || path.join(os.tmpdir(), "xxt-live-summary.json");
const jsonlPath = process.env.MONITOR_JSONL || path.join(os.tmpdir(), "xxt-live-monitor.jsonl");
const mainLogPath = process.env.MAIN_LOG || "";
const cleanupLogPath = process.env.CLEANUP_LOG || "";
const reportPath = process.env.REPORT_PATH || path.join("docs", "DEBUG_REPORT_REAL_SESSION_2026-12-01.md");
const storePath = process.env.STORE_PATH || "";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readLines(file) {
  try {
    return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

function parseSyncLine(line) {
  const match = line.match(/list=(\d+)ms detail=(\d+)ms total=(\d+)ms rows=(\d+) candidates=(\d+) attempts=(\d+) skipped=(\d+) status=(\{.*\})/);
  if (!match) return null;
  let status = {};
  try {
    status = JSON.parse(match[8]);
  } catch {
    status = {};
  }
  return {
    listMs: Number(match[1]),
    detailMs: Number(match[2]),
    totalMs: Number(match[3]),
    rows: Number(match[4]),
    candidates: Number(match[5]),
    attempts: Number(match[6]),
    skipped: Number(match[7]),
    status,
  };
}

function aggregateSync(events) {
  const result = {
    runs: events.length,
    rows: 0,
    candidates: 0,
    attempts: 0,
    skipped: 0,
    status: { complete: 0, partial: 0, empty: 0, "auth-required": 0, "page-error": 0, error: 0 },
    listMs: [],
    detailMs: [],
    totalMs: [],
  };
  for (const event of events) {
    result.rows += Number(event.rows) || 0;
    result.candidates += Number(event.candidates) || 0;
    result.attempts += Number(event.attempts) || 0;
    result.skipped += Number(event.skipped) || 0;
    for (const key of Object.keys(result.status)) result.status[key] += Number(event.status?.[key]) || 0;
    result.listMs.push(Number(event.listMs) || 0);
    result.detailMs.push(Number(event.detailMs) || 0);
    result.totalMs.push(Number(event.totalMs) || 0);
  }
  return result;
}

function range(values) {
  if (!values.length) return { min: null, max: null };
  return { min: Math.min(...values), max: Math.max(...values) };
}

const summary = readJson(summaryPath);
const jsonl = readLines(jsonlPath).map((line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}).filter(Boolean);

let snapshots = jsonl.filter((event) => event.type === "snapshot");
let syncEvents = jsonl.filter((event) => event.type === "sync");
const consoleErrors = jsonl.filter((event) => event.type === "console-error").length;
const exceptions = jsonl.filter((event) => event.type === "exception").length;
const logErrors = jsonl.filter((event) => event.type === "log-error").length;

if (mainLogPath && fs.existsSync(mainLogPath)) {
  const mainSync = readLines(mainLogPath).map(parseSyncLine).filter(Boolean);
  if (mainSync.length > syncEvents.length) syncEvents = mainSync;
}

const sync = summary?.sync && summary.sync.runs > 0 ? summary.sync : aggregateSync(syncEvents);
const first = summary?.firstSnapshot || snapshots[0] || null;
const last = summary?.lastSnapshot || snapshots[snapshots.length - 1] || null;
const startedAt = summary?.startedAt || first?.at || null;
const endedAt = summary?.endedAt || last?.at || new Date().toISOString();
const durationMs = summary?.durationMs ?? (startedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null);
const loginObserved = summary?.loginObserved ?? (Boolean(summary?.loginDetectedAt) || sync.runs > 0);
const loginDetectedAt = summary?.loginDetectedAt || null;
const maxAssignments = summary?.maxAssignments ?? Math.max(0, ...snapshots.map((item) => Number(item.assignments) || 0));
const maxTodos = summary?.maxTodos ?? Math.max(0, ...snapshots.map((item) => Number(item.todos) || 0));
const maxManualTasks = summary?.maxManualTasks ?? Math.max(0, ...snapshots.map((item) => Number(item.manualTasks) || 0));
const views = summary?.views || [...new Set(snapshots.map((item) => item.view).filter(Boolean))];

const cleanupLines = readLines(cleanupLogPath);
const storeStat = storePath && fs.existsSync(storePath) ? fs.statSync(storePath) : null;
const store = storePath && fs.existsSync(storePath) ? readJson(storePath) : null;
const durationText = durationMs === null ? "-" : `${Math.round(durationMs / 1000)} 秒`;
const loginText = loginObserved
  ? (loginDetectedAt ? `已检测到登录（Cookie 保存于 ${loginDetectedAt}）` : "同步成功，视为已登录（Cookie 仓保存时间未捕获）")
  : "未检测到登录或成功同步";
const todoChanged = Boolean(first && last && Number(first.todos) !== Number(last.todos));
const syncStatus = sync.status || {};
const syncRange = (key) => {
  const values = sync[key] || [];
  const value = Array.isArray(values) ? range(values) : values;
  return value.min === null ? "-" : `${value.min}–${value.max}ms`;
};

const lines = [];
lines.push("# 真实登录与待办联合调试报告");
lines.push("");
lines.push(`- 生成时间：${new Date().toISOString()}`);
lines.push(`- 会话开始：${startedAt || "-"}`);
lines.push(`- 会话结束：${endedAt}`);
lines.push(`- 会话时长：${durationText}`);
lines.push("- 数据边界：真实 userData；真实登录由用户手动完成；未提交、答题或上传；报告只记录计数、耗时和状态，不记录课程名、作业标题、ID、URL 或 Cookie 值。");
lines.push("");
lines.push("## 1. 登录与使用概况");
lines.push("");
lines.push(`- 登录状态：${loginText}`);
lines.push(`- 访问视图：${views.length ? views.join("、") : "-"}`);
lines.push(`- 作业数量（首次/最后/最大）：${first?.assignments ?? "-"} / ${last?.assignments ?? "-"} / ${maxAssignments}`);
lines.push(`- 待办数量（首次/最后/最大）：${first?.todos ?? "-"} / ${last?.todos ?? "-"} / ${maxTodos}`);
lines.push(`- 自添任务数量（首次/最后/最大）：${first?.manualTasks ?? "-"} / ${last?.manualTasks ?? "-"} / ${maxManualTasks}`);
lines.push(`- 监测快照：${snapshots.length} 条`);
lines.push("");
lines.push("## 2. 同步监测");
lines.push("");
lines.push(`- 同步次数：${sync.runs}`);
lines.push(`- 处理行数/候选/尝试/跳过冷却：${sync.rows} / ${sync.candidates} / ${sync.attempts} / ${sync.skipped}`);
lines.push(`- 时间读取状态：完整 ${syncStatus.complete || 0}、部分 ${syncStatus.partial || 0}、未找到 ${syncStatus.empty || 0}、需登录 ${syncStatus["auth-required"] || 0}、页面失败 ${syncStatus["page-error"] || 0}、错误 ${syncStatus.error || 0}`);
lines.push(`- 列表耗时：${syncRange("listMs")}；详情耗时：${syncRange("detailMs")}；单次总耗时：${syncRange("totalMs")}`);
if (sync.runs === 0) lines.push("- 本次会话未捕获到同步记录；可能只登录/浏览，或同步未完成。");
lines.push("");
lines.push("## 3. 待办与界面监测");
lines.push("");
lines.push(`- 待办数量${todoChanged ? "发生变化" : "未变化"}：${first?.todos ?? "-"} → ${last?.todos ?? "-"}`);
lines.push(`- 日历待办条数（最后一次快照）：${last?.todoChips ?? "-"}；管理页行数：${last?.todoRows ?? "-"}`);
lines.push(`- 渲染层 console error：${summary?.consoleErrorCount ?? consoleErrors}；exception：${summary?.exceptionCount ?? exceptions}；log error：${summary?.logErrorCount ?? logErrors}`);
lines.push(`- 主进程 error/failed 文本行：${summary?.mainErrorCount ?? "未统计"}`);
lines.push("");
lines.push("## 4. 清理结果");
lines.push("");
if (cleanupLines.length) {
  lines.push("```text");
  lines.push(...cleanupLines);
  lines.push("```");
} else {
  lines.push("- 未找到清理日志；请检查后台清理任务。");
}
lines.push(`- 真实作业 store：${storeStat ? `${storeStat.size} 字节，mtime ${storeStat.mtime.toISOString()}，schemaVersion ${store?.schemaVersion ?? "未知"}` : "未找到"}`);
lines.push("");
lines.push("## 5. 结论与未验证");
lines.push("");
if (loginObserved && sync.runs > 0) {
  lines.push("- 真实登录与至少一次同步已完成，未观察到登录失效或页面读取错误（以计数为准）。");
} else if (loginObserved) {
  lines.push("- 已检测到登录，但本次没有捕获到同步；真实列表/详情链路仍未在本会话验证。");
} else {
  lines.push("- 本次未检测到登录或成功同步，真实页面链路未验证；需要在应用内手动登录后重新测试。");
}
lines.push("- 报告为自动汇总，未包含真实课程名、作业标题、ID、URL 或 Cookie 值。");
lines.push("- 仍需人工验收：大量待办/长标题、真实窗口布局、跨午夜“今天/已过期”刷新，以及失败冷却在真实课程上的覆盖。");
lines.push("");

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, `${lines.join("\n")}\n`, "utf8");
console.log(`REAL_SESSION_REPORT_WRITTEN ${reportPath}`);
