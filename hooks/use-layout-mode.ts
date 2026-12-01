"use client";

import { useCallback, useEffect, useState } from "react";
import { loadLayoutMode, saveLayoutMode, type LayoutMode } from "@/lib/storage";

const STORAGE_KEY_SIDEBAR_EXPANDED = "work-ledger-sidebar-expanded";

export function useLayoutMode() {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("sidebar");
  const [sidebarExpanded, setSidebarExpanded] = useState(false);

  useEffect(() => {
    setLayoutMode(loadLayoutMode());
    try {
      setSidebarExpanded(localStorage.getItem(STORAGE_KEY_SIDEBAR_EXPANDED) === "true");
    } catch {
      setSidebarExpanded(false);
    }
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.layout = layoutMode;
    document.documentElement.dataset.sidebarExpanded = String(sidebarExpanded);
  }, [layoutMode, sidebarExpanded]);

  const toggleLayoutMode = useCallback(() => {
    setLayoutMode((prev) => {
      const next: LayoutMode = prev === "sidebar" ? "classic" : "sidebar";
      saveLayoutMode(next);
      return next;
    });
  }, []);

  const toggleSidebarExpanded = useCallback(() => {
    setSidebarExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY_SIDEBAR_EXPANDED, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  return {
    layoutMode,
    sidebarExpanded,
    toggleLayoutMode,
    toggleSidebarExpanded,
  };
}
