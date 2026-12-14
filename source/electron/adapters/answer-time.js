function pad2(value) {
  return String(value).padStart(2, "0");
}

function normalizeText(value) {
  return String(value || "")
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/：/g, ":")
    .replace(/／/g, "/")
    .replace(/．/g, ".")
    .replace(/～/g, "~")
    .replace(/\u3000/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseDateToken(value) {
  const token = String(value || "").trim();
  let match = token.match(/^(\d{4})[.\-/年](\d{1,2})[.\-/月](\d{1,2})日?(?:\s*(\d{1,2}):(\d{2}))?$/);
  if (match) {
    return {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
      hour: match[4] === undefined ? 0 : Number(match[4]),
      minute: match[5] === undefined ? 0 : Number(match[5]),
      hasTime: match[4] !== undefined,
    };
  }
  match = token.match(/^(\d{1,2})[.\-/月](\d{1,2})日?(?:\s*(\d{1,2}):(\d{2}))?$/);
  if (match) {
    return {
      year: null,
      month: Number(match[1]),
      day: Number(match[2]),
      hour: match[3] === undefined ? 0 : Number(match[3]),
      minute: match[4] === undefined ? 0 : Number(match[4]),
      hasTime: match[3] !== undefined,
    };
  }
  return null;
}

function buildDate(year, token) {
  if (!token) return null;
  const date = new Date(year, token.month - 1, token.day, token.hour, token.minute, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== token.month - 1 ||
    date.getDate() !== token.day ||
    date.getHours() !== token.hour ||
    date.getMinutes() !== token.minute
  ) {
    return null;
  }
  return date;
}

function formatDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function referenceYear(reference) {
  const raw = reference?.deadline || reference?.startTime || reference?.collectedAt || reference?.now;
  const parsed = raw ? new Date(String(raw).replace(" ", "T")) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date().getFullYear() : parsed.getFullYear();
}

function parseAnswerTime(value, reference = {}) {
  const text = normalizeText(value);
  if (!text) return { startTime: null, deadline: null, warnings: [] };

  const range = text.match(
    /(\d{4}[.\-/年]\d{1,2}[.\-/月]\d{1,2}日?(?:\s*\d{1,2}:\d{2})?|\d{1,2}[.\-/月]\d{1,2}日?(?:\s*\d{1,2}:\d{2})?)\s*(?:至|到|~|—|–)\s*(\d{4}[.\-/年]\d{1,2}[.\-/月]\d{1,2}日?(?:\s*\d{1,2}:\d{2})?|\d{1,2}[.\-/月]\d{1,2}日?(?:\s*\d{1,2}:\d{2})?)/,
  );
  if (!range) {
    return { startTime: null, deadline: null, warnings: ["存在“作答时间”，但未识别出起止时间范围。"] };
  }

  const startToken = parseDateToken(range[1]);
  const endToken = parseDateToken(range[2]);
  if (!startToken || !endToken) {
    return { startTime: null, deadline: null, warnings: ["作答时间中的日期格式无法解析。"] };
  }

  const warnings = [];
  if (!startToken.hasTime || !endToken.hasTime) {
    warnings.push("作答时间缺少具体时刻，缺失部分按 00:00 处理。");
  }

  const fallbackYear = referenceYear(reference);
  let startYear = startToken.year;
  let endYear = endToken.year;

  if (startYear !== null && endYear !== null) {
    // Both sides carry a year; use them exactly and validate below.
  } else if (startYear !== null) {
    endYear = startYear;
    const startDate = buildDate(startYear, startToken);
    const endDate = buildDate(endYear, endToken);
    if (startDate && endDate && endDate < startDate) endYear += 1;
  } else if (endYear !== null) {
    startYear = endYear;
    const startDate = buildDate(startYear, startToken);
    const endDate = buildDate(endYear, endToken);
    if (startDate && endDate && startDate > endDate) startYear -= 1;
  } else {
    startYear = fallbackYear;
    endYear = fallbackYear;
    const startDate = buildDate(startYear, startToken);
    const endDate = buildDate(endYear, endToken);
    if (startDate && endDate && endDate < startDate) endYear += 1;
  }

  const start = buildDate(startYear, startToken);
  const end = buildDate(endYear, endToken);
  if (!start || !end) {
    return { startTime: null, deadline: null, warnings: ["作答时间包含无效日期或时刻。"] };
  }
  if (end < start) {
    return { startTime: null, deadline: null, warnings: ["作答时间的结束时间早于开始时间。"] };
  }

  return {
    startTime: formatDate(start),
    deadline: formatDate(end),
    warnings,
  };
}

module.exports = { parseAnswerTime };
