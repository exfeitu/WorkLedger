"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { BackupReminder } from "@/components/backup-reminder";
import { ExportPanel } from "@/components/export-panel";
import { HelpIcon } from "@/components/help-icon";
import { SettingsPanel } from "@/components/settings-panel";
import { SearchPanel } from "@/features/search/components/search-panel";
import { useAppData } from "@/hooks/use-app-data";
import { useDataPanels } from "@/hooks/use-data-panels";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { BASE_TAGS } from "@/lib/constants";
import { buildSearchIndex, findSearchResults } from "@/lib/search-index";
import { collectFilterTags } from "@/lib/search-results";

function SearchPageContent() {
  const searchParams = useSearchParams();
  const initialTag = searchParams.get("tag") ?? "";
  const {
    events,
    todos,
    memos,
    customTags,
    isInitialized,
    cloudEnabled,
    isOnline,
    syncStatus,
    syncError,
    replaceData,
    refreshCloudStatus,
  } = useAppData();

  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const {
    showSettingsPanel,
    setShowSettingsPanel,
    showExportPanel,
    setShowExportPanel,
    importSnapshot,
    closeSettings,
  } = useDataPanels({ replaceData, refreshCloudStatus });

  const allSearchItems = useMemo(
    () => buildSearchIndex(events, todos, memos),
    [events, todos, memos],
  );
  const searchResults = useMemo(
    () => findSearchResults(allSearchItems, searchQuery),
    [allSearchItems, searchQuery],
  );
  const availableTags = useMemo(
    () => collectFilterTags([...events, ...todos, ...memos], [...BASE_TAGS, ...customTags]),
    [events, todos, memos, customTags],
  );

  useEffect(() => {
    if (isInitialized) {
      searchInputRef.current?.focus();
    }
  }, [isInitialized]);

  useKeyboardShortcuts({
    onSearch: () => searchInputRef.current?.focus(),
    onEscape: () => {
      closeSettings();
      setShowExportPanel(false);
    },
  });

  if (!isInitialized) {
    return (
      <main className="app-shell">
        <div className="skeleton-block" style={{ height: 84 }} />
        <div className="skeleton-block" style={{ height: 420 }} />
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="workspace-simple">
        <AppHeader
          activePage="search"
          hideQuickActions
          tips={[
            "输入关键词即可全局搜索待办、工作记录和备忘录，支持拼音。",
            "可按类型和标签组合筛选，并按日期或标题排序。",
            "快捷键：Ctrl+K 聚焦搜索框。",
          ]}
          cloudEnabled={cloudEnabled}
          isOnline={isOnline}
          syncStatus={syncStatus}
          syncError={syncError}
          onQuickRecord={() => {}}
          onAddTask={() => {}}
          onOpenSync={() => setShowSettingsPanel(true)}
          onOpenExport={() => setShowExportPanel(true)}
        />

        <section className="grid overview-grid">
          <article className="panel section-card">
            <div className="section-head section-head-tight">
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <h2>全局搜索</h2>
                <HelpIcon
                  tips={[
                    "输入关键词后自动搜索匹配的待办、工作记录和备忘录。",
                    "搜索范围包括标题、内容和标签，支持拼音。",
                    "可按类型和标签组合筛选，按日期或标题排序。",
                    "日期为待办截止时间、记录开始时间或备忘日期；未设置日期的结果排在最后。",
                  ]}
                />
              </div>
            </div>
            <SearchPanel
              key={initialTag}
              results={searchResults}
              allItems={allSearchItems}
              query={searchQuery}
              onQueryChange={setSearchQuery}
              availableTags={availableTags}
              initialTag={initialTag}
              inputRef={searchInputRef}
            />
          </article>
        </section>
      </section>

      {showSettingsPanel && <SettingsPanel onClose={closeSettings} />}

      {showExportPanel && (
        <ExportPanel
          events={events}
          todos={todos}
          customTags={customTags}
          memos={memos}
          onImport={importSnapshot}
          onClose={() => setShowExportPanel(false)}
        />
      )}

      <BackupReminder onOpenExport={() => setShowExportPanel(true)} />
    </main>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={(
        <main className="app-shell">
          <div className="skeleton-block" style={{ height: 84 }} />
          <div className="skeleton-block" style={{ height: 420 }} />
        </main>
      )}
    >
      <SearchPageContent />
    </Suspense>
  );
}
