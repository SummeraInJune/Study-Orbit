import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.DEBUG_CDP_PORT || 9242);
const outputDir = process.env.DEBUG_DIAG_DIR || os.tmpdir();
const jsonlPath = path.join(outputDir, "xxt-exception-diagnostic.jsonl");
const summaryPath = path.join(outputDir, "xxt-exception-summary.json");
const humanPath = path.join(outputDir, "xxt-exception-diagnostic.log");
const pollMs = Math.max(1000, Number(process.env.DEBUG_DIAG_POLL_MS) || 1800);

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(jsonlPath, "");
fs.writeFileSync(humanPath, "");

const startedAt = new Date().toISOString();
const startedMs = Date.now();
let finished = false;
let socket = null;
let nextId = 0;
const pending = new Map();
const contexts = new Map();
const cdpExceptions = [];
const consoleErrors = [];
const logErrors = [];
const inPageErrors = [];
const unhandledRejections = [];
let actions = 0;
let snapshots = 0;
let lastView = "";
let lastModal = "";
const started = Date.now();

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
    .slice(0, 2500);
}

function contextInfo(id) {
  const context = contexts.get(id);
  if (!context) return null;
  return {
    id,
    name: context.name || "",
    origin: context.origin || "",
    isDefault: context.isDefault === true,
  };
}

function installScript() {
  return `(() => {
    if (window.__xxtDiag) return true;
    const diag = { errors: [], rejections: [], actions: [] };
    window.__xxtDiag = diag;
    window.addEventListener("error", (event) => {
      diag.errors.push({
        at: new Date().toISOString(),
        message: String(event.message || ""),
        source: String(event.filename || ""),
        line: event.lineno || 0,
        column: event.colno || 0,
        stack: String(event.error && event.error.stack || "").slice(0, 2500),
      });
      if (diag.errors.length > 100) diag.errors.shift();
    });
    window.addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      diag.rejections.push({
        at: new Date().toISOString(),
        reason: String(reason && reason.stack || reason || "").slice(0, 2500),
      });
      if (diag.rejections.length > 100) diag.rejections.shift();
    });
    document.addEventListener("click", (event) => {
      const target = event.target;
      diag.actions.push({
        at: new Date().toISOString(),
        tag: target && target.tagName || "",
        className: target && typeof target.className === "string" ? target.className.slice(0, 160) : "",
        id: target && target.id || "",
      });
      if (diag.actions.length > 100) diag.actions.shift();
    }, true);
    return true;
  })()`;
}

function finalize(reason) {
  if (finished) return;
  finished = true;
  const groups = new Map();
  for (const item of cdpExceptions) {
    const firstFrame = item.frames?.[0];
    const key = `${item.className || "Error"} | ${item.text || ""} | ${firstFrame?.url || ""}:${firstFrame?.lineNumber ?? ""}`;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const summary = {
    startedAt,
    endedAt: new Date().toISOString(),
    durationMs: Date.now() - startedMs,
    stopReason: reason,
    snapshots,
    lastView,
    lastModal,
    cdpExceptionCount: cdpExceptions.length,
    consoleErrorCount: consoleErrors.length,
    logErrorCount: logErrors.length,
    inPageErrorCount: inPageErrors.length,
    unhandledRejectionCount: unhandledRejections.length,
    actionCount: actions,
    contexts: [...contexts.values()].map((context) => ({
      id: context.id,
      name: context.name,
      origin: context.origin,
      isDefault: context.isDefault === true,
    })),
    exceptionGroups: [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, count })),
    jsonlPath,
    humanLogPath: humanPath,
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");
  human(`summary written ${summaryPath}`);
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
socket.addEventListener("close", () => finalize("disconnected"));
socket.addEventListener("error", () => finalize("socket-error"));
process.on("SIGINT", () => finalize("sigint"));
process.on("SIGTERM", () => finalize("sigterm"));

socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
    return;
  }
  if (message.method === "Runtime.executionContextCreated") {
    const context = message.params.context;
    contexts.set(context.id, {
      id: context.id,
      name: context.name || "",
      origin: context.origin || "",
      isDefault: context.auxData?.isDefault === true,
    });
    append({ type: "context", at: new Date().toISOString(), context: contextInfo(context.id) });
    return;
  }
  if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails;
    const frames = (details.stackTrace?.callFrames || []).slice(0, 10).map((frame) => ({
      functionName: frame.functionName || "",
      url: frame.url || "",
      lineNumber: frame.lineNumber,
      columnNumber: frame.columnNumber,
    }));
    const record = {
      type: "cdp-exception",
      at: new Date().toISOString(),
      text: sanitize(details.text || ""),
      className: details.exception?.className || "",
      description: sanitize(details.exception?.description || ""),
      url: details.url || "",
      lineNumber: details.lineNumber,
      columnNumber: details.columnNumber,
      executionContextId: details.executionContextId,
      context: contextInfo(details.executionContextId),
      view: lastView,
      modal: lastModal,
      frames,
    };
    cdpExceptions.push(record);
    append(record);
    human(`cdp-exception view=${lastView || "-"} modal=${lastModal || "-"} class=${record.className} text=${record.text}`);
    return;
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    const record = {
      type: "console-error",
      at: new Date().toISOString(),
      view: lastView,
      modal: lastModal,
      text: sanitize(message.params.args.map((arg) => arg.value || arg.description || "").join(" ")),
    };
    consoleErrors.push(record);
    append(record);
    return;
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    const record = {
      type: "log-error",
      at: new Date().toISOString(),
      view: lastView,
      modal: lastModal,
      text: sanitize(message.params.entry.text),
    };
    logErrors.push(record);
    append(record);
  }
});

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
await evaluate(installScript());
human("exception diagnostic monitor started");

