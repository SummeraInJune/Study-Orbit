const { withHiddenPage } = require("./auth");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TAB_WAIT_TIMEOUT_MS = 12000;
const TAB_READY_GRACE_MS = 6000;
const FRAME_WAIT_TIMEOUT_MS = 15000;
const LIST_WAIT_TIMEOUT_MS = 8000;

const TAB_STATE_SCRIPT = `(() => {
  const title = (document.title || "").trim();
  const text = (document.body ? document.body.textContent : "").slice(0, 4000);
  const hasPassword = !!document.querySelector('input[type="password"]');
  const link = [...document.querySelectorAll("a[data-url]")].find((a) =>
    (a.getAttribute("data-url") || "").includes("/mooc2/work/list"));
  return {
    title,
    ready: document.readyState === "complete" && text.trim().length > 0,
    loginRequired: hasPassword || /用户登录|请登录/.test(title),
    hasWorkTab: Boolean(link),
  };
})()`;

const CLICK_WORK_TAB_SCRIPT = `(() => {
  const link = [...document.querySelectorAll("a[data-url]")].find((a) =>
    (a.getAttribute("data-url") || "").includes("/mooc2/work/list"));
  if (!link) return false;
  link.click();
  return true;
})()`;

function findWorkFrame(webContents) {
  const frames = webContents.mainFrame?.framesInSubtree || [];
  return frames.find((frame) => frame.url.includes("/mooc2/work/list"));
}

async function waitForWorkFrame(webContents, timeoutMs = FRAME_WAIT_TIMEOUT_MS) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  while (Date.now() < deadline) {
    if (webContents.isDestroyed()) return { frame: null, elapsedMs: Date.now() - startedAt };
    const frame = findWorkFrame(webContents);
    if (frame) return { frame, elapsedMs: Date.now() - startedAt };
    await delay(250);
  }
  return { frame: null, elapsedMs: Date.now() - startedAt };
}

async function readTabState(webContents) {
  try {
    return await webContents.executeJavaScript(TAB_STATE_SCRIPT, true);
  } catch {
    return null;
  }
}

// Wait for the work tab or a login page. A page that is fully loaded but exposes
// no work tab is treated as "no work tab" after a short grace period so courses
// without assignments do not pay the full polling timeout.
async function waitForWorkTab(webContents) {
  const startedAt = Date.now();
  let state = null;
  while (Date.now() - startedAt < TAB_WAIT_TIMEOUT_MS) {
    if (webContents.isDestroyed()) break;
    state = await readTabState(webContents);
    const elapsed = Date.now() - startedAt;
    if (state?.loginRequired || state?.hasWorkTab) return { state, elapsedMs: elapsed };
    if (state?.ready && elapsed >= TAB_READY_GRACE_MS) return { state, elapsedMs: elapsed };
    await delay(250);
  }
  return { state, elapsedMs: Date.now() - startedAt };
}

// Serialized into the work-list iframe. Reads only; waits for the list container.
async function extractWorkRows(timeoutMs) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 8000);
  let list = null;
  while (Date.now() < deadline) {
    list = document.querySelector(".main.task-list") || document.querySelector(".task-list");
    if (list) break;
    await sleep(250);
  }

  const title = document.title || "";
  const hasPassword = !!document.querySelector('input[type="password"]');
  const loginRequired = hasPassword || /用户登录|请登录/.test(title);
  if (!list) return { listFound: false, rows: [], loginRequired };

  const rows = [...list.querySelectorAll("li")]
    .filter((row) => row.querySelector(".right-content") || row.querySelector(".overHidden2"))
    .slice(0, 500)
    .map((row, index) => {
      const titleEl = row.querySelector(".overHidden2") || row.querySelector(".right-content p");
      const statusEl = row.querySelector(".status");
      const timeEl = row.querySelector(".time, .deadline, .end-time, .endTime");
      const input = row.querySelector('input[type="hidden"]');
      const text = (row.innerText || "").replace(/\s+/g, " ").trim();
      const rawData = row.getAttribute("data") || "";
      let detailUrl = null;
      let workKey = "";
      try {
        if (rawData) {
          const resolved = new URL(rawData, location.href);
          detailUrl = resolved.href;
          workKey = resolved.searchParams.get("workId") || "";
        }
      } catch {
        // Leave detailUrl null if the row has no usable data entry.
      }
      return {
        id: input?.value || workKey || row.getAttribute("data-id") || `work-${index}`,
        title: (titleEl?.innerText || text).replace(/\s+/g, " ").trim().slice(0, 200),
        status: (statusEl?.innerText || "").trim().slice(0, 40),
        time: (timeEl?.innerText || "").trim().slice(0, 80),
        detailUrl,
      };
    });

  return { listFound: true, rows, loginRequired };
}

