"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { HelpIcon } from "@/components/help-icon";
import { useLayoutMode } from "@/hooks/use-layout-mode";

type SyncStatus = "idle" | "syncing" | "success" | "error";

type AppHeaderProps = {
  activePage: "timeline" | "calendar" | "memo" | "search";
  tips: string[];
  cloudEnabled: boolean;
  isOnline: boolean;
  syncStatus: SyncStatus;
  syncError: string | null;
  onQuickRecord: () => void;
  onAddTask: () => void;
  onOpenSync: () => void;
  onOpenExport: () => void;
  /** 预留：语音输入后由 AI 解析创建任务 */
  onVoiceTask?: () => void;
  /** 隐藏"快速记录/添加任务"等与备忘录页无关的快捷操作 */
  hideQuickActions?: boolean;
};

const SYNC_DOT_TITLE: Record<SyncStatus, string> = {
  idle: "等待同步",
  syncing: "同步中…",
  success: "已同步",
  error: "同步失败",
};

function TimelineIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="10" cy="10" r="7.2" />
      <path d="M10 6v4.2l2.8 1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="3" y="4.2" width="14" height="12.8" rx="2.4" />
      <path d="M6.5 2.5v3M13.5 2.5v3M3 8.2h14" strokeLinecap="round" />
    </svg>
  );
}

function MemoIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="4" y="2.8" width="12" height="14.4" rx="2.2" />
      <path d="M7 7h6M7 10.2h6M7 13.4h4" strokeLinecap="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="9.2" cy="9.2" r="5.6" />
      <path d="M13.4 13.4l3.6 3.6" strokeLinecap="round" />
    </svg>
  );
}

