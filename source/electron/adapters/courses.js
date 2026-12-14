const { withHiddenPage } = require("./auth");

const COURSE_URL = "https://mooc2-ans.chaoxing.com/visit/interaction";

async function extractCourseLinks() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (document.querySelectorAll('a[href*="/visit/stucoursemiddle"]').length > 0) break;
    await sleep(500);
  }

  const title = document.title || "";
  const head = (document.body?.innerText || "").slice(0, 800);
  const links = [...document.querySelectorAll('a[href*="/visit/stucoursemiddle"]')];
  const looksLikeLogin =
    !links.length &&
    (/用户登录|请登录/.test(title) || /用户登录|请登录/.test(head) || document.querySelector('input[type="password"]'));

  if (looksLikeLogin) return { loginRequired: true, items: [], reason: "login-required" };

  const byUrl = new Map();
  const grouped = new Map();
  for (const link of links) {
    const href = link.href;
    if (!href) continue;
    if (!grouped.has(href)) grouped.set(href, []);
    grouped.get(href).push(link);
  }

  for (const [href, group] of grouped) {
    const best = group.reduce((left, right) => {
      const leftText = (left.innerText || "").trim();
      const rightText = (right.innerText || "").trim();
      return rightText.length > leftText.length ? right : left;
    });
    let container = best;
    let cardText = "";
    for (let depth = 0; depth < 6 && container; depth += 1, container = container.parentElement) {
      const text = (container.innerText || "").replace(/\s+/g, " ").trim();
      if (text.length > cardText.length && text.length <= 1200) cardText = text;
      if (container.querySelector("h1,h2,h3,h4,h5") && text.length > 0) break;
    }
    const heading =
      container?.querySelector("h1,h2,h3,h4,h5") ||
      best.closest("h1,h2,h3,h4,h5") ||
      best.parentElement?.querySelector("h1,h2,h3,h4,h5");
    const linkText = (best.innerText || "").trim();
    const headingText = (heading?.innerText || "").trim();
    const titleText = headingText || linkText || best.getAttribute("title") || "未命名课程";
    const progress = (cardText.match(/任务点进度[:：]?\s*[\d/]+/) || [])[0] || null;
    let courseId = href;
    try {
      const parsed = new URL(href);
      const course = parsed.searchParams.get("courseid") || parsed.searchParams.get("courseId");
      const clazz = parsed.searchParams.get("clazzid") || parsed.searchParams.get("classId");
      if (course) courseId = `${course}:${clazz || ""}`;
    } catch {
      // Use href as a stable fallback ID.
    }
    byUrl.set(courseId, {
      id: courseId,
      title: titleText.slice(0, 160),
      summary: cardText.slice(0, 320),
      progress,
      url: href,
      collectedAt: new Date().toISOString(),
    });
  }

  return {
    loginRequired: false,
    items: [...byUrl.values()].slice(0, 200),
    reason: byUrl.size ? null : "no-courses",
  };
}

async function collectCourses(session) {
  const result = await withHiddenPage(session, COURSE_URL, (webContents) =>
    webContents.executeJavaScript(`(${extractCourseLinks.toString()})()`, true),
  );
  if (result.loginRequired) {
    return { loginRequired: true, items: [], warning: "登录已失效或尚未登录。" };
  }
  return {
    loginRequired: false,
    items: result.items,
    warning: result.reason === "no-courses" ? "未找到课程链接，页面可能改版或仍在加载。" : null,
  };
}

module.exports = { collectCourses };
