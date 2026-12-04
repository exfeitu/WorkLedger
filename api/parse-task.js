"use strict";

/**
 * Vercel Serverless Function：将语音或自然语言解析为带时间的 WorkLedger 待办任务
 *
 * 在 Vercel 项目 Environment Variables 中配置：
 *  - GEMINI_API_KEY   Google AI Studio API Key（免费层级即可）
 *  - GEMINI_MODEL     可选，默认 gemini-2.5-flash
 *  - ALLOWED_ORIGINS  可选，允许跨域的前端源（逗号分隔）
 */

const DEFAULT_ORIGINS = [
  "https://exfeitu.github.io",
  "http://localhost:3536",
  "http://127.0.0.1:3536",
];

const DEFAULT_MODEL = "gemini-2.5-flash";
const FALLBACK_MODEL = "gemini-2.0-flash";
const MAX_AUDIO_BASE64_BYTES = 3 * 1024 * 1024; // ~2.2MB 原始音频

function parseAllowedOrigins(raw) {
  const custom = String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return custom.length > 0 ? custom : DEFAULT_ORIGINS;
}

function setCorsHeaders(res, origin, allowed) {
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  res.setHeader("Vary", "Origin");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function buildPrompt({ text, nowLocal, weekday, availableTags }) {
  const tagHint =
    Array.isArray(availableTags) && availableTags.length > 0
      ? availableTags.slice(0, 20).join("、")
      : "党建、人事、纪检、编制、档案、外出、会议、其他";

  const lines = [
    "你是工作台账（WorkLedger）的任务解析助手。请根据用户提供的语音或文字，提取一条结构化待办任务，严格只返回 JSON 对象。",
    `当前本地时间：${nowLocal}（${weekday}）。`,
    `可选常用标签：${tagHint}。`,
    "请严格遵守以下规则：",
    "1. 如果输入是音频，先准确转写为中文放进 transcript 字段；如果是文字，transcript 填原文。",
    "2. title 提炼简洁明确的任务名称（去掉“帮我记一下”“提醒我”等口语前缀）。",
    "3. 根据当前本地时间准确换算相对时间（如今天下午3点、明天上午9点、后天、下周一、2小时后、今晚等）：",
    "   - 截止时间或单一目标时间写入 dueDate，格式严格为 YYYY-MM-DDTHH:mm（例如 2026-12-05T15:00）。",
    "   - 如果只提到日期未提具体时刻，默认使用当天 18:00；上午默认 09:00，下午默认 14:00，晚上默认 19:00。",
    "   - 如果明确提到“从某时间开始到某时间截止”，startTime 填开始时间，dueDate 填截止时间；否则 startTime 设为 null。",
    "   - 如果完全未提任何时间，dueDate 和 startTime 均设为 null。",
    "4. priority 只能是 high / medium / low。含“紧急、重要、务必、马上、高优”选 high；含“不急、顺便、有空、低优”选 low；其余选 medium。",
    "5. tags 返回 1~3 个简短标签，优先从可选常用标签中匹配。",
    "6. 如提到部门、联系人、补充说明或拆分子步骤，分别填入 department、contactPerson、remarks、steps；未提到则填 null 或空数组。",
    "返回 JSON 结构：",
    '{"transcript":"","title":"","dueDate":"YYYY-MM-DDTHH:mm or null","startTime":"YYYY-MM-DDTHH:mm or null","priority":"medium","tags":["其他"],"department":null,"contactPerson":null,"remarks":null,"steps":[{"content":"","scheduledTime":"YYYY-MM-DDTHH:mm or null"}]}',
  ];

  if (text) {
    lines.push("", `用户输入：${text}`);
  } else {
    lines.push("", "请先听取附带的音频并转写，再按上述 JSON 结构输出解析结果。");
  }

  return lines.join("\n");
}

function extractJsonText(rawText) {
  const trimmed = String(rawText || "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callGemini({ apiKey, model, parts }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
      },
    }),
  });
  const data = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

module.exports = async function handler(req, res) {
  const origin = req.headers?.origin || "";
  const allowed = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
  setCorsHeaders(res, origin, allowed);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return;
  }

  const hostOrigin = req.headers?.host ? `https://${req.headers.host}` : "";
  if (origin && origin !== hostOrigin && !allowed.includes(origin)) {
    sendJson(res, 403, { error: "origin_not_allowed" });
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    sendJson(res, 500, {
      error: "gemini_not_configured",
      error_description: "Missing GEMINI_API_KEY in server environment variables",
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: "invalid_json" });
    return;
  }

  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const audioBase64 = typeof body?.audioBase64 === "string" ? body.audioBase64.trim() : "";
  const audioMimeType =
    typeof body?.audioMimeType === "string" && body.audioMimeType.trim()
      ? body.audioMimeType.trim().split(";")[0]
      : "audio/webm";
  const nowLocal =
    typeof body?.nowLocal === "string" && body.nowLocal.trim()
      ? body.nowLocal.trim()
      : new Date().toISOString().slice(0, 16);
  const weekday = typeof body?.weekday === "string" ? body.weekday.trim() : "";
  const availableTags = Array.isArray(body?.availableTags) ? body.availableTags : [];

  if (!text && !audioBase64) {
    sendJson(res, 400, {
      error: "missing_input",
      error_description: "请提供语音录音或文字描述",
    });
    return;
  }

  if (audioBase64.length > MAX_AUDIO_BASE64_BYTES) {
    sendJson(res, 413, {
      error: "audio_too_large",
      error_description: "录音文件过大，请控制在 60 秒以内",
    });
    return;
  }

  const prompt = buildPrompt({ text, nowLocal, weekday, availableTags });
  const parts = [{ text: prompt }];
  if (audioBase64) {
    parts.push({
      inlineData: {
        mimeType: audioMimeType,
        data: audioBase64,
      },
    });
  }

  const primaryModel = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  try {
    let result = await callGemini({ apiKey, model: primaryModel, parts });
    if (!result.ok && result.status === 404 && primaryModel !== FALLBACK_MODEL) {
      result = await callGemini({ apiKey, model: FALLBACK_MODEL, parts });
    }

    if (!result.ok) {
      const apiMsg = result.data?.error?.message || `Gemini HTTP ${result.status}`;
      sendJson(res, result.status === 429 ? 429 : 502, {
        error: result.status === 429 ? "rate_limited" : "gemini_upstream_error",
        error_description:
          result.status === 429 ? "免费额度触发频率限制，请稍等片刻再试" : apiMsg,
      });
      return;
    }

    const rawText =
      result.data?.candidates?.[0]?.content?.parts
        ?.map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("") || "";

    if (!rawText) {
      sendJson(res, 502, {
        error: "empty_response",
        error_description: "AI 未返回有效内容，请重试",
      });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(extractJsonText(rawText));
    } catch {
      sendJson(res, 502, {
        error: "invalid_ai_json",
        error_description: "AI 返回格式异常，请重新描述后再试",
      });
      return;
    }

    sendJson(res, 200, { task: parsed });
  } catch (error) {
    sendJson(res, 502, {
      error: "upstream_error",
      error_description: error instanceof Error ? error.message : "无法连接到 Gemini 服务",
    });
  }
};
