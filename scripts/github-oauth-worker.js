/**
 * Cloudflare Worker：GitHub OAuth code -> access_token 中转接口
 *
 * 部署后配置以下环境变量（Secrets）：
 *  - GITHUB_CLIENT_ID      GitHub OAuth App 的 Client ID
 *  - GITHUB_CLIENT_SECRET  GitHub OAuth App 的 Client Secret
 *  - ALLOWED_ORIGINS       允许的前端域名（逗号分隔），例如：
 *                          https://exfeitu.github.io,https://your-vercel-app.vercel.app,http://localhost:3536
 */

function parseAllowedOrigins(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(origin, allowed) {
  const allowOrigin = origin && allowed.includes(origin) ? origin : "";
  return {
    ...(allowOrigin ? { "Access-Control-Allow-Origin": allowOrigin } : {}),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    Vary: "Origin",
  };
}

const worker = {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const headers = corsHeaders(origin, allowed);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method !== "POST") {
      return Response.json({ error: "method_not_allowed" }, { status: 405, headers });
    }

    if (allowed.length > 0 && !allowed.includes(origin)) {
      return Response.json({ error: "origin_not_allowed" }, { status: 403, headers });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400, headers });
    }

    const code = typeof body?.code === "string" ? body.code.trim() : "";
    const redirectUri = typeof body?.redirect_uri === "string" ? body.redirect_uri.trim() : "";
    if (!code) {
      return Response.json({ error: "missing_code" }, { status: 400, headers });
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      }),
    });

    const data = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !data || data.error || !data.access_token) {
      return Response.json(
        {
          error: data?.error || "oauth_exchange_failed",
          error_description: data?.error_description || "Failed to exchange code",
        },
        { status: 400, headers },
      );
    }

    return Response.json(
      {
        access_token: data.access_token,
        token_type: data.token_type,
        scope: data.scope,
      },
      { status: 200, headers },
    );
  },
};

export default worker;
