import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.DEBUG_CDP_PORT || 9242);
const mainLogPath = process.env.DEBUG_MAIN_LOG || "";
const outputDir = process.env.DEBUG_MONITOR_DIR || os.tmpdir();
const jsonlPath = path.join(outputDir, "xxt-live-monitor.jsonl");
const summaryPath = path.join(outputDir, "xxt-live-summary.json");
const humanPath = path.join(outputDir, "xxt-live-monitor.log");
const pollMs = Math.max(1000, Number(process.env.DEBUG_MONITOR_POLL_MS) || 2500);

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(jsonlPath, "");
fs.writeFileSync(humanPath, "");

const startedAt = new Date().toISOString();
const startedMs = Date.now();
let finished = false;
let socket = null;
let snapshots = 0;
let loginDetectedAt = null;
let firstSnapshot = null;
let lastSnapshot = null;
let maxAssignments = 0;
let maxTodos = 0;
let maxManualTasks = 0;
let consoleErrorCount = 0;
let exceptionCount = 0;
let logErrorCount = 0;
let mainErrorCount = 0;
let mainOffset = 0;
let mainCarry = "";
const views = new Set();
const sync = {
  runs: 0,
  rows: 0,
  candidates: 0,
  attempts: 0,
  skipped: 0,
  status: { complete: 0, partial: 0, empty: 0, "auth-required": 0, "page-error": 0, error: 0 },
  listMs: [],
  detailMs: [],
  totalMs: [],
};

function append(event) {
  fs.appendFileSync(jsonlPath, `${JSON.stringify(event)}\n`, "utf8");
}

function human(message) {
  fs.appendFileSync(humanPath, `${new Date().toISOString()} ${message}\n`, "utf8");
}

function sanitize(text) {
  return String(text || "")
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "<token>")
    .slice(0, 300);
}

function parseMainLog() {
  if (!mainLogPath || !fs.existsSync(mainLogPath)) return;
  const stat = fs.statSync(mainLogPath);
  if (stat.size <= mainOffset) return;
  const length = stat.size - mainOffset;
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(mainLogPath, "r");
  try {
    fs.readSync(fd, buffer, 0, length, mainOffset);
  } finally {
    fs.closeSync(fd);
  }
  mainOffset = stat.size;
  const text = mainCarry + buffer.toString("utf8");
  const lines = text.split(/\r?\n/);
  mainCarry = lines.pop() || "";
  for (const line of lines) {
    if (line.includes("[works:sync]")) {
      const match = line.match(/list=(\d+)ms detail=(\d+)ms total=(\d+)ms rows=(\d+) candidates=(\d+) attempts=(\d+) skipped=(\d+) status=(\{.*\})/);
      if (!match) continue;
      let status = {};
      try {
        status = JSON.parse(match[8]);
      } catch {
        status = {};
      }
      sync.runs += 1;
      sync.rows += Number(match[4]);
      sync.candidates += Number(match[5]);
      sync.attempts += Number(match[6]);
      sync.skipped += Number(match[7]);
      for (const key of Object.keys(sync.status)) sync.status[key] += Number(status[key] || 0);
      sync.listMs.push(Number(match[1]));
      sync.detailMs.push(Number(match[2]));
      sync.totalMs.push(Number(match[3]));
      append({
        type: "sync",
        at: new Date().toISOString(),
        listMs: Number(match[1]),
        detailMs: Number(match[2]),
        totalMs: Number(match[3]),
        rows: Number(match[4]),
        candidates: Number(match[5]),
        attempts: Number(match[6]),
        skipped: Number(match[7]),
        status,
      });
      human(`sync run=${sync.runs} list=${match[1]}ms detail=${match[2]}ms total=${match[3]}ms rows=${match[4]} candidates=${match[5]} attempts=${match[6]} skipped=${match[7]}`);
    } else if (/error|failed|exception/i.test(line) && !/DevTools listening/i.test(line)) {
      mainErrorCount += 1;
      append({ type: "main-error", at: new Date().toISOString(), text: sanitize(line) });
    }
  }
}

function range(values) {
  if (!values.length) return { min: null, max: null };
  return { min: Math.min(...values), max: Math.max(...values) };
}

