const { withHiddenPage, waitForJavaScript } = require("./auth");
const { parseAnswerTime } = require("./answer-time");

const ALLOWED_HOSTS = new Set(["mooc1.chaoxing.com", "mooc2-ans.chaoxing.com"]);
const DETAIL_PATH = /\/mooc-ans\/mooc2\/work\/|\/mooc2\/work\//;

const TIME_READY_TIMEOUT_MS = 8000;
const CONTENT_READY_TIMEOUT_MS = 6000;

function isAllowedWorkUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return ALLOWED_HOSTS.has(url.hostname) && DETAIL_PATH.test(url.pathname);
  } catch {
    return false;
  }
}

// Serialized into the detail page. Reads only; never clicks.
function extractTimeFields() {
  function textOf(node) {
    return node ? (node.innerText || "").replace(/\r/g, "").trim() : "";
  }
  function labelValue(label) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll("body *")).filter(function (node) {
      if (node.childElementCount > 2) return false;
      const value = textOf(node);
      return value.indexOf(label) >= 0 && value.length <= label.length + 12;
    });
    for (const node of nodes) {
      const next = node.nextElementSibling ? textOf(node.nextElementSibling) : "";
      if (next.length > 0 && next.length < 160) return next;
      const parent = node.parentElement ? textOf(node.parentElement) : "";
      const cleaned = parent.replace(label, "").replace(/^[:：\s]+/, "").trim();
      if (cleaned.length > 0 && cleaned.length < 160) return cleaned;
    }
    const body = textOf(document.body);
    const labelIndex = body.indexOf(label);
    if (labelIndex >= 0) {
      const tail = body.slice(labelIndex + label.length).replace(/^[:：\s]+/, "");
      const match = tail.match(/^([0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}[^\n]{0,50})/);
      if (match) return match[1].trim();
    }
    return null;
  }
  function dateLike(value) {
    if (!value) return null;
    const text = String(value).trim();
    const match = text.match(/[0-9]{4}[.\-/年][0-9]{1,2}[.\-/月][0-9]{1,2}(?:日)?(?:\s+[0-9]{1,2}:[0-9]{2})?/);
    return match ? match[0] : null;
  }
  function hiddenTime(keys) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll("input, meta, [data-start], [data-end], [data-deadline], [data-starttime], [data-endtime]"));
    for (const node of nodes) {
      const identity = [node.name, node.id, node.getAttribute("data-start"), node.getAttribute("data-end"), node.getAttribute("data-deadline"), node.getAttribute("data-starttime"), node.getAttribute("data-endtime")].join(" ");
      if (!keys.test(identity)) continue;
      const value = dateLike(node.value || node.content || node.getAttribute("content") || "");
      if (value) return value;
    }
    const scripts = Array.prototype.slice.call(document.scripts).map(function (script) { return script.textContent || ""; }).join("\n").slice(0, 200000);
    const pattern = keys.test("start")
      ? /(?:startTime|beginTime|start_time|start)["']?\s*[:=]\s*["']([^"']{4,80})/i
      : /(?:deadline|endTime|end_time|end)["']?\s*[:=]\s*["']([^"']{4,80})/i;
    const match = scripts.match(pattern);
    return match ? dateLike(match[1]) : null;
  }
  const bodyText = textOf(document.body);
  const answerTimeMatch = bodyText.match(/作答时间\s*[:：]?\s*([^\n]{5,160})/);
  return {
    title: (document.title || "").slice(0, 100),
    startTime: labelValue("开始时间") || labelValue("发布时间") || hiddenTime(/start|begin|开始/i),
    deadline: labelValue("截止时间") || labelValue("结束时间") || hiddenTime(/deadline|end|截止|结束/i),
    answerTimeText: answerTimeMatch ? answerTimeMatch[1].trim() : null,
    hasPassword: !!document.querySelector('input[type="password"]'),
  };
}

// Serialized into the detail page. Checks whether time metadata can be read yet.
// A generic content container is deliberately not treated as ready: the list of
// time labels is what this reader needs, and waiting for it avoids reading an
// empty shell before the page finishes rendering.
function timeFieldsProbe() {
  const bodyText = document.body ? document.body.textContent : "";
  const title = document.title || "";
  return {
    ready:
      /开始时间|发布时间|截止时间|结束时间|作答时间/.test(bodyText.slice(0, 200000)) ||
      !!document.querySelector(
        'input[name*="start"],input[name*="begin"],input[name*="end"],input[name*="deadline"],meta[name*="start"],meta[name*="deadline"],[data-start],[data-end],[data-starttime],[data-endtime]',
      ),
    hasPassword: !!document.querySelector('input[type="password"]'),
    pageError: /页面不存在|无法访问|出错了/.test(title),
  };
}

