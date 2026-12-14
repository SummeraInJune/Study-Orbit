import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const port = Number(process.env.DEBUG_CDP_PORT || 9245);
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find((target) => target.type === "page" && target.url.includes("localhost:5181"));
if (!page) throw new Error(`Electron renderer target not found on ${port}`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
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

const result = await evaluate(`(async () => {
  const api = window.assignmentApi;
  const meta = await api.getMeta();
  const authStatus = await api.getAuthStatus();
  const restored = await api.restoreAuth();
  const auth = {
    storePath: meta.storePath,
    vaultHasCookies: authStatus.vault?.hasCookies === true,
    vaultHasCredentials: authStatus.vault?.hasCredentials === true,
    restoredCookies: restored.restored || 0,
    loggedIn: restored.loggedIn === true,
    cookieSaved: restored.cookieSaved || 0,
    cookieSaveError: Boolean(restored.cookieSaveError),
  };
  if (!auth.loggedIn) return { auth, stopped: "login-required" };

  const refreshStartedAt = Date.now();
  const refresh = await api.refreshCourses();
  const refreshMs = Date.now() - refreshStartedAt;
  const courses = await api.listCourses();
  const allAssignments = await api.listAssignments();
  const countByCourse = new Map();
  for (const item of allAssignments) {
    countByCourse.set(item.courseId, (countByCourse.get(item.courseId) || 0) + 1);
  }
  const ordered = courses
    .map((course, index) => ({ course, index, assignmentCount: countByCourse.get(course.id) || 0 }))
    .filter((entry) => entry.course.url)
    .sort((left, right) => right.assignmentCount - left.assignmentCount);

  await api.setSetting("maxWorksPerCourse", 3);
  await api.setSetting("autoReadWorkTime", true);

  const attempts = [];
  let chosen = null;
  let firstSync = null;
  for (const entry of ordered.slice(0, 2)) {
    const startedAt = Date.now();
    const sync = await api.syncWorks({
      id: entry.course.id,
      title: entry.course.title,
      url: entry.course.url,
    });
    const elapsedMs = Date.now() - startedAt;
    const summary = {
      courseIndex: entry.index,
      assignmentCountInStore: entry.assignmentCount,
      elapsedMs,
      ok: sync.ok === true,
      loginRequired: sync.loginRequired === true,
      added: sync.added || 0,
      updated: sync.updated || 0,
      skipped: sync.skipped || 0,
      evicted: sync.evicted || 0,
      timeRead: sync.timeRead || 0,
      timeFailed: sync.timeFailed || 0,
      timeSkipped: sync.timeSkipped || 0,
      timeStats: sync.timeStats || null,
      timings: sync.timings || null,
      stage: sync.stage || null,
      warningCount: Array.isArray(sync.timeWarnings) ? sync.timeWarnings.length : 0,
    };
    attempts.push(summary);
    if (sync.loginRequired) {
      return { auth, refresh: { ms: refreshMs, count: refresh.count || 0, added: refresh.added || 0, updated: refresh.updated || 0 }, attempts, stopped: "login-required-during-sync" };
    }
    if (sync.ok && (sync.added || sync.updated || sync.skipped || sync.timeRead || sync.timeSkipped)) {
      chosen = entry;
      firstSync = summary;
      break;
    }
  }
  if (!chosen) {
    return { auth, refresh: { ms: refreshMs, count: refresh.count || 0, added: refresh.added || 0, updated: refresh.updated || 0 }, attempts, stopped: "no-course-with-work" };
  }

  const secondStartedAt = Date.now();
  const secondRaw = await api.syncWorks({
    id: chosen.course.id,
    title: chosen.course.title,
    url: chosen.course.url,
  });
  const secondSync = {
    courseIndex: chosen.index,
    elapsedMs: Date.now() - secondStartedAt,
    ok: secondRaw.ok === true,
    loginRequired: secondRaw.loginRequired === true,
    added: secondRaw.added || 0,
    updated: secondRaw.updated || 0,
    skipped: secondRaw.skipped || 0,
    evicted: secondRaw.evicted || 0,
    timeRead: secondRaw.timeRead || 0,
    timeFailed: secondRaw.timeFailed || 0,
    timeSkipped: secondRaw.timeSkipped || 0,
    timeStats: secondRaw.timeStats || null,
    timings: secondRaw.timings || null,
    stage: secondRaw.stage || null,
    warningCount: Array.isArray(secondRaw.timeWarnings) ? secondRaw.timeWarnings.length : 0,
  };

  const courseAssignments = await api.listAssignments(chosen.course.id);
  const after = {
    courseAssignments: courseAssignments.length,
    withStart: courseAssignments.filter((item) => Boolean(item.startTime)).length,
    withDeadline: courseAssignments.filter((item) => Boolean(item.deadline)).length,
    completeTimes: courseAssignments.filter((item) => item.startTime && item.deadline).length,
    attemptStatus: courseAssignments.reduce((counts, item) => {
      const status = item.timeAttemptStatus || "none";
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {}),
  };

  return {
    auth,
    refresh: { ms: refreshMs, count: refresh.count || 0, added: refresh.added || 0, updated: refresh.updated || 0 },
    courses: { total: courses.length },
    selection: { courseIndex: chosen.index, assignmentCountInStore: chosen.assignmentCount, attemptsUsed: attempts.length },
    firstSync,
    secondSync,
    after,
  };
})()`);

const resultsPath = path.join(os.tmpdir(), "xxt-real-login-results.json");
fs.writeFileSync(resultsPath, JSON.stringify(result, null, 2), "utf8");
console.log(`DEBUG_REAL_LOGIN_RESULTS_FILE ${resultsPath}`);
console.log(JSON.stringify(result, null, 2));
socket.close();
