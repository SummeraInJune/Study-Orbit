const { app, session } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { withHiddenPage, waitForJavaScript } = require("../electron/adapters/auth");
const { collectWorkList } = require("../electron/adapters/work-list");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xxt-adapter-debug-"));
const userData = path.join(tempRoot, "userdata");
app.setPath("userData", userData);
app.setPath("sessionData", userData);
app.commandLine.appendSwitch("no-proxy-server");
app.disableHardwareAcceleration();
// Keep the debug process alive while hidden test windows come and go.
app.on("window-all-closed", () => {});

function writeSite() {
  const site = path.join(tempRoot, "site");
  const workDir = path.join(site, "mooc2", "work");
  fs.mkdirSync(workDir, { recursive: true });

  fs.writeFileSync(
    path.join(site, "course.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>数据结构 · 课程页</title></head>
<body>
  <div id="nav">课程导航</div>
  <a href="#" data-url="https://mooc1.chaoxing.com/mooc2/work/list">作业</a>
  <script>
    document.querySelector("a[data-url]").addEventListener("click", function (event) {
      event.preventDefault();
      var frame = document.createElement("iframe");
      frame.id = "workFrame";
      frame.src = "mooc2/work/list.html";
      document.body.appendChild(frame);
    });
  </script>
</body></html>`,
    "utf8",
  );

  fs.writeFileSync(
    path.join(workDir, "list.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>作业列表</title></head>
<body>
  <ul class="main task-list">
    <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/view?workId=101">
      <div class="overHidden2">作业A Deadline2026.12.05</div>
      <div class="status">待批阅</div>
      <div class="time">2026-12-05 23:59</div>
      <input type="hidden" value="101">
    </li>
    <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/view?workId=102">
      <div class="overHidden2">作业B</div>
      <div class="status">已完成</div>
      <input type="hidden" value="102">
    </li>
    <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/view?workId=103">
      <div class="overHidden2">作业C</div>
      <div class="status">未交</div>
      <input type="hidden" value="103">
    </li>
  </ul>
</body></html>`,
    "utf8",
  );

  fs.writeFileSync(
    path.join(site, "login.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>用户登录</title></head>
<body><form><input type="text" name="uname"><input type="password" name="pwd"></form></body></html>`,
    "utf8",
  );

  fs.writeFileSync(
    path.join(site, "empty.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>数据结构 · 无作业页签</title></head>
<body><div id="nav">课程导航（模拟无作业页签）</div></body></html>`,
    "utf8",
  );

  fs.writeFileSync(
    path.join(site, "slow.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>慢页面</title></head>
<body><div id="nav">加载中</div>
<script>setTimeout(function () { var node = document.createElement("div"); node.id = "ready"; node.textContent = "ok"; document.body.appendChild(node); }, 400);</script>
</body></html>`,
    "utf8",
  );

  return site;
}

function startServer(site) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
      if (process.env.DEBUG_ADAPTER_VERBOSE) console.log(`[debug-server] ${pathname}`);
      const relative = pathname.replace(/^\/+/, "");
      const filePath = path.join(site, relative);
      if (!filePath.startsWith(site)) {
        response.writeHead(403);
        response.end("forbidden");
        return;
      }
      fs.readFile(filePath, (error, data) => {
        if (error) {
          response.writeHead(404);
          response.end("not found");
          return;
        }
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        response.end(data);
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function main() {
  const siteDir = writeSite();
  const server = await startServer(siteDir);
  const baseUrl = `http://localhost:${server.address().port}`;
  const site = {
    courseUrl: `${baseUrl}/course.html`,
    loginUrl: `${baseUrl}/login.html`,
    emptyUrl: `${baseUrl}/empty.html`,
    slowUrl: `${baseUrl}/slow.html`,
  };
  const debugSession = session.defaultSession;
  try {
    return await runChecks(site, debugSession);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runChecks(site, debugSession) {
  const results = { siteRoot: tempRoot };

  let startedAt = Date.now();
  const conditional = await withHiddenPage(
    debugSession,
    site.slowUrl,
    async (webContents) =>
      waitForJavaScript(webContents, `Boolean(document.querySelector("#ready"))`, {
        timeoutMs: 3000,
        pollMs: 50,
      }),
    { timeoutMs: 10000, label: "慢页面" },
  );
  results.conditionalWait = { accepted: Boolean(conditional), elapsedMs: Date.now() - startedAt };
  assert.equal(results.conditionalWait.accepted, true);
  assert.ok(results.conditionalWait.elapsedMs < 2500, "conditional wait should finish before its timeout");

  startedAt = Date.now();
  const missing = await withHiddenPage(
    debugSession,
    site.slowUrl,
    async (webContents) =>
      waitForJavaScript(webContents, `Boolean(document.querySelector("#never"))`, {
        timeoutMs: 500,
        pollMs: 50,
      }),
    { timeoutMs: 5000, label: "慢页面" },
  );
  results.waitTimeout = { accepted: missing, elapsedMs: Date.now() - startedAt };
  assert.equal(missing, null);
  assert.ok(results.waitTimeout.elapsedMs >= 450, "timeout wait should use its bounded duration");

  startedAt = Date.now();
  let timeoutCode = null;
  try {
    await withHiddenPage(
      debugSession,
      site.slowUrl,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        return true;
      },
      { timeoutMs: 600, label: "调试页" },
    );
  } catch (error) {
    timeoutCode = error.code;
  }
  results.pageTimeout = { code: timeoutCode, elapsedMs: Date.now() - startedAt };
  assert.equal(timeoutCode, "timeout");

  startedAt = Date.now();
  const list = await collectWorkList(debugSession, site.courseUrl, "debug:c1", { maxWorks: 2 });
  results.workList = {
    elapsedMs: Date.now() - startedAt,
    loginRequired: list.loginRequired,
    stage: list.stage,
    totalRows: list.totalRows,
    truncated: list.truncated,
    warning: list.warning,
    timings: list.timings,
    items: list.items.map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      statusKind: item.statusKind,
      deadline: item.deadline || null,
      timeSource: item.timeSource || null,
      detailUrl: item.detailUrl,
    })),
  };
  assert.equal(list.loginRequired, false);
  assert.equal(list.stage, "ok");
  assert.equal(list.items.length, 2);
  assert.equal(list.truncated, 1);
  assert.equal(typeof list.timings.tabWaitMs, "number");
  assert.ok(Number.isFinite(list.timings.totalMs));
  const pending = list.items.find((item) => item.title.includes("作业A"));
  assert.equal(pending.statusKind, "pendingReview");
  assert.equal(pending.deadline, "2026-12-05");
  assert.equal(pending.timeSource, "list-title");
  const unfinished = list.items.find((item) => item.title.includes("作业C"));
  assert.equal(unfinished.statusKind, "unfinished");
  assert.equal(list.items.some((item) => item.title.includes("作业B")), false);

  const login = await collectWorkList(debugSession, site.loginUrl, "debug:c2", { maxWorks: 5 });
  results.loginPage = {
    loginRequired: login.loginRequired,
    stage: login.stage,
    warning: login.warning,
  };
  assert.equal(login.loginRequired, true);
  assert.equal(login.stage, "auth");

  startedAt = Date.now();
  const empty = await collectWorkList(debugSession, site.emptyUrl, "debug:c3", { maxWorks: 5 });
  results.noTab = {
    elapsedMs: Date.now() - startedAt,
    stage: empty.stage,
    warning: empty.warning,
  };
  assert.equal(empty.stage, "tab");
  assert.match(String(empty.warning), /没有作业页签/);
  assert.ok(results.noTab.elapsedMs >= 5800, "no-tab page should stop after the grace period");

  return results;
}

app.whenReady().then(async () => {
  try {
    const results = await main();
    const outputPath = path.join(os.tmpdir(), "xxt-adapter-debug-results.json");
    fs.writeFileSync(outputPath, JSON.stringify(results, null, 2), "utf8");
    console.log(`DEBUG_ADAPTER_RESULTS_FILE ${outputPath}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    app.exit(0);
  } catch (error) {
    console.error("DEBUG_ADAPTER_FAILED", error);
    await new Promise((resolve) => setTimeout(resolve, 250));
    app.exit(1);
  }
});
