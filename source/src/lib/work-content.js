function normalizeText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ");
}

function trimBlock(lines) {
  let left = 0;
  let right = lines.length;
  while (left < right && !lines[left].trim()) left += 1;
  while (right > left && !lines[right - 1].trim()) right -= 1;
  return lines.slice(left, right).join("\n").trim();
}

function isCodeLine(line) {
  const value = line.trim();
  if (!value) return false;
  if (/^(#include|#define)\b/.test(value)) return true;
  if (/^(int|void|float|double|char|long|short|bool|struct)\b/.test(value)) return true;
  if (/^(if|for|while|switch|return|printf|scanf)\s*[({]/.test(value)) return true;
  if (/^[{}]$/.test(value)) return true;
  if (/^[{};]+\s*$/.test(value)) return true;
  return /^\s{2,}\S/.test(line) && /[;{}()]/.test(value);
}

function splitCodeSegments(value) {
  const lines = String(value || "").split("\n");
  const segments = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const text = current.lines.join("\n").replace(/^\n+|\n+$/g, "");
    if (text.trim()) segments.push({ type: current.type, text });
    current = null;
  };
  for (const line of lines) {
    if (!line.trim()) {
      if (current) current.lines.push("");
      continue;
    }
    const type = isCodeLine(line) ? "code" : "text";
    if (!current || current.type !== type) {
      flush();
      current = { type, lines: [] };
    }
    current.lines.push(line);
  }
  flush();
  return segments;
}

function makeQuestion(match) {
  return {
    number: match[1],
    type: match[2].trim(),
    score: Number(match[3]),
    bodyLines: [],
    myAnswerLines: [],
    correctAnswerLines: [],
    explanationLines: [],
    aiLines: [],
    bodySegments: [],
  };
}

function finalizeQuestion(question) {
  if (!question) return null;
  return {
    number: question.number,
    type: question.type,
    score: question.score,
    bodySegments: splitCodeSegments(trimBlock(question.bodyLines)),
    myAnswer: trimBlock(question.myAnswerLines),
    correctAnswer: trimBlock(question.correctAnswerLines),
    explanation: trimBlock(question.explanationLines),
    aiTip: trimBlock(question.aiLines),
  };
}

export function parseWorkContent(value) {
  const raw = normalizeText(value);
  const lines = raw.split("\n");
  const groups = [];
  let group = null;
  let question = null;
  let section = "body";
  let firstLine = "";
  let stats = "";
  let answerTime = "";
  const intro = [];

  const finishQuestion = () => {
    if (!question || !group) {
      question = null;
      return;
    }
    const ready = finalizeQuestion(question);
    if (ready && (ready.bodySegments.length || ready.myAnswer || ready.correctAnswer || ready.explanation)) {
      group.questions.push(ready);
    }
    question = null;
    section = "body";
  };

  for (const line of lines) {
    const text = line.trim();
    if (!text) {
      if (question) question[`${section}Lines`].push("");
      else if (!group) intro.push("");
      continue;
    }

    if (!group && !question) {
      if (/^题量\s*[:：]/.test(text)) {
        stats = text;
        continue;
      }
      if (/^满分\s*[:：]/.test(text)) {
        stats = stats ? `${stats} ${text}` : text;
        continue;
      }
      if (/^作答时间\s*[:：]/.test(text)) {
        answerTime = text;
        continue;
      }
      if (text === "智能分析") continue;
    }

    const groupMatch = text.match(/^([一二三四五六七八九十]+)[.、]\s*(.+)$/);
    if (groupMatch && /共\s*\d+\s*题/.test(text)) {
      finishQuestion();
      group = { title: text, questions: [] };
      groups.push(group);
      section = "body";
      continue;
    }

    const questionMatch = text.match(/^(\d+)[.、]\s*[（(]\s*([^）)]+?)\s*[，,]\s*(\d+)\s*分\s*[）)]/);
    if (questionMatch) {
      finishQuestion();
      if (!group) {
        group = { title: "题目", questions: [] };
        groups.push(group);
      }
      question = makeQuestion(questionMatch);
      section = "body";
      continue;
    }

    if (!group && !question) {
      if (!firstLine) {
        firstLine = text;
        continue;
      }
      intro.push(line);
      continue;
    }

    if (!question) {
      intro.push(line);
      continue;
    }

    if (/^我的答案\s*[:：]?/.test(text)) {
      section = "myAnswer";
      const rest = text.replace(/^我的答案\s*[:：]?\s*/, "");
      if (rest) question.myAnswerLines.push(rest);
      continue;
    }
    if (/^正确答案\s*[:：]?/.test(text)) {
      section = "correctAnswer";
      const rest = text.replace(/^正确答案\s*[:：]?\s*/, "");
      if (rest) question.correctAnswerLines.push(rest);
      continue;
    }
    if (/^答案解析\s*[:：]?/.test(text)) {
      section = "explanation";
      const rest = text.replace(/^答案解析\s*[:：]?\s*/, "");
      if (rest) question.explanationLines.push(rest);
      continue;
    }
    if (/^AI讲解\s*[:：]?$/.test(text)) {
      section = "ai";
      continue;
    }

    question[`${section}Lines`].push(line);
  }

  finishQuestion();
  const structuredGroups = groups.filter((item) => item.questions.length > 0);
  return {
    structured: structuredGroups.length > 0,
    title: firstLine,
    stats,
    answerTime,
    intro: trimBlock(intro),
    groups: structuredGroups,
    raw,
  };
}
