"use client";

import { useCallback, useState } from "react";
import type { EventItem, TodoItem, MemoItem } from "@/types";
import type { AppData } from "@/hooks/use-app-data";

export function useDataPanels({ replaceData, refreshCloudStatus }: Pick<AppData, "replaceData" | "refreshCloudStatus">) {
  const [showSettingsPanel, setShowSettingsPanel] = useState(false);
  const [showExportPanel, setShowExportPanel] = useState(false);

  const importSnapshot = useCallback((events: EventItem[], todos: TodoItem[], tags: string[], memos: MemoItem[]) => {
    replaceData({events,todos,customTags:tags,memos});
  }, [replaceData]);

  const closeSettings = useCallback(() => {
    setShowSettingsPanel(false);
    refreshCloudStatus();
  }, [refreshCloudStatus]);

  return {
    showSettingsPanel, setShowSettingsPanel, showExportPanel, setShowExportPanel,
    importSnapshot, closeSettings,
  };
}
