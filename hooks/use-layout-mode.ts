"use client";

import { useCallback, useEffect, useState } from "react";
import { loadLayoutMode, saveLayoutMode, type LayoutMode } from "@/lib/storage";

const STORAGE_KEY_SIDEBAR_PINNED = "work-ledger-sidebar-pinned";

export function useLayoutMode() {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("sidebar");
  const [sidebarPinned, setSidebarPinned] = useState(false);

  useEffect(() => {
    setLayoutMode(loadLayoutMode());
    try {
      setSidebarPinned(localStorage.getItem(STORAGE_KEY_SIDEBAR_PINNED) === "true");
    } catch {
      setSidebarPinned(false);
    }
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.layout = layoutMode;
    document.documentElement.dataset.sidebarPinned = String(sidebarPinned);
  }, [layoutMode, sidebarPinned]);

  const toggleLayoutMode = useCallback(() => {
    setLayoutMode((prev) => {
      const next: LayoutMode = prev === "sidebar" ? "classic" : "sidebar";
      saveLayoutMode(next);
      return next;
    });
  }, []);

  const toggleSidebarPinned = useCallback(() => {
    setSidebarPinned((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY_SIDEBAR_PINNED, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  return {
    layoutMode,
    sidebarPinned,
    toggleLayoutMode,
    toggleSidebarPinned,
  };
}