function finalize(reason) {
  if (finished) return;
  finished = true;
  const summary = {
    startedAt,
    endedAt: new Date().toISOString(),
    durationMs: Date.now() - startedMs,
    stopReason: reason,
    snapshots,
    loginDetectedAt,
    loginObserved: Boolean(loginDetectedAt) || sync.runs > 0,
    firstSnapshot,
    lastSnapshot,
    maxAssignments,
    maxTodos,
    maxManualTasks,
    views: [...views],
    sync: {
      runs: sync.runs,
      rows: sync.rows,
      candidates: sync.candidates,
      attempts: sync.attempts,
      skipped: sync.skipped,
      status: sync.status,
      listMs: range(sync.listMs),
      detailMs: range(sync.detailMs),
      totalMs: range(sync.totalMs),
    },
    consoleErrorCount,
    exceptionCount,
    logErrorCount,
    mainErrorCount,
    jsonlPath,
    humanLogPath: humanPath,
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");
  human(`summary written: ${summaryPath}`);
  human(JSON.stringify(summary));
  try {
    socket?.close();
  } catch {
    // Ignore close errors.
  }
  process.exit(0);
}

async function connect() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((target) => target.type === "page" && target.url.includes("localhost:5181"));
      if (page) return page;
    } catch {
      // Electron may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Electron renderer target not found on port ${port}`);
}

const page = await connect();
socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    consoleErrorCount += 1;
    append({
      type: "console-error",
      at: new Date().toISOString(),
      text: sanitize(message.params.args.map((arg) => arg.value || arg.description || "").join(" ")),
    });
  }
  if (message.method === "Runtime.exceptionThrown") {
    exceptionCount += 1;
    const details = message.params.exceptionDetails;
    append({
      type: "exception",
      at: new Date().toISOString(),
      text: sanitize(details?.exception?.description || details?.text || "exception"),
    });
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    logErrorCount += 1;
    append({ type: "log-error", at: new Date().toISOString(), text: sanitize(message.params.entry.text) });
  }
});
socket.addEventListener("close", () => finalize("disconnected"));
socket.addEventListener("error", () => finalize("socket-error"));
process.on("SIGINT", () => finalize("sigint"));
process.on("SIGTERM", () => finalize("sigterm"));

function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result?.value;
}

await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
await send("Page.setWebLifecycleState", { state: "active" });
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Page.bringToFront");

human("monitor started");

while (!finished) {
  try {
    parseMainLog();
    const snapshot = await evaluate(`(async () => {
      const api = window.assignmentApi;
      const status = await api.getAuthStatus();
      const [assignments, todos, manualTasks] = await Promise.all([
        api.listAssignments(),
        api.listTodos(),
        api.listManualTasks(),
      ]);
      return {
        at: new Date().toISOString(),
        view: (() => {
          const active = document.querySelector(".nav-item.active");
          if (!active) return "";
          const full = active.querySelector(".nav-label-full");
          const short = active.querySelector(".nav-label-short");
          if (full && getComputedStyle(full).display !== "none") return full.textContent.trim();
          return (short?.textContent || active.textContent || "").trim();
        })(),
        assignments: assignments.length,
        todos: todos.length,
        manualTasks: manualTasks.length,
        ganttBars: document.querySelectorAll(".gantt-shell .bar-wrapper").length,
        todoChips: document.querySelectorAll(".todo-chip").length,
        todoRows: document.querySelectorAll(".todo-row").length,
        workRows: document.querySelectorAll(".work-row").length,
        vaultHasCookies: status.vault?.hasCookies === true,
        vaultHasCredentials: status.vault?.hasCredentials === true,
      };
    })()`);
    snapshots += 1;
    if (!firstSnapshot) firstSnapshot = snapshot;
    lastSnapshot = snapshot;
    maxAssignments = Math.max(maxAssignments, Number(snapshot.assignments) || 0);
    maxTodos = Math.max(maxTodos, Number(snapshot.todos) || 0);
    maxManualTasks = Math.max(maxManualTasks, Number(snapshot.manualTasks) || 0);
    if (snapshot.view) views.add(snapshot.view);
    if (!loginDetectedAt && snapshot.vaultHasCookies) {
      loginDetectedAt = snapshot.at;
      human("login detected: cookies saved to vault");
    }
    append({ type: "snapshot", ...snapshot });
    human(
      `view=${snapshot.view || "-"} assignments=${snapshot.assignments} todos=${snapshot.todos} manual=${snapshot.manualTasks} vaultCookies=${snapshot.vaultHasCookies}`,
    );
  } catch (error) {
    append({ type: "monitor-error", at: new Date().toISOString(), text: sanitize(error.message) });
  }
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}

finalize("loop-ended");
