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

export function SettingsPanel({ onClose }: Props) {
  const { syncNow, loadCloudSnapshot, refreshCloudStatus, syncStatus, syncError, lastSyncAt } = useAppData();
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
      const saved = await initCloudSync(token.trim(), { authType: "pat" });
      setConfigured(true);
      setAuthType(saved.authType ?? "pat");
      setGithubLogin(saved.githubLogin ?? null);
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
  }, [token, refreshCloudStatus, syncNow]);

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
    <>
      <p className="settings-hint">
        需要一个具有 <code>gist</code> 权限的 Token。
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
      <div className="settings-token-row">
        <input
          id="github-token"
          className="settings-token-input"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="github_pat_xxxxxxxxxxxx"
          autoComplete="off"
        />
        <button
          className={oauthAvailable ? "ghost-button" : "primary-button"}
          type="button"
          onClick={handleConnect}
          disabled={loading || !token.trim()}
        >
          {loading ? "连接中..." : "连接云同步"}
        </button>
      </div>
    </>
  );

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="云同步设置"
    >
      <div className="modal-panel settings-panel">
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
                <label className="settings-label">GitHub 账号登录</label>
                <p className="settings-hint">
                  授权工作台账访问你的私有 Gist，自动匹配同一账号下原有的工作记录，无需手动复制 Token。
                </p>
                <div className="settings-actions-row">
                  <button
                    className="primary-button"
                    type="button"
                    onClick={handleOAuthLogin}
                    disabled={loading}
                  >
                    使用 GitHub 登录并同步
                  </button>
                </div>
                <details className="settings-pat-fallback">
                  <summary>或使用 Personal Access Token 手动连接（兼容旧方式）</summary>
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
            <label className="settings-label">
              {authType === "oauth" ? "已通过 GitHub 登录连接" : "已配置 Token"}
              {githubLogin ? `（@${githubLogin}）` : ""}
            </label>
            <div className="settings-token-row">
              <input
                className="settings-token-input"
                type="text"
                value={maskToken(token)}
                disabled
              />
              {oauthAvailable && authType !== "oauth" && (
                <button
                  className="ghost-button"
                  type="button"
                  onClick={handleOAuthLogin}
                  disabled={loading}
                  style={{ whiteSpace: "nowrap" }}
                >
                  换用 GitHub 登录
                </button>
              )}
              <button
                className="ghost-button"
                type="button"
                onClick={handleDisconnect}
                style={{ color: "#dc2626", whiteSpace: "nowrap" }}
              >
                断开连接
              </button>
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
