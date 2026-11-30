/**
 * GitHub OAuth（scope: gist）客户端流程：
 *  1. startGitHubOAuthLogin(): 生成随机 state 存入 sessionStorage 并跳转到 GitHub 授权页
 *  2. consumeGitHubOAuthCallback(): 在回调页校验 state、清理 URL 参数、通过中转服务兑换 access_token
 *
 * 复用现有 initCloudSync(token, { authType: "oauth" })，因此会自动匹配同一 GitHub 账号下已有的 Gist，
 * 不会影响历史工作记录、待办或备忘录。
 */

const OAUTH_STATE_KEY = "work-ledger-github-oauth-state";
const OAUTH_REDIRECT_KEY = "work-ledger-github-oauth-redirect";
const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";

export type GitHubOAuthConfig = {
  clientId: string;
  exchangeUrl: string;
};

export function getGitHubOAuthConfig(): GitHubOAuthConfig | null {
  const clientId = (process.env.NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID ?? "").trim();
  const exchangeUrl = (process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL ?? "").trim();
  if (!clientId || !exchangeUrl) return null;
  return { clientId, exchangeUrl };
}

export function isGitHubOAuthConfigured(): boolean {
  return getGitHubOAuthConfig() !== null;
}

function createOAuthState(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function currentRedirectUri(): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function startGitHubOAuthLogin(): void {
  if (typeof window === "undefined") return;
  const config = getGitHubOAuthConfig();
  if (!config) {
    throw new Error("未配置 GitHub OAuth 环境变量（NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID / NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL）");
  }

  const state = createOAuthState();
  const redirectUri = currentRedirectUri();
  sessionStorage.setItem(OAUTH_STATE_KEY, state);
  sessionStorage.setItem(OAUTH_REDIRECT_KEY, redirectUri);

  const authUrl = new URL(GITHUB_AUTHORIZE_URL);
  authUrl.searchParams.set("client_id", config.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", "gist");
  authUrl.searchParams.set("state", state);

  window.location.assign(authUrl.toString());
}

export type OAuthCallbackResult =
  | { status: "none" }
  | { status: "success"; token: string }
  | { status: "error"; message: string };

export async function consumeGitHubOAuthCallback(): Promise<OAuthCallbackResult> {
  if (typeof window === "undefined") return { status: "none" };

  const url = new URL(window.location.href);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");
  const oauthErrorDesc = url.searchParams.get("error_description");

  if (!code && !oauthError) {
    return { status: "none" };
  }

  const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);
  const redirectUri = sessionStorage.getItem(OAUTH_REDIRECT_KEY) ?? currentRedirectUri();
  sessionStorage.removeItem(OAUTH_STATE_KEY);
  sessionStorage.removeItem(OAUTH_REDIRECT_KEY);

  // 立即清理 URL 中的一次性 code/state，避免刷新页面时重复兑换
  url.searchParams.delete("code");
  url.searchParams.delete("state");
  url.searchParams.delete("error");
  url.searchParams.delete("error_description");
  url.searchParams.delete("error_uri");
  window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);

  if (oauthError) {
    return {
      status: "error",
      message: oauthErrorDesc ? `GitHub 授权取消或失败：${oauthErrorDesc}` : `GitHub 授权取消或失败（${oauthError}）`,
    };
  }

  if (!expectedState || !state || state !== expectedState) {
    return { status: "error", message: "GitHub 登录校验失败（state 不匹配），请重试。" };
  }

  const config = getGitHubOAuthConfig();
  if (!config) {
    return { status: "error", message: "未配置 GitHub OAuth 换取接口。" };
  }

  try {
    const response = await fetch(config.exchangeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ code, redirect_uri: redirectUri }),
      signal: AbortSignal.timeout(20000),
    });

    const data = await response.json().catch(() => null) as { access_token?: unknown; error?: unknown; error_description?: unknown } | null;
    if (!response.ok || !data || typeof data.access_token !== "string" || !data.access_token) {
      const detail = typeof data?.error_description === "string"
        ? data.error_description
        : typeof data?.error === "string"
          ? data.error
          : `HTTP ${response.status}`;
      return { status: "error", message: `GitHub 登录兑换 Token 失败：${detail}` };
    }

    return { status: "success", token: data.access_token };
  } catch (error) {
    return {
      status: "error",
      message: `GitHub 登录请求失败：${error instanceof Error ? error.message : "网络错误"}`,
    };
  }
}
