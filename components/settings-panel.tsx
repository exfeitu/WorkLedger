"use client";

import { useCallback, useEffect, useState } from "react";
import {
  clearSettings,
  initCloudSync,
  loadSettings,
  type GistAuthType,
} from "@/lib/storage";
import { isGitHubOAuthConfigured, startGitHubOAuthLogin } from "@/lib/github-oauth";
import { useAppData } from "@/hooks/use-app-data";

type Props = { onClose: () => void };

function GitHubIcon() {
  return (
    <svg className="settings-oauth-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

export function SettingsPanel({ onClose }: Props) {
  const { syncNow, loadCloudSnapshot, refreshCloudStatus, syncStatus, syncError, lastSyncAt } = useAppData();
  const [username, setUsername] = useState("");
  const [token, setToken] = useState("");
  const [authType, setAuthType] = useState<GistAuthType>("pat");
  const [githubLogin, setGithubLogin] = useState<string | null>(null);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const oauthAvailable = isGitHubOAuthConfigured();

  // 初始化：检查是否已配置（兼容旧版无 authType / githubLogin 的配置）
  useEffect(() => {
    const settings = loadSettings();
    if (settings) {
      setConfigured(true);
      setToken(settings.token);
      setAuthType(settings.authType ?? "pat");
      setGithubLogin(settings.githubLogin ?? null);
      if (settings.githubLogin) setUsername(settings.githubLogin);
    } else {
      setConfigured(false);
      setToken("");
      setAuthType("pat");
      setGithubLogin(null);
    }
  }, [syncStatus]);

  const handleOAuthLogin = useCallback(() => {
    setMessage(null);
    try {
      startGitHubOAuthLogin();
    } catch (error) {
      setMessage(`❌ ${error instanceof Error ? error.message : "无法发起 GitHub 登录"}`);
    }
  }, []);

  const handleConnect = useCallback(async () => {
    if (!token.trim()) {
      setMessage("请输入 GitHub Personal Access Token");
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const saved = await initCloudSync(token.trim(), {
        authType: "pat",
        ...(username.trim() ? { githubLogin: username.trim() } : {}),
      });
      setConfigured(true);
      setAuthType(saved.authType ?? "pat");
      setGithubLogin(saved.githubLogin ?? null);
      if (saved.githubLogin) setUsername(saved.githubLogin);
      refreshCloudStatus();
      await syncNow();
      setMessage("✅ 云同步已连接！以后每次修改数据都会自动同步到云端。");
    } catch (error) {
      setMessage(
        `❌ ${error instanceof Error ? error.message : "连接失败"}`,
      );
    } finally {
      setLoading(false);
    }
  }, [token, username, refreshCloudStatus, syncNow]);

  const handleSyncNow = useCallback(async () => {
    setLoading(true);
    setMessage(null);

    try {
      await syncNow();
      setMessage("✅ 数据已同步到云端");
    } catch (error) {
      setMessage(
        `❌ ${error instanceof Error ? error.message : "同步失败"}`,
      );
    } finally {
      setLoading(false);
    }
  }, [syncNow]);

  const handleLoadFromCloud = useCallback(async () => {
    if (
      !confirm(
        "从云端加载将覆盖当前本地数据，确定继续？\n\n建议先导出本地数据备份。",
      )
    ) {
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const data = await loadCloudSnapshot();
      if (data) {
        setMessage(
          `✅ 已从云端加载：${data.events.length} 条工作记录，${data.todos.length} 个待办任务，${(data.memos ?? []).length} 条备忘录`,
        );
      }
    } catch (error) {
      setMessage(
        `❌ ${error instanceof Error ? error.message : "加载失败"}`,
      );
    } finally {
      setLoading(false);
    }
  }, [loadCloudSnapshot]);

  const handleDisconnect = useCallback(() => {
    if (confirm("断开云同步将移除本地保存的凭据，云端 Gist 数据不受影响。确定断开？")) {
      clearSettings();
      refreshCloudStatus();
      setConfigured(false);
      setToken("");
      setAuthType("pat");
      setGithubLogin(null);
      setMessage("云同步已断开。重新登录或输入同一账号的 Token 即可继续使用原有记录。");
    }
  }, [refreshCloudStatus]);

  const statusLabel = (): string => {
    switch (syncStatus) {
      case "syncing":
        return "⏳ 同步中...";
      case "success":
        return lastSyncAt
          ? `✅ 上次同步: ${new Date(lastSyncAt).toLocaleString("zh-CN")}`
          : "✅ 已连接";
      case "error":
        return `⚠️ ${syncError ?? "同步出错"}`;
      default:
        return configured ? "📡 等待同步" : "⚪ 未配置";
    }
  };

  const maskToken = (t: string): string => {
    if (t.length <= 8) return "****";
    return t.slice(0, 4) + "****" + t.slice(-4);
  };

  const patInputBlock = (
    <form
      className="settings-pat-form"
      method="post"
      action="#"
      autoComplete="on"
      onSubmit={(e) => {
        e.preventDefault();
        void handleConnect();
      }}
    >
      <p className="settings-hint">
        需要一个具有 <code>gist</code> 权限的 Token（适用于无法访问 Vercel 的网络环境）。
        <br />
        <a
          href="https://github.com/settings/tokens?type=beta"
          target="_blank"
          rel="noopener noreferrer"
        >
          点此创建 Token →
        </a>
        &nbsp;创建时授予 Read/Write Gist 权限。
      </p>
      <label className="settings-field-label" htmlFor="github-username">
        GitHub 用户名
      </label>
      <input
        id="github-username"
        name="username"
        className="settings-token-input settings-field-input"
        type="text"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="你的 GitHub 用户名"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={39}
      />
      <label className="settings-field-label" htmlFor="github-token">
        GitHub 访问令牌（作为本站的登录密码保存）
      </label>
      <div className="settings-token-row">
        <input
          id="github-token"
          name="password"
          className="settings-token-input"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="github_pat_… 或 ghp_…"
          autoComplete="current-password"
          spellCheck={false}
          required
        />
        <button
          className={oauthAvailable ? "ghost-button" : "primary-button"}
          type="submit"
          disabled={loading || !token.trim()}
        >
          {loading ? "连接中..." : "连接云同步"}
        </button>
      </div>
      <p className="settings-hint" style={{ marginTop: 8, marginBottom: 0 }}>
        这里的“密码”是 GitHub Gist 专用 Token，不是 GitHub 账号密码，方便浏览器密码管理器自动保存和填充。
      </p>
    </form>
  );

  return (
    <div
      className="modal-overlay settings-drawer-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="云同步设置"
    >
      <div className="modal-panel settings-panel settings-drawer-panel">
        <div className="modal-header">
          <h2>☁️ 云同步设置</h2>
          <button
            className="modal-close-button"
            type="button"
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        {/* 状态栏 */}
        <div className="settings-status-bar">
          <span className="settings-status-text">{statusLabel()}</span>
        </div>

        {/* 凭据配置区 */}
        {!configured ? (
          <div className="settings-section">
            {oauthAvailable ? (
              <>
                <label className="settings-label">通过 GitHub 授权连接 Gist</label>
                <div className="settings-oauth-box">
                  <button
                    className="settings-oauth-btn"
                    type="button"
                    onClick={handleOAuthLogin}
                    disabled={loading}
                  >
                    <GitHubIcon />
                    <span>使用 GitHub 登录</span>
                  </button>
                </div>
                <p className="settings-hint">
                  授权后自动匹配同一账号下原有的私有 Gist，继续同步历史工作记录，无需手动复制 Token。
                </p>
                <p className="settings-notice">
                  <strong>隐私说明：</strong>GitHub 的 Secret Gist 仅保存在你自己的账号下且不公开列出，但知道 Gist 链接的人可读取其中内容，请勿在记录中保存密码等敏感信息。
                </p>
                <details className="settings-pat-fallback">
                  <summary>旧版 Token 连接方式（兼容过渡 / 无法访问 Vercel 时使用）</summary>
                  {patInputBlock}
                </details>
              </>
            ) : (
              <>
                <label className="settings-label" htmlFor="github-token">
                  GitHub Personal Access Token
                </label>
                {patInputBlock}
                <p className="settings-hint" style={{ marginTop: 10, marginBottom: 0 }}>
                  提示：配置 <code>NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID</code> 与{" "}
                  <code>NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL</code> 后可启用 GitHub 一键登录。
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="settings-section">
            <label className="settings-label">已连接 GitHub Gist</label>
            <div className="settings-account-card">
              <div className="settings-account-meta">
                <div className="settings-account-title">
                  <span>{githubLogin ? `@${githubLogin}` : "已授权账号"}</span>
                  <span className="settings-auth-badge">
                    {authType === "oauth" ? "GitHub 登录" : "PAT Token"}
                  </span>
                </div>
                <span className="settings-account-sub">凭据：{maskToken(token)}</span>
              </div>
              <div className="settings-account-actions">
                {oauthAvailable && authType !== "oauth" && (
                  <button
                    className="settings-oauth-btn"
                    type="button"
                    onClick={handleOAuthLogin}
                    disabled={loading}
                    style={{ padding: "8px 13px", fontSize: "0.84rem" }}
                  >
                    <GitHubIcon />
                    <span>换用 GitHub 登录</span>
                  </button>
                )}
                <button
                  className="ghost-button"
                  type="button"
                  onClick={handleDisconnect}
                  style={{ color: "#dc2626", whiteSpace: "nowrap" }}
                >
                  {authType === "oauth" ? "退出 GitHub 登录" : "断开连接"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 操作区 */}
        {configured && (
          <div className="settings-section">
            <label className="settings-label">云端操作</label>
            <div className="settings-actions-row">
              <button
                className="ghost-button"
                type="button"
                onClick={handleSyncNow}
                disabled={loading}
              >
                ☁️ 立即同步到云端
              </button>
              <button
                className="ghost-button"
                type="button"
                onClick={handleLoadFromCloud}
                disabled={loading}
              >
                📥 从云端加载数据
              </button>
            </div>
            <p className="settings-hint">
              数据修改后会自动同步到云端。&quot;从云端加载&quot;会覆盖本地数据，请谨慎操作。
            </p>
          </div>
        )}

        {/* 消息 */}
        {message && (
          <div
            className={`settings-message ${
              message.startsWith("✅")
                ? "settings-message-success"
                : "settings-message-error"
            }`}
          >
            {message}
          </div>
        )}

        {/* 帮助 */}
        <details className="settings-help">
          <summary>💡 云同步原理与安全说明</summary>
          <ul>
            <li>数据存储在<strong>你的</strong> GitHub 账号下的私有 Gist 中，别人看不到</li>
            <li>凭据仅保存在当前浏览器 localStorage 中，中转服务仅在登录瞬间协助兑换 Token，不接触你的账本数据</li>
            <li>无论使用 GitHub 登录还是手动 Token，同一账号都会自动复用同一个 Gist，历史记录无缝衔接</li>
            <li>Gist 每次更新会自动保留历史版本，可在 GitHub 上手动恢复旧版本</li>
            <li>如需撤销授权，前往 GitHub Settings → Applications（OAuth）或 Developer settings → Tokens</li>
          </ul>
        </details>
      </div>
    </div>
  );
}