while (!finished) {
  try {
    const snapshot = await evaluate(`(() => {
      if (!window.__xxtDiag) return { diagMissing: true };
      const diag = window.__xxtDiag;
      const active = document.querySelector(".nav-item.active");
      let view = "";
      if (active) {
        const full = active.querySelector(".nav-label-full");
        const short = active.querySelector(".nav-label-short");
        view = full && getComputedStyle(full).display !== "none"
          ? full.textContent.trim()
          : (short?.textContent || active.textContent || "").trim();
      }
      const modal = document.querySelector(".work-detail-modal")
        ? "workDetail"
        : document.querySelector(".todo-editor-modal")
          ? "todoEditor"
          : document.querySelector(".todo-day-modal")
            ? "todoDay"
            : document.querySelector(".task-modal")
              ? "manualTask"
              : document.querySelector(".modal-backdrop")
                ? "modal"
                : "";
      return {
        at: new Date().toISOString(),
        view,
        modal,
        workRows: document.querySelectorAll(".work-row").length,
        todoRows: document.querySelectorAll(".todo-row").length,
        todoChips: document.querySelectorAll(".todo-chip").length,
        manualRows: document.querySelectorAll(".manual-row").length,
        ganttBars: document.querySelectorAll(".gantt-shell .bar-wrapper").length,
        errors: diag.errors.splice(0),
        rejections: diag.rejections.splice(0),
        actions: diag.actions.splice(0),
      };
    })()`);
    if (snapshot?.diagMissing) {
      await evaluate(installScript());
      continue;
    }
    snapshots += 1;
    lastView = snapshot.view;
    lastModal = snapshot.modal;
    actions += snapshot.actions.length;
    for (const error of snapshot.errors) {
      const record = { type: "window-error", view: lastView, modal: lastModal, ...error };
      inPageErrors.push(record);
      append(record);
      human(`window-error view=${lastView || "-"} modal=${lastModal || "-"} message=${sanitize(error.message)}`);
    }
    for (const rejection of snapshot.rejections) {
      const record = { type: "unhandled-rejection", view: lastView, modal: lastModal, ...rejection };
      unhandledRejections.push(record);
      append(record);
      human(`unhandled-rejection view=${lastView || "-"} modal=${lastModal || "-"}`);
    }
    append({
      type: "snapshot",
      at: snapshot.at,
      view: snapshot.view,
      modal: snapshot.modal,
      workRows: snapshot.workRows,
      todoRows: snapshot.todoRows,
      todoChips: snapshot.todoChips,
      manualRows: snapshot.manualRows,
      ganttBars: snapshot.ganttBars,
      actions: snapshot.actions,
    });
    human(`view=${snapshot.view || "-"} modal=${snapshot.modal || "-"} cdpExceptions=${cdpExceptions.length} windowErrors=${inPageErrors.length} rejections=${unhandledRejections.length}`);
  } catch (error) {
    append({ type: "monitor-error", at: new Date().toISOString(), text: sanitize(error.message) });
  }
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}

finalize("loop-ended");
