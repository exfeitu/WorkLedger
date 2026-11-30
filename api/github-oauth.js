"use strict";

/**
 * Vercel Serverless Function：GitHub OAuth code -> access_token 兑换接口
 *
 * 在 Vercel 项目 Environment Variables 中配置：
 *  - GITHUB_OAUTH_CLIENT_ID      GitHub OAuth App 的 Client ID
 *  - GITHUB_OAUTH_CLIENT_SECRET  GitHub OAuth App 的 Client Secret
 *  - ALLOWED_ORIGINS             允许跨域的前端源（逗号分隔，可选；
 *                                默认允许 https://exfeitu.github.io 与 http://localhost:3536）
 */

const DEFAULT_ORIGINS = [
  "https://exfeitu.github.io",
  "http://localhost:3536",
  "http://127.0.0.1:3536",
];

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

  // 允许同源请求（无 origin 或与当前 host 一致）或白名单内的跨域请求（如 GitHub Pages）
  const hostOrigin = req.headers?.host ? `https://${req.headers.host}` : "";
  if (origin && origin !== hostOrigin && !allowed.includes(origin)) {
    sendJson(res, 403, { error: "origin_not_allowed" });
    return;
  }

  const clientId = (process.env.GITHUB_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GITHUB_OAUTH_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) {
    sendJson(res, 500, {
      error: "oauth_not_configured",
      error_description: "Missing GITHUB_OAUTH_CLIENT_ID or GITHUB_OAUTH_CLIENT_SECRET",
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

  const code = typeof body?.code === "string" ? body.code.trim() : "";
  const redirectUri = typeof body?.redirect_uri === "string" ? body.redirect_uri.trim() : "";
  if (!code) {
    sendJson(res, 400, { error: "missing_code" });
    return;
  }

  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      }),
    });

    const data = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !data || data.error || !data.access_token) {
      sendJson(res, 400, {
        error: data?.error || "oauth_exchange_failed",
        error_description: data?.error_description || "Failed to exchange code",
      });
      return;
    }

    sendJson(res, 200, {
      access_token: data.access_token,
      token_type: data.token_type,
      scope: data.scope,
    });
  } catch (error) {
    sendJson(res, 502, {
      error: "upstream_error",
      error_description: error instanceof Error ? error.message : "Failed to reach GitHub",
    });
  }
};