function PinIcon({ pinned }: { pinned: boolean }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2.8" y="3.5" width="14.4" height="13" rx="2.4" />
      <path d="M7.6 3.5v13" />
      {pinned ? (
        <circle cx="12.4" cy="10" r="1.6" fill="currentColor" stroke="none" />
      ) : (
        <path d="M11.2 8l2 2-2 2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function MicSparkIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
      <rect x="7" y="2.8" width="4.4" height="8" rx="2.2" />
      <path d="M4.8 9.2a4.4 4.4 0 0 0 8.8 0M9.2 13.8v3M6.8 16.8h4.8" strokeLinecap="round" />
      <path d="M15.4 3.2l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5.5-1.4Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function LayoutSwitchIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="2.8" y="3.5" width="14.4" height="13" rx="2.2" />
      <path d="M2.8 8h14.4" />
    </svg>
  );
}

function ExportIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M10 3.2v8.8M6.8 6.4L10 3.2l3.2 3.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 12.5v2.7a1.6 1.6 0 0 0 1.6 1.6h8.8a1.6 1.6 0 0 0 1.6-1.6v-2.7" strokeLinecap="round" />
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 三个页面共用的导航组件，支持两种布局：
 *  - sidebar（自适应侧栏：默认自动隐藏、鼠标靠近左侧自动悬浮展开、支持手动固定 + 移动端底部操作坞）
 *  - classic（旧版顶部栏布局，完整保留，可随时切换）
 */
export function AppHeader({
  activePage,
  tips,
  cloudEnabled,
  isOnline,
  syncStatus,
  syncError,
  onQuickRecord,
  onAddTask,
  onOpenSync,
  onOpenExport,
  onVoiceTask,
  hideQuickActions = false,
}: AppHeaderProps) {
  const { layoutMode, sidebarPinned, toggleLayoutMode, toggleSidebarPinned } = useLayoutMode();
  const [sidebarPeeking, setSidebarPeeking] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [voiceHintVisible, setVoiceHintVisible] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const openPeek = useCallback(() => {
    clearHideTimer();
    setSidebarPeeking(true);
  }, [clearHideTimer]);

  const scheduleClosePeek = useCallback(() => {
    if (sidebarPinned) return;
    clearHideTimer();
    setSidebarPeeking(false);
  }, [sidebarPinned, clearHideTimer]);

  useEffect(() => () => clearHideTimer(), [clearHideTimer]);

  useEffect(() => {
    if (layoutMode !== "sidebar" || sidebarPinned) return;
    const onMouseMove = (e: MouseEvent) => {
      if (window.innerWidth <= 760) return;
      if (e.clientX <= 48) {
        openPeek();
      } else if (e.clientX > 248) {
        scheduleClosePeek();
      }
    };
    const onDocLeave = () => {
      scheduleClosePeek();
    };
    const onWindowBlur = () => {
      clearHideTimer();
      setSidebarPeeking(false);
    };
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    document.addEventListener("mouseleave", onDocLeave);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseleave", onDocLeave);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [layoutMode, sidebarPinned, openPeek, scheduleClosePeek, clearHideTimer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSidebarPeeking(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const dotTitle = syncError
    ? `${SYNC_DOT_TITLE[syncStatus]}：${syncError}`
    : SYNC_DOT_TITLE[syncStatus];

  const handleVoiceClick = () => {
    if (onVoiceTask) {
      onVoiceTask();
      return;
    }
    setVoiceHintVisible(true);
    window.setTimeout(() => setVoiceHintVisible(false), 2600);
  };

  if (layoutMode === "classic") {
    return (
      <header className="page-header panel">
        <div className="page-header-title">
          <h1>工作台账</h1>
          <HelpIcon tips={tips} />
        </div>
        <div className="page-header-actions">
          <nav className="page-nav" aria-label="页面导航">
            <Link href="/" className={`page-nav-link ${activePage === "timeline" ? "active" : ""}`}>
              时间轴
            </Link>
            <Link href="/calendar" className={`page-nav-link ${activePage === "calendar" ? "active" : ""}`}>
              日历
            </Link>
            <Link href="/memo" className={`page-nav-link ${activePage === "memo" ? "active" : ""}`}>
              备忘录
            </Link>
            <Link href="/search" className={`page-nav-link ${activePage === "search" ? "active" : ""}`}>
              搜索
            </Link>
          </nav>

          {!isOnline && (
            <span className="online-badge" title="当前处于离线状态，云同步已暂停">
              离线
            </span>
          )}

          {!hideQuickActions && (
            <>
              <button className="ghost-button" type="button" onClick={onQuickRecord}>
                📝 快速记录工作
              </button>
              <button className="ghost-button" type="button" onClick={onAddTask}>
                + 添加任务
              </button>
              {onVoiceTask && (
                <button className="ghost-button" type="button" onClick={handleVoiceClick}>
                  🎙️ 语音建任务
                </button>
              )}
            </>
          )}
          <button
            className="ghost-button sync-status-button"
            type="button"
            onClick={onOpenSync}
            title={dotTitle}
          >
            <span className={`sync-dot sync-dot-${syncStatus}`} aria-hidden="true" />
            {cloudEnabled ? "☁️" : "⚙️"} 同步
          </button>
          <button className="ghost-button" type="button" onClick={onOpenExport}>
            📊 导出
          </button>
          <button
            className="ghost-button"
            type="button"
            onClick={toggleLayoutMode}
            title="切换为新版自适应侧栏布局"
          >
            ◧ 侧栏版
          </button>
        </div>
      </header>
    );
  }

  const sidebarVisible = sidebarPinned || sidebarPeeking;

  return (
    <>
      {/* 桌面端左边缘视觉提示条（触发热区已放宽至左侧 48px，且不阻挡点击） */}
      {!sidebarPinned && (
        <div className="claude-edge-hotspot" aria-hidden="true">
          <span className="claude-edge-pill" />
        </div>
      )}

      {/* 桌面端自适应左侧边栏：未固定时悬浮覆盖，固定时占布局空间 */}
      <aside
        ref={sidebarRef}
        className={`claude-sidebar ${sidebarPinned ? "is-pinned" : "is-floating"} ${sidebarVisible ? "is-visible" : ""}`}
        aria-label="主导航侧栏"
        onMouseEnter={openPeek}
        onMouseLeave={scheduleClosePeek}
      >
        <div className="claude-sidebar-top">
          <div className="claude-sidebar-brand-row">
            <span className="claude-sidebar-title">工作台账</span>
            <button
              type="button"
              className={`claude-pin-btn ${sidebarPinned ? "is-active" : ""}`}
              onClick={(e) => {
                e.currentTarget.blur();
                if (sidebarPinned) setSidebarPeeking(false);
                toggleSidebarPinned();
              }}
              title={sidebarPinned ? "取消固定（改为靠近自动展开）" : "固定侧栏"}
              aria-label={sidebarPinned ? "取消固定侧栏" : "固定侧栏"}
              aria-pressed={sidebarPinned}
            >
              <PinIcon pinned={sidebarPinned} />
            </button>
          </div>
        </div>

        <nav className="claude-sidebar-nav" aria-label="页面导航">
          <Link
            href="/"
            className={`claude-nav-item ${activePage === "timeline" ? "is-active" : ""}`}
            onClick={() => { if (!sidebarPinned) setSidebarPeeking(false); }}
          >
            <TimelineIcon />
            <span>时间轴</span>
          </Link>
          <Link
            href="/calendar"
            className={`claude-nav-item ${activePage === "calendar" ? "is-active" : ""}`}
            onClick={() => { if (!sidebarPinned) setSidebarPeeking(false); }}
          >
            <CalendarIcon />
            <span>日历</span>
          </Link>
          <Link
            href="/memo"
            className={`claude-nav-item ${activePage === "memo" ? "is-active" : ""}`}
            onClick={() => { if (!sidebarPinned) setSidebarPeeking(false); }}
          >
            <MemoIcon />
            <span>备忘录</span>
          </Link>
          <Link
            href="/search"
            className={`claude-nav-item ${activePage === "search" ? "is-active" : ""}`}
            onClick={() => { if (!sidebarPinned) setSidebarPeeking(false); }}
          >
            <SearchIcon />
            <span>搜索</span>
          </Link>
        </nav>

        <div className="claude-sidebar-footer">
          <button
            type="button"
            className="claude-nav-item"
            onClick={onOpenExport}
          >
            <ExportIcon />
            <span>导出与备份</span>
          </button>
          <button
            type="button"
            className="claude-nav-item"
            onClick={toggleLayoutMode}
          >
            <LayoutSwitchIcon />
            <span>切换旧版布局</span>
          </button>
          <button
            type="button"
            className="claude-nav-item claude-sync-pill"
            onClick={onOpenSync}
            title={dotTitle}
          >
            <span className={`sync-dot sync-dot-${syncStatus}`} aria-hidden="true" />
            <span>{cloudEnabled ? SYNC_DOT_TITLE[syncStatus] : "云同步设置"}</span>
          </button>
        </div>
      </aside>

      {/* 精简顶部栏：桌面端保持轻薄不抢时间轴空间 */}
      <header className="claude-topbar panel">
        <div className="claude-topbar-left">
          <button
            type="button"
            className="claude-mobile-menu-btn"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="打开导航菜单"
          >
            <MenuIcon />
          </button>
          <h1 className="claude-topbar-title">工作台账</h1>
          <HelpIcon tips={tips} />
          {!isOnline && (
            <span className="online-badge" title="当前处于离线状态，云同步已暂停">
              离线
            </span>
          )}
        </div>

        <div className="claude-topbar-actions">
          {!hideQuickActions && (
            <div className="claude-desktop-actions">
              <button className="ghost-button" type="button" onClick={onQuickRecord}>
                📝 快速记录
              </button>
              <button className="primary-button" type="button" onClick={onAddTask}>
                + 新建任务
              </button>
              <button
                className="voice-ai-button"
                type="button"
                onClick={handleVoiceClick}
                title={onVoiceTask ? "语音输入并由 AI 创建任务" : "语音输入并由 AI 创建任务（入口预留）"}
              >
                <MicSparkIcon />
                <span>语音建任务</span>
              </button>
            </div>
          )}

          <button
            className="ghost-button sync-status-button claude-topbar-sync-btn"
            type="button"
            onClick={onOpenSync}
            title={dotTitle}
            aria-label="打开云同步设置"
          >
            <span className={`sync-dot sync-dot-${syncStatus}`} aria-hidden="true" />
            <span>{cloudEnabled ? "☁️" : "⚙️"} 同步</span>
          </button>
        </div>
      </header>

      {/* 移动端导航抽屉 */}
      {mobileMenuOpen && (
        <div
          className="claude-mobile-drawer-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <nav className="claude-mobile-drawer" aria-label="移动端导航">
            <div className="claude-mobile-drawer-head">
              <strong>工作台账</strong>
              <button
                type="button"
                className="modal-close-button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="关闭菜单"
              >
                ✕
              </button>
            </div>
            <Link
              href="/"
              className={`claude-nav-item ${activePage === "timeline" ? "is-active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <TimelineIcon />
              <span>时间轴</span>
            </Link>
            <Link
              href="/calendar"
              className={`claude-nav-item ${activePage === "calendar" ? "is-active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <CalendarIcon />
              <span>日历</span>
            </Link>
            <Link
              href="/memo"
              className={`claude-nav-item ${activePage === "memo" ? "is-active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <MemoIcon />
              <span>备忘录</span>
            </Link>
            <Link
              href="/search"
              className={`claude-nav-item ${activePage === "search" ? "is-active" : ""}`}
              onClick={() => setMobileMenuOpen(false)}
            >
              <SearchIcon />
              <span>搜索</span>
            </Link>
            <hr className="claude-drawer-divider" />
            <button
              type="button"
              className="claude-nav-item"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenExport();
              }}
            >
              <ExportIcon />
              <span>导出与备份</span>
            </button>
            <button
              type="button"
              className="claude-nav-item"
              onClick={() => {
                setMobileMenuOpen(false);
                toggleLayoutMode();
              }}
            >
              <LayoutSwitchIcon />
              <span>切换为旧版布局</span>
            </button>
          </nav>
        </div>
      )}

      {/* 移动端底部悬浮操作坞：专为竖屏单手操作与语音 AI 建任务留位 */}
      {!hideQuickActions && (
        <div className="mobile-action-dock" role="toolbar" aria-label="快捷操作栏">
          <button
            type="button"
            className="voice-ai-button voice-ai-button-dock"
            onClick={handleVoiceClick}
            title={onVoiceTask ? "语音输入并由 AI 创建任务" : "语音输入并由 AI 创建任务（入口预留）"}
          >
            <MicSparkIcon />
            <span>语音建任务</span>
          </button>
          <button type="button" className="mobile-dock-btn" onClick={onAddTask}>
            <span>+ 新建</span>
          </button>
          <button type="button" className="mobile-dock-btn" onClick={onQuickRecord}>
            <span>📝 记录</span>
          </button>
        </div>
      )}

      {/* 语音入口预留轻提示 */}
      {voiceHintVisible && (
        <div className="voice-ai-toast" role="status">
          🎙️ AI 语音建任务入口已预留，接入语音与 AI 解析后即可一句话创建任务。
        </div>
      )}
    </>
  );
}