function classifyStatus(status) {
  const value = String(status || "");
  if (/待批阅/.test(value)) return "pendingReview";
  if (/已完成|已批阅|已通过|已提交/.test(value)) return "completed";
  return "unfinished";
}

function parseDeadlineHint(title) {
  const match = String(title || "").match(/(?:Deadline|Dealine)\s*([0-9]{4})[.\-/年]([0-9]{1,2})[.\-/月]([0-9]{1,2})(?:日)?(?:\s+([0-9]{1,2}):([0-9]{2}))?/i);
  if (!match) return null;
  const date = `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
  return match[4] ? `${date} ${String(match[4]).padStart(2, "0")}:${match[5]}` : date;
}

function deadlineTs(item) {
  const raw = item.deadline || item.startTime || item.collectedAt || "";
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sortForRead(left, right) {
  const rank = (item) => (item.statusKind === "completed" ? 1 : 0);
  const byRank = rank(left) - rank(right);
  if (byRank !== 0) return byRank;
  return deadlineTs(right) - deadlineTs(left) || String(left.title || "").localeCompare(String(right.title || ""), "zh-CN");
}

async function collectWorkList(session, courseUrl, courseId, options = {}) {
  const startedAt = Date.now();
  const result = await withHiddenPage(
    session,
    courseUrl,
    async (webContents) => {
      const timings = {};

      const tab = await waitForWorkTab(webContents);
      timings.tabWaitMs = tab.elapsedMs;
      const tabState = tab.state;
      if (!tabState) {
        return {
          loginRequired: false,
          items: [],
          warning: "课程页面加载超时或未完成。",
          stage: "page",
          timings,
        };
      }
      if (tabState.loginRequired) {
        return { loginRequired: true, items: [], warning: "登录已失效或尚未登录。", stage: "auth", timings };
      }
      if (!tabState.hasWorkTab) {
        return {
          loginRequired: false,
          items: [],
          warning: "课程没有作业页签或页面结构变化。",
          stage: "tab",
          timings,
        };
      }

      const clicked = await webContents.executeJavaScript(CLICK_WORK_TAB_SCRIPT, true).catch(() => false);
      if (!clicked) {
        return {
          loginRequired: false,
          items: [],
          warning: "未找到作业页签入口或页面结构变化。",
          stage: "tab-click",
          timings,
        };
      }

      const frameWait = await waitForWorkFrame(webContents);
      timings.frameWaitMs = frameWait.elapsedMs;
      const frame = frameWait.frame;
      if (!frame) {
        return {
          loginRequired: false,
          items: [],
          warning: "未找到作业 iframe，课程可能没有作业或页面仍在加载。",
          stage: "frame",
          timings,
        };
      }

      const listStartedAt = Date.now();
      let dump = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const currentFrame = attempt === 0 ? frame : findWorkFrame(webContents) || frame;
        try {
          dump = await currentFrame.executeJavaScript(`(${extractWorkRows.toString()})(${LIST_WAIT_TIMEOUT_MS})`, true);
        } catch {
          dump = null;
        }
        if (dump) break;
        await delay(300);
      }
      timings.listWaitMs = Date.now() - listStartedAt;

      if (dump?.loginRequired) {
        return { loginRequired: true, items: [], warning: "登录已失效或尚未登录。", stage: "auth", timings };
      }
      if (!dump || !dump.listFound) {
        return {
          loginRequired: false,
          items: [],
          warning: "作业列表未加载或页面结构变化。",
          stage: "list",
          timings,
        };
      }

      const allRows = dump.rows.map((row) => {
        const deadline = parseDeadlineHint(row.title);
        return {
          id: `${courseId}:work:${row.id}`,
          title: row.title,
          status: row.status,
          time: row.time,
          detailUrl: row.detailUrl,
          kind: "work",
          source: "workList",
          courseId,
          courseName: tabState.title,
          summary: "",
          ...(deadline ? { deadline, timeSource: "list-title" } : {}),
          statusKind: classifyStatus(row.status),
          collectedAt: new Date().toISOString(),
        };
      });

      const maxWorks = Math.max(1, Number(options.maxWorks) || 100);
      const sorted = allRows.slice().sort(sortForRead);
      const items = sorted.slice(0, maxWorks);

      return {
        loginRequired: false,
        items,
        totalRows: allRows.length,
        truncated: Math.max(0, allRows.length - items.length),
        warning: items.length ? null : "当前课程暂无作业。",
        stage: "ok",
        timings,
      };
    },
    { timeoutMs: 60000, settleMs: 0, label: "课程作业页" },
  );
  return { ...result, timings: { ...(result.timings || {}), totalMs: Date.now() - startedAt } };
}

module.exports = { collectWorkList };