// Serialized into the detail page. Reads content metadata only; never clicks/submits.
function extractContentFields() {
  function textOf(node) {
    return node ? (node.innerText || "").replace(/\r/g, "").trim() : "";
  }
  const selectors = [
    ".fanyaMarking .mark_item",
    "#fanyaMarking",
    ".fanyaMarking",
    ".workContent",
    ".work-content",
    ".questionLi",
    ".aiAreaContent",
    "#content",
    ".content",
    "article",
  ];
  let best = "";
  let bestSource = "body";
  for (const selector of selectors) {
    for (const node of Array.prototype.slice.call(document.querySelectorAll(selector))) {
      const value = textOf(node);
      if (value.length > best.length) {
        best = value;
        bestSource = "container";
      }
    }
  }
  const bodyText = textOf(document.body);
  const contentText = (best.length >= 30 ? best : bodyText).slice(0, 200000);

  const images = Array.prototype.slice.call(document.querySelectorAll("img[src]"))
    .filter((img) => /^https?:\/\//i.test(img.src))
    .slice(0, 50)
    .map((img) => ({
      url: img.src,
      alt: (img.getAttribute("alt") || "").slice(0, 100),
      width: img.naturalWidth || 0,
      height: img.naturalHeight || 0,
    }));

  const attachments = Array.prototype.slice.call(document.querySelectorAll("a[href]"))
    .filter((link) => /attach|download|file|resource/i.test(link.getAttribute("href") || "") || /附件|下载/.test(link.innerText || ""))
    .slice(0, 30)
    .map((link) => ({
      name: (link.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160) || "附件",
      url: link.href,
    }));

  return {
    contentText,
    contentSource: bestSource,
    imageCount: images.length,
    images,
    attachments,
    hasPassword: !!document.querySelector('input[type="password"]'),
  };
}

// Serialized into the detail page. Reports the largest content container so the
// reader can wait for its text to stop growing.
function contentProbe() {
  const selectors = [
    ".fanyaMarking .mark_item",
    "#fanyaMarking",
    ".fanyaMarking",
    ".workContent",
    ".work-content",
    ".questionLi",
    ".aiAreaContent",
    "#content",
    ".content",
    "article",
  ];
  let best = 0;
  for (const selector of selectors) {
    for (const node of Array.prototype.slice.call(document.querySelectorAll(selector))) {
      const length = (node.textContent || "").trim().length;
      if (length > best) best = length;
    }
  }
  const title = document.title || "";
  return {
    ready: best >= 30,
    length: best,
    hasPassword: !!document.querySelector('input[type="password"]'),
    pageError: /页面不存在|无法访问|出错了/.test(title),
  };
}

function stableContentAccept() {
  let lastLength = -1;
  let stableHits = 0;
  return (state) => {
    if (!state) return false;
    if (state.hasPassword || state.pageError) return true;
    if (!state.ready) {
      lastLength = -1;
      stableHits = 0;
      return false;
    }
    if (state.length === lastLength) stableHits += 1;
    else {
      lastLength = state.length;
      stableHits = 1;
    }
    return stableHits >= 2;
  };
}

async function readWorkTime(session, detailUrl, reference = {}, options = {}) {
  if (!isAllowedWorkUrl(detailUrl)) throw new Error("作业详情地址不在允许范围内");
  const readyTimeoutMs = Math.max(1000, Number(options.readyTimeoutMs) || TIME_READY_TIMEOUT_MS);
  const startedAt = Date.now();
  return withHiddenPage(
    session,
    detailUrl,
    async (webContents) => {
      const probe = await waitForJavaScript(webContents, `(${timeFieldsProbe.toString()})()`, {
        timeoutMs: readyTimeoutMs,
        pollMs: 300,
        accept: (state) => Boolean(state?.ready || state?.hasPassword || state?.pageError),
      });
      const data = await webContents.executeJavaScript(`(${extractTimeFields.toString()})()`, true);
      const answer = parseAnswerTime(data.answerTimeText, reference);
      const startTime = answer.startTime || data.startTime || null;
      const deadline = answer.deadline || data.deadline || null;
      const usedAnswerTime = Boolean(answer.startTime && answer.deadline);
      const warnings = [];
      if (data.hasPassword) warnings.push("作业详情页要求登录，请重新登录。");
      if (probe?.pageError) warnings.push("作业详情页可能未正常加载，请确认网络或页面结构。");
      if (!probe) warnings.push(`时间字段等待超时（${readyTimeoutMs}ms），已按当前页面内容读取。`);
      if (data.answerTimeText) {
        warnings.push(...answer.warnings);
        if (!usedAnswerTime && (answer.startTime || answer.deadline)) {
          warnings.push("作答时间只解析出部分时间，已使用详情页其他字段兜底。");
        }
      }
      if (!startTime) warnings.push("未找到开始时间（含作答时间），页面结构可能变化。");
      if (!deadline) warnings.push("未找到截止时间（含作答时间），页面结构可能变化。");

      const status = data.hasPassword
        ? "auth-required"
        : probe?.pageError
          ? "page-error"
          : startTime && deadline
            ? "complete"
            : startTime || deadline || data.answerTimeText
              ? "partial"
              : "empty";

      return {
        detailUrl: webContents.getURL() || detailUrl,
        startTime,
        deadline,
        timeSource: usedAnswerTime ? "answer-time" : "detail",
        answerTimeText: data.answerTimeText || null,
        status,
        ready: Boolean(probe?.ready),
        pageError: Boolean(probe?.pageError),
        warnings,
        elapsedMs: Date.now() - startedAt,
      };
    },
    { timeoutMs: 45000, settleMs: 0, label: "作业详情页" },
  );
}

async function extractWorkContent(webContents) {
  const probe = await waitForJavaScript(webContents, `(${contentProbe.toString()})()`, {
    timeoutMs: CONTENT_READY_TIMEOUT_MS,
    pollMs: 250,
    accept: stableContentAccept(),
  });
  const data = await webContents.executeJavaScript(`(${extractContentFields.toString()})()`, true);
  const warnings = [];
  if (data.hasPassword) warnings.push("作业详情页要求登录，请重新登录。");
  if (probe?.pageError) warnings.push("作业详情页可能未正常加载，请确认网络或页面结构。");
  if (!probe) warnings.push(`正文容器等待超时（${CONTENT_READY_TIMEOUT_MS}ms），已按当前页面内容读取。`);
  return {
    contentText: data.contentText,
    contentSource: data.contentSource,
    contentReadAt: new Date().toISOString(),
    images: data.images,
    attachments: data.attachments,
    warnings,
  };
}

module.exports = { readWorkTime, extractWorkContent, isAllowedWorkUrl };
